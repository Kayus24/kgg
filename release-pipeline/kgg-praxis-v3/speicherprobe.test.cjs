'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const crypto = require('node:crypto')
const source = fs.readFileSync(require.resolve('./KggSpeicherprobe.gs'), 'utf8')
const sha = bytes => crypto.createHash('sha256').update(bytes).digest()
const signed = bytes => Array.from(Int8Array.from(bytes))
const iterator = list => {
  const values = [...list]
  return {hasNext: () => !!values.length, next: () => values.shift()}
}

function setup() {
  const props = new Map(), folders = new Map(), runs = []
  const state = {locked:false, writes:0, stop:0, interrupt:false}
  const common = {
    getName() {return this.name},
    getSharingAccess() {return this.access || 'private'},
    getEditors() {return this.editors || []},
    getViewers() {return this.viewers || []},
    isTrashed() {return !!this.trash}
  }
  const blob = (data, type, name) => ({
    ...common, name, type, data:Buffer.from(data),
    getBytes() {return signed(this.data)},
    getContentType() {return this.type}
  })
  const folder = name => ({
    ...common, name, id:crypto.randomUUID(), files:[], folders:[],
    getId() {return this.id},
    getFiles() {
      if(state.listFailsAfter && state.listFailsAfter===this.files.length){
        state.listFailsAfter=0
        throw Error('Auskunft unterbrochen')
      }
      return iterator(this.files.filter(f=>f.name!==state.delayed))
    },
    getFolders() {return iterator(this.folders)},
    createFile(b) {
      assert(state.locked)
      if (++state.writes === state.stop) throw Error('Verbindungsabbruch')
      const file = {
        ...common, id:crypto.randomUUID(),parent:this.id,name:b.name, data:Buffer.from(b.data), type:b.type,
        getBlob() {return blob(this.data, this.type, this.name)},
        getSize() {return this.data.length},
        getMimeType() {return this.type}
      }
      this.files.push(file)
      if(state.after===state.writes)throw Error('Antwort unterbrochen')
      return file
    }
  })
  function asFields(obj,fields) {
    for(const field of ['id','name','shared','ownedByMe','mimeType','appProperties','trashed','parents','size','sha256Checksum'])assert(fields.includes(field),field)
    return {
      id:obj.id,name:obj.name,shared:!!(obj.access||obj.editors?.length||obj.viewers?.length),
      ownedByMe:!obj.stranger,trashed:!!obj.trash,mimeType:obj.type||'application/vnd.google-apps.folder',
      appProperties:{kggProbe:obj.marker||'kgg-labor-03'},parents:[obj.parent||'root'],
      size:obj.data?String(obj.data.length):undefined,
      sha256Checksum:obj.data&&!obj.noHash?sha(obj.data).toString('hex'):undefined
    }
  }
  const services = {
    Utilities:{
      base64Decode: data => signed(Buffer.from(data,'base64')), newBlob:blob,
      DigestAlgorithm:{SHA_256:'sha256'}, getUuid:crypto.randomUUID,
      computeDigest(alg, bytes) { assert.equal(alg,'sha256');return signed(sha(Buffer.from(bytes))) }
    },
    PropertiesService:{getUserProperties:()=>({
      getProperty: k=>props.get(k) || null,
      setProperty(k,v) {assert(state.locked);props.set(k,v)}
    })},
    LockService:{getScriptLock:()=>({
      waitLock(ms) {assert.equal(ms,15000);if (state.locked) throw Error('Belegt');state.locked=true},
      releaseLock() {assert(state.locked);state.locked=false}
    })},
    Drive:{Files:{
      create(meta,b,options) {
        assert(state.locked)
        assert.equal(meta.appProperties.kggProbe,'kgg-labor-03')
        if(!b){
          assert.match(meta.name,/^KGG_SYNC_TEST_[a-f0-9-]{36}$/)
          assert.equal(meta.mimeType,'application/vnd.google-apps.folder')
          const f=folder(meta.name)
          folders.set(f.id,f)
          if(state.interrupt) throw Error('Abbruch bei Ordneranlage')
          return {id:f.id}
        }
        assert.equal(options.fields,'id')
        assert.equal(meta.name,b.name)
        assert.equal(meta.mimeType,b.type)
        assert.equal(meta.parents.length,1)
        const f=folders.get(meta.parents[0])
        const file=f.createFile(b)
        return {id:file.id}
      },
      get(id,options) {
        assert(state.locked)
        const obj=folders.get(id)||[...folders.values()].flatMap(f=>f.files).find(file=>file.id===id)
        assert(obj)
        if(options.alt==='media'){
          assert.equal(obj.name,'uebung.json')
          state.readJSON=(state.readJSON||0)+1
          const text=state.badJson?'{}':obj.data.toString()
          if(state.format==='blob')return {getDataAsString:()=>text}
          return state.format==='string'?text:JSON.parse(text)
        }
        return asFields(obj,options.fields)
      },
      list(options) {
        assert(state.locked)
        assert.equal(options.spaces,'drive')
        const match=/^'([a-f0-9-]+)' in parents and trashed=false$/.exec(options.q)
        if(!match){
          assert.equal(options.q,"trashed=false and mimeType='application/vnd.google-apps.folder' and appProperties has { key='kggProbe' and value='kgg-labor-03' }")
          return {files:[...folders.values()].map(f=>({id:f.id}))}
        }
        const f=folders.get(match[1]),files=[]
        const it=f.getFiles()
        while(it.hasNext())files.push(asFields(it.next(),options.fields))
        if(f.folders.length)files.push({mimeType:'application/vnd.google-apps.folder'})
        return {files,incompleteSearch:!!state.incomplete,nextPageToken:state.more?'page2':undefined}
      }
    }},
    console:{log:s=>runs.push(JSON.parse(s))}
  }
  const call = (action,...args) => {
    const script = vm.createContext({...services})
    vm.runInContext(source,script)
    return JSON.parse(JSON.stringify(script['kggSpeicherprobe'+action](...args)))
  }
  return {state,folders,runs,root:()=>Array.from(folders.values())[0],
    prepare:(...args)=>call('Vorbereiten',...args),props,write:(...args)=>call('Schreiben',...args), read:(...args)=>call('Lesen',...args)}
}

