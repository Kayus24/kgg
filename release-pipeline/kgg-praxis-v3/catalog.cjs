'use strict'
// Labor mit synthetischen Testfällen. Die beiden Beispieldateien und Texte
// sind abschließend vorgegeben. Die öffentliche Bibliothek enthält keine Konten.
const path = require('node:path')
const {randomUUID} = require('node:crypto')
const fixture = require('./KggSpeicherprobe.gs')()
const png = fixture.bilder.map(s => 'data:image/png;base64,' + s)
const initial = [
  {id:'lab0', name:'Wadenheben im Sitzen', images:[], levels:[]},
  {id:'lab1', name:'Trizepsdrücken am Kabelzug', images:png, levels:fixture.stufen}
]
const allowed = new Map([
  ['lab0', ['Wadenheben im Sitzen','Wadenheben im Sitzen · Variante']],
  ['lab1', ['Trizepsdrücken am Kabelzug','Trizepsdrücken am Kabelzug · Variante']],
  ['lab2', [fixture.name, fixture.name+' · Variante']]
])

function reject(status) {
  const err = Error(status === 409 ? 'Bitte aktuellen Katalog laden.' : 'Unzulässige Testdaten.')
  err.status=status
  throw err
}

function exactKeys(obj, keys) {
  return obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).sort().join(',') === keys.slice().sort().join(',') &&
    keys.every(k => Object.hasOwn(obj,k))
}

function validate(entry) {
  if (!exactKeys(entry,['id','name','images','levels']) ||
      !allowed.get(entry.id)?.includes(entry.name) ||
      ![JSON.stringify(png),'[]'].includes(JSON.stringify(entry.images)) ||
      ![JSON.stringify(fixture.stufen),'[]'].includes(JSON.stringify(entry.levels))) reject(400)
  return {id:entry.id,name:entry.name,images:entry.images,levels:entry.levels}
}

function openCatalog(db,directory) {
  // Eine Transaktion, drei getrennte Ablagen. Nur library enthält den freigegebenen Bestand.
  for(const [schema,file] of [['library','catalog'],['inbox','inbox']]) {
    const target=directory?path.join(directory,file+'-lab-v3.sqlite'):':memory:'
    db.prepare('ATTACH DATABASE ? AS '+schema).run(target)
  }
  db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS library.versions(rev INTEGER PRIMARY KEY, stock TEXT NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS inbox.proposals(id TEXT PRIMARY KEY, uid INTEGER NOT NULL, base INTEGER, exercise TEXT, status TEXT, UNIQUE(uid,base,exercise));')
  const sql=q=>db.prepare(q)
  sql('INSERT OR IGNORE INTO library.versions VALUES (1,?)').run(JSON.stringify(initial))
  function read(rev) {
    const row=rev===undefined ? sql('SELECT * FROM library.versions ORDER BY rev DESC LIMIT 1').get() :
      sql('SELECT * FROM library.versions WHERE rev=?').get(rev)
    if(!row)reject(409)
    const exercises=JSON.parse(row.stock).map(validate)
    if(new Set(exercises.map(x=>x.id)).size!==exercises.length)reject(409)
    return {version:row.rev,exercises}
  }
  function transaction(action) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result=action()
      db.exec('COMMIT')
      return result
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  function propose(uid,data) {
    if(!exactKeys(data,['base','exercise']) || !Number.isSafeInteger(data.base)) reject(400)
    const exercise=JSON.stringify(validate(data.exercise))
    return transaction(()=>{
      const previous=sql('SELECT id,status FROM inbox.proposals WHERE uid=? AND base=? AND exercise=?').get(uid,data.base,exercise)
      if(previous)return {...previous}
      const {version,exercises}=read()
      if(version!==data.base || exercises.some(e=>JSON.stringify(e)===exercise))reject(409)
      const id=randomUUID()
      sql('INSERT INTO inbox.proposals VALUES(?,?,?,?,?)').run(id,uid,version,exercise,'pending')
      return {id,status:'pending'}
    })
  }
  // Nur im lokalen Testprozess verfügbar, keine Admin-Route im HTTP-Server.
  function change({action,base,id,revision}) {
    return transaction(()=>{
      const {version,exercises}=read()
      if(base!==version)reject(409)
      let next
      if(action==='restore') {
        if(!Number.isSafeInteger(revision)||revision>=version)reject(409)
        next=read(revision).exercises
      } else if(action==='delete') {
        next=exercises.filter(e=>e.id!==id)
        if(next.length===exercises.length)reject(409)
      } else if(action==='publish') {
        const row=sql('SELECT * FROM inbox.proposals WHERE id=? AND status=?').get(id,'pending')
        if(!row||row.base!==version||!sql('SELECT id FROM users WHERE id=? AND active=1').get(row.uid))reject(409)
        const entry=validate(JSON.parse(row.exercise))
        next=exercises.slice()
        const i=next.findIndex(e=>e.id===entry.id)
        if(i!==-1)next[i]=entry
        else next.push(entry)
        sql('UPDATE inbox.proposals SET status=? WHERE id=?').run('published',id)
      } else reject(400)
      sql('UPDATE inbox.proposals SET status=? WHERE status=? AND base=?').run('conflict','pending',version)
      sql('INSERT INTO library.versions VALUES (?,?)').run(version+1,JSON.stringify(next))
      return read()
    })
  }
  function review() {
    return sql('SELECT p.id,p.base,p.exercise,p.status,u.name FROM inbox.proposals AS p JOIN users AS u ON u.id=p.uid WHERE p.status<>? ORDER BY p.rowid')
      .all('published').map(row=>({...row,exercise:validate(JSON.parse(row.exercise))}))
  }
  function block(uid) {
    sql('UPDATE inbox.proposals SET status=? WHERE uid=? AND status IN (?,?)').run('blocked',uid,'pending','conflict')
  }
  function status(uid,id) {
    return sql('SELECT id,base,status FROM inbox.proposals WHERE uid=? AND id=?').get(uid,id)
  }
  const pending=()=>review().filter(row=>row.status==='pending')
  return {read,propose,status,block,admin:{change,pending,review}}
}
module.exports={openCatalog,exactKeys}