test('Getrennte Ausführungen lesen genau eine Übung und zwei unveränderte PNG-Dateien',()=>{
  const s=setup()
  assert.throws(s.read,/Noch keine/)
  assert.equal(s.folders.size,0)
  assert.throws(()=>s.write({name:'anderer Test'}),/Keine externen/)
  assert.equal(s.folders.size,0)
  const w=s.write(), r=s.read()
  assert.equal(w.neu,3)
  assert.equal(r.geprueft,3)
  assert.equal(r.status,'PASS')
  assert.equal(r.neu,0)
  assert.deepEqual(r.sha256,w.sha256)
  assert.deepEqual(s.write(),r)
  assert.equal(s.folders.size,1)
  assert.equal(s.state.writes,3)
  const {files}=s.root()
  const data=JSON.parse(files[2].data)
  assert.deepEqual(Object.keys(data),['id','name','stufen','bilder'])
  assert.deepEqual(data.stufen,['Stufe 1','Stufe 2'])
  assert.equal(data.bilder.length,2)
  assert.notEqual(w.sha256[0],w.sha256[1])
  for (const [i,file] of files.entries()) {
    assert.equal(w.sha256[i],sha(file.data).toString('hex'))
    if(i===2) continue
    assert.equal(file.data.readUInt32BE(0),0x89504e47)
    assert.equal(file.data.readUInt32BE(16),40)
    assert.equal(file.data.readUInt32BE(20),30)
    assert.deepEqual(data.bilder[i],{datei:file.name,sha256:w.sha256[i]})
  }
  assert.equal(s.runs.length,3)
  assert(!JSON.stringify(s.runs).includes(s.root().id))
})

test('Abbruch ohne Schreibbestätigung erfordert Abgleich, nie stillschweigend neu anlegen',()=>{
  for (const stop of [1,2,3]) {
    const s=setup()
    s.state.stop=stop
    assert.throws(s.write,/Verbindungsabbruch/)
    assert.equal(s.state.locked,false)
    assert.throws(s.read,/unvollständig/)
    assert.equal(s.root().files.length,stop-1)
    assert.throws(s.write,/unbestätigt/)
    assert.equal(s.folders.size,1)
    assert.equal(s.root().files.length,stop-1)
    assert.equal(s.state.writes,stop)
  }
})

test('Abbruch nach Ordneranlage und parallele Anfrage erzeugen keine zweite Ablage',()=>{
  const s=setup()
  s.state.locked=true
  assert.throws(s.write,/Belegt/)
  assert.equal(s.folders.size,0)
  assert.equal(s.state.locked,true)
  s.state.locked=false
  s.state.interrupt=true
  assert.throws(s.write,/Abbruch bei/)
  assert.throws(s.write,/Unterbrochene Anlage/)
  assert.equal(s.folders.size,1)
  assert.equal(s.state.writes,0)
})

for (const [reason,change] of Object.entries({
  'Freigabelink':f=>f.access='public',
  'Mitbearbeiter':f=>f.editors=[1],
  'Leser am Bild':f=>f.files[0].viewers=[1],
  'Unterordner':f=>f.folders.push(1),
  'Papierkorb':f=>f.trash=true,
  'anderer Ordnername':f=>f.name+='x',
  'doppeltes Bild':f=>f.files.push(f.files[0]),
  'fremde Datei':f=>f.files[1].name='fremd',
  'Bild fehlt nach Abschluss':f=>f.files.shift(),
  'Dateityp':f=>f.files[1].type='text/plain',
  'Bildschaden gleicher Länge':f=>f.files[0].data[8]^=1,
  'geänderte Beschreibung':f=>f.files[2].data[6]^=1
})) test('Lesen und Schreiben sicher verweigert bei '+reason,()=>{
  const s=setup()
  s.write()
  change(s.root())
  assert.throws(s.read,/privat|Unterordner|Testordner|doppelte|unvollständig|überein/)
  assert.throws(s.write,/privat|Unterordner|Testordner|doppelte|unvollständig|überein/)
  assert.equal(s.state.writes,3)
  assert.equal(s.state.locked,false)
  assert.equal(s.runs.length,1)
})

test('Verspätete Anzeige nach Datei-Anlage erzeugt auch beim zweiten Versuch keine Kopie',()=>{
  const s=setup()
  s.state.delayed='bild-1.png'
  assert.throws(s.write)
  assert.equal(s.root().files.length,1)
  assert.throws(s.write)
  assert.equal(s.root().files.length,1)
  s.state.delayed=undefined
  assert.equal(s.write().neu,2)
  assert.equal(s.read().geprueft,3)
  assert.equal(s.state.writes,3)
})
test('Verlorene Antwort nach erfolgreichem Schreiben und unterbrochene Bestandsabfrage',()=>{
  for(const key of ['after','listFailsAfter']){
    const s=setup()
    s.state[key]=2
    assert.throws(s.write,/unterbrochen/)
    assert.equal(s.root().files.length,2)
    assert.equal(s.write().neu,1)
    assert.equal(s.read().geprueft,3)
    assert.equal(s.state.writes,3)
  }
})

test('Berechtigungsprüfung im Testprojekt schreibt keine Datei und fordert keine zusätzlichen Dienste an',()=>{
  const s=setup()
  assert.equal(s.prepare().status,'BEREIT')
  assert.equal(s.folders.size,0)
  assert.equal(s.props.size,0)
  assert.throws(()=>s.prepare('x'),/Keine externen/)
  assert.doesNotMatch(source,/\b(?:DriveApp|UrlFetchApp|ScriptApp)\b|\bDrive\.Files\.(?:update|remove|delete|copy)\b/)
  s.write()
  assert.equal(s.prepare().status,'VORHANDEN')
  s.props.clear()
  assert.throws(s.write,/manuell/)
  assert.equal(s.folders.size,1)
})
for(const format of ['blob','string','object'])test('Echtes Rücklesen der Übungsbeschreibung als '+format,()=>{
  const s=setup()
  s.state.format=format
  s.write()
  s.read()
  assert.equal(s.state.readJSON,2)
  s.state.badJson=true
  assert.throws(s.read,/Beschreibung/)
})
for(const [reason,change] of Object.entries({
  'anderer Eigentümer':s=>s.root().stranger=true,
  'anderes Projektkennzeichen':s=>s.root().files[1].marker='anders',
  'fremder Elternordner':s=>s.root().files[0].parent='x',
  'fehlende Prüfsumme':s=>s.root().files[0].noHash=true,
  'angefangene Dateiliste':s=>s.state.more=true,
  'unvollständige Suche':s=>s.state.incomplete=true
}))test('Drive v3 verweigert '+reason,()=>{
  const s=setup()
  s.write()
  change(s)
  assert.throws(s.read)
  assert.throws(s.write)
  assert.equal(s.state.writes,3)
})

test('Fehlendes Schreibjournal bei verzögerter Anzeige verhindert eine zweite Anlage',()=>{
  const s=setup()
  s.state.delayed='bild-1.png'
  assert.throws(s.write)
  assert.equal(s.root().files.length,1)
  s.props.delete('KGG_SPEICHERPROBE_V3_DATEIEN')
  assert.throws(s.write,/manuell/)
  assert.equal(s.root().files.length,1)
  assert.equal(s.state.writes,1)
  assert.throws(s.prepare,/manuell/)
  assert.equal(s.state.locked,false)
})

test('Verwaistes Journal und fehlende Ordnerzuordnung verhindern auch ein falsches BEREIT',()=>{
  const s=setup()
  s.props.set('KGG_SPEICHERPROBE_V3_DATEIEN','["bild-1.png"]')
  assert.throws(s.prepare,/manuell/)
  assert.throws(s.write,/manuell/)
  assert.equal(s.folders.size,0)
  assert.equal(s.state.writes,0)
})

test('Lokales Skript stimmt mit der abgeglichenen Editorfassung vom 30.12.2026 überein',()=>{
  // The actual manifest belongs to the existing project. Recheck it and the
  // editor contents before accepting a new fingerprint, even for small edits.
  const lf=source.replace(/\r\n/g,'\n')
  assert.equal(sha(Buffer.from(lf)).toString('hex'),'70d863a608a32df5807444f0681506cf22d0d90db88ff9481ef4678f739583b4')
  const s=setup()
  assert.deepEqual(s.write().sha256,[
    '464f7738a868b81d9d8e9ee77536d498a4ec33e84fd5b182bfa97d7fc3087ef7',
    '988fbed910c0c2479f9975662a0796c0be0a64ab99bdd5d7919c4214a0c4526c',
    'd5fb500c3939ff126e3e3ae0434cdeb39ba909921689ad21afed7cdeb3503d1c'
  ])
})

test('Der Drive-Zugriff der Probe beschränkt sich auf Files.list, Files.get und Files.create',()=>{
  const driveCalls = code => [...code.matchAll(/\bDrive\.([.\w]+)\s*\(/g)].map(m=>m[1])
  const allowed = code => !/\b[A-Z]\w*App\s*\./.test(code)
    && driveCalls(code).every(name=>['Files.list','Files.get','Files.create'].includes(name))
  assert(allowed(source))
  assert.deepEqual([...new Set(driveCalls(source))].sort(),['Files.create','Files.get','Files.list'])
  // No extra service is called by these static negative controls.
  for(const synthetic of ['Drive.Permissions.list()', 'Drive.Files.emptyTrash()', 'GmailApp.getAliases()']){
    assert(!allowed(source+'\n'+synthetic))
  }
})
