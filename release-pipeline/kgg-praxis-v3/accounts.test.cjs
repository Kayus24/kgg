'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {startLab} = require('./server.cjs')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const fixture = require('./KggSpeicherprobe.gs')()
const testProfile = id=>({name:'Labor '+id,password:crypto.randomUUID(),color:'Petrol'})
const newEntry={id:'lab2',name:fixture.name,levels:fixture.stufen,
  images:fixture.bilder.map(png=>'data:image/png;base64,'+png)}

function agent(lab) {
  let cookie, binding
  async function post(route,payload={},expected=200) {
    const response=await fetch(lab.url+'/'+route,{method:'POST',
      headers:{'content-type':'application/json',origin:lab.url,...(cookie?{cookie}:{})},
      body:JSON.stringify(payload)})
    const data=await response.json()
    assert.equal(response.status,expected,route+' ('+response.status+')')
    if(response.ok&&['register','login'].includes(route)) {
      const header=response.headers.get('set-cookie')
      assert(header.includes('HttpOnly')&&header.includes('SameSite=Strict'))
      cookie=header.split(';')[0]
      binding=data.binding
      assert.match(binding,/^[a-f0-9]{32}$/)
    }
    return data
  }
  return {post,get binding(){return binding},me:(expected)=>post('me',{binding},expected),
    propose:(base,exercise,expected)=>post('propose',{binding,base,exercise},expected)}
}

test('Sofortiger Zugang, eine Meldung je Konto, private Merkliste und Geräteentzug',async t=>{
  const now=Date.now()
  const lab=await startLab({clock:()=>now})
  t.after(()=>lab.close())
  const a=agent(lab),other=agent(lab),b=agent(lab),A=testProfile('A'),B=testProfile('B')
  await a.me(401)
  await a.post('register',A)
  assert.equal((await a.me()).name,A.name)
  await b.post('register',B)
  await other.post('register',{...A,name:A.name.toUpperCase()},409)
  await other.post('login',A)
  assert.deepEqual(lab.admin.notifications(),[A,B].map(({name})=>({name,created:now})))
  assert.equal((await a.me()).profile,(await other.me()).profile)
  assert.notEqual((await a.me()).profile,(await b.me()).profile)
  const mark={binding:a.binding,version:1,on:true,id:'lab1'}
  assert.deepEqual(await a.post('favorite',mark),['lab1'])
  assert.deepEqual(await a.post('favorite',mark),['lab1'])
  assert.deepEqual((await other.me()).fav,['lab1'])
  await b.post('favorite',mark,409)
  await b.post('logout',{binding:a.binding},409)
  assert.deepEqual((await b.me()).fav,[])
  assert.equal(lab.admin.dropDevice(B.name,a.binding),false)
  assert.equal(lab.admin.dropDevice(A.name,a.binding),true)
  await a.me(401)
  await other.me()
  await a.post('login',A)
  await a.post('favorite',mark,409)
  lab.admin.revoke(A.name)
  await a.me(401);await other.me(401);await b.me()
  await a.post('login',A,401)
  assert.throws(()=>lab.admin.issueReset(A.name,true),/aktives Konto/)
  assert.equal(lab.admin.notifications().length,2)
})

test('Einmalige Rücksetzung erst nach Identitätsprüfung, mit Frist und Sitzungsentzug',async t=>{
  let time=Date.now()
  const lab=await startLab({clock:()=>time})
  t.after(()=>lab.close())
  const a=agent(lab),b=agent(lab),A=testProfile('A'),fresh=testProfile('A')
  await a.post('register',A);await b.post('login',A)
  assert.throws(()=>lab.admin.issueReset(A.name,false),/Identität/)
  await a.me();await b.me()
  const old=lab.admin.issueReset(A.name,true)
  await a.me(401);await b.me(401);await a.post('login',A,401)
  time+=600000
  await a.post('login',A,401)
  const body={name:A.name,password:fresh.password}
  await a.post('reset',{...body,code:old},401)
  const code=lab.admin.issueReset(A.name,true)
  await a.post('reset',{...body,code:old},401)
  await a.post('reset',{...body,code})
  await b.post('reset',{...body,code},401)
  await a.post('login',A,401)
  await b.post('login',fresh)
  assert.equal((await b.me()).name,A.name)
  assert.equal(lab.admin.notifications().length,1)
  time+=86400000
  await b.me(401)
  await b.post('login',fresh)
  const invalid=lab.admin.issueReset(A.name,true)
  lab.admin.revoke(A.name)
  await b.post('reset',{...body,code:invalid},401)
})

test('Kollegen schlagen vor, Max veröffentlicht. Doppelversuch, Konflikt, Neustart und Wiederherstellung',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'kgg-praxis-v3-'))
  let lab=await startLab({directory})
  t.after(async()=>{
    if(lab)await lab.close()
    for(const f of ['accounts-lab-v3.sqlite','catalog-lab-v3.sqlite','inbox-lab-v3.sqlite']) {
      const file=path.join(directory,f)
      if(fs.existsSync(file))fs.unlinkSync(file)
    }
    fs.rmdirSync(directory)
  })
  const a=agent(lab),b=agent(lab),A=testProfile('A'),B=testProfile('B')
  await a.post('register',A);await b.post('register',B)
  const original=await a.me()
  for (const route of ['publish','restore','delete','revoke','issueReset','notifications','dropDevice','pending'])
    await b.post(route,{binding:b.binding},403)
  await a.post('propose',{binding:a.binding,base:1,exercise:newEntry,role:'admin'},400)
  for(const key of ['plan','patient','password','key','token','apiKey','nameExtra'])
    await a.propose(1,{...newEntry,[key]:'test'},400)
  await a.propose(1,{...newEntry,images:['data:image/png;base64,QQ==']},400)
  await a.propose(1,{...newEntry,levels:[{plan:'test'}]},400)
  await a.propose(1,{...newEntry,name:'Außerhalb der Testmenge'},400)
  assert.deepEqual(lab.admin.pending(),[])
  const [one,retry,two]=await Promise.all([
    a.propose(1,newEntry),a.propose(1,newEntry),
    b.propose(1,{...newEntry,name:newEntry.name+' · Variante'})
  ])
  assert.equal(one.status,'pending')
  assert.deepEqual(one,retry)
  assert.notEqual(one.id,two.id)
  assert.equal(lab.admin.pending().length,2)
  assert.deepEqual((await b.me()).exercises,original.exercises)
  const publish=lab.admin.change({action:'publish',base:1,id:one.id})
  assert.equal(publish.version,2)
  assert.deepEqual(publish.exercises,[...original.exercises,newEntry])
  assert.equal((await a.propose(1,newEntry)).status,'published')
  assert.equal((await b.propose(1,{...newEntry,name:newEntry.name+' · Variante'})).status,'conflict')
  assert.throws(()=>lab.admin.change({action:'publish',base:1,id:two.id}),e=>e.status===409)
  assert.throws(()=>lab.admin.change({action:'publish',base:2,id:two.id}),e=>e.status===409)
  assert.deepEqual(lab.admin.pending(),[])
  assert.deepEqual((await b.me()).exercises,publish.exercises)
  assert.equal('exercises' in await b.post('me',{binding:b.binding,version:2}),false)
  const mark={binding:a.binding,id:newEntry.id,on:true}
  await a.post('favorite',{...mark,version:1},409)
  await a.post('favorite',{...mark,version:2})
  assert.equal((await b.me()).fav.length,0)
  const edit={...newEntry,name:newEntry.name+' · Variante'}
  const change=await b.propose(2,edit)
  lab.admin.change({action:'publish',base:2,id:change.id})
  assert.deepEqual((await a.me()).exercises.at(-1),edit)
  lab.admin.change({action:'delete',base:3,id:newEntry.id})
  assert.deepEqual((await a.me()).fav,[])
  assert.deepEqual((await b.me()).exercises,original.exercises)
  await lab.close();lab=null
  const stock=fs.readFileSync(path.join(directory,'catalog-lab-v3.sqlite'))
  for (const value of [A.name,B.name,A.password,B.password,original.profile,a.binding,'apiKey','patient'])assert(!stock.includes(value))
  const accounts=fs.readFileSync(path.join(directory,'accounts-lab-v3.sqlite'))
  for(const value of [A.password,B.password,fixture.bilder[0],newEntry.name])assert(!accounts.includes(value))
  lab=await startLab({directory})
  assert.equal(lab.admin.notifications().length,2)
  assert.throws(()=>lab.admin.change({action:'restore',revision:2,base:3}),e=>e.status===409)
  lab.admin.change({action:'restore',revision:2,base:4})
  const c=agent(lab)
  await c.post('login',A)
  const result=await c.me()
  assert.equal(result.version,5)
  assert.deepEqual(result.exercises,publish.exercises)
  assert.deepEqual(result.fav,[newEntry.id])
  assert.equal(result.profile,original.profile)
  assert.equal(result.exercises.filter(x=>x.id===newEntry.id).length,1)
  assert.deepEqual(result.exercises.at(-1).images,newEntry.images)
})

test('10 getrennte Laborsitzungen, drei gleichzeitige Abrufrunden',async t=>{
  const lab=await startLab()
  t.after(()=>lab.close())
  const clients=[]
  for(let i=0;i<10;i++){
    const c=agent(lab)
    await c.post('register',testProfile(i))
    clients.push(c)
  }
  const elapsed=[]
  for(let i=0;i<3;i++){
    const start=performance.now()
    const rows=await Promise.all(clients.map(c=>c.me()))
    elapsed.push(Math.round(performance.now()-start))
    assert.equal(new Set(rows.map(r=>r.profile)).size,10)
    rows.forEach((row,index)=>{
      assert.equal(row.name,'Labor '+index)
      assert.equal(row.exercises.length,2)
    })
  }
  assert.equal(lab.admin.notifications().length,10)
  t.diagnostic('Nur Loopback, je 10 Antworten in ms '+elapsed.join(', '))
})

test('Konflikte bleiben je Profil sichtbar, Sperre verhindert nachträgliche Veröffentlichung',async t=>{
  const lab=await startLab()
  t.after(()=>lab.close())
  const a=agent(lab),b=agent(lab),A=testProfile('A'),B=testProfile('B')
  await a.post('register',A);await b.post('register',B)
  const one=await a.propose(1,newEntry)
  const two=await b.propose(1,newEntry)
  assert.notEqual(one.id,two.id)
  await b.post('proposal',{binding:b.binding,id:one.id},404)
  lab.admin.change({action:'delete',base:1,id:'lab1'})
  const review=lab.admin.review()
  assert.equal(review.length,2)
  assert(review.every(x=>x.status==='conflict'))
  assert.deepEqual(new Set(review.map(x=>x.name)),new Set([A.name,B.name]))
  assert.deepEqual(review.find(x=>x.id===one.id).exercise,newEntry)
  assert.equal((await a.post('proposal',{binding:a.binding,id:one.id})).status,'conflict')
  const renewed=await b.propose(2,newEntry)
  lab.admin.revoke(B.name)
  await b.me(401)
  assert.equal(lab.admin.review().find(x=>x.id===renewed.id).status,'blocked')
  assert.throws(()=>lab.admin.change({action:'publish',id:renewed.id,base:2}),e=>e.status===409)
  assert.equal(lab.admin.review().find(x=>x.id===one.id).status,'conflict')
  assert.equal((await a.me()).exercises.length,1)
  assert.equal((await a.me()).version,2)
})

test('Parallele Anmeldung bleibt begrenzt. Geräteliste zeigt nur aktive Sitzungen.',async t=>{
  const lab=await startLab()
  t.after(()=>lab.close())
  const A=testProfile('A')
  const a=agent(lab)
  await a.post('register',A)
  const login=async()=>fetch(lab.url+'/login',{method:'POST',
    headers:{origin:lab.url,'content-type':'application/json'},body:JSON.stringify(A)})
  const result=await Promise.all([login(),login()])
  assert.deepEqual(result.map(r=>r.status).sort(),[200,429])
  await Promise.all(result.map(r=>r.text()))
  const devices=lab.admin.devices(A.name)
  assert.equal(devices.length,2)
  assert(devices.some(d=>d.device===a.binding))
  assert(devices.every(d=>Object.keys(d).sort().join(',')==='device,expires'))
  assert(lab.admin.dropDevice(A.name,a.binding))
  assert.equal(lab.admin.devices(A.name).length,1)
  lab.admin.revoke(A.name)
  assert.deepEqual(lab.admin.devices(A.name),[])
})

test('Abbruch vor dem Speichern und Wiederanlauf aus einer getrennten Katalogkopie',async t=>{
  const {DatabaseSync}=require('node:sqlite')
  const temp=fs.realpathSync(os.tmpdir())
  const dirs=['source','restore'].map(label=>fs.mkdtempSync(path.join(temp,'kgg-lab-'+label+'-')))
  const [directory,restored]=dirs
  const stockFile=dir=>path.join(dir,'catalog-lab-v3.sqlite')
  const catalogDigest=dir=>crypto.createHash('sha256').update(fs.readFileSync(stockFile(dir))).digest('hex')
  let lab
  t.after(async()=>{
    if(lab)await lab.close()
    for(const dir of dirs){
      assert.equal(path.dirname(fs.realpathSync(dir)),temp)
      for(const f of ['accounts-lab-v3.sqlite','catalog-lab-v3.sqlite','inbox-lab-v3.sqlite']){
        const file=path.join(dir,f)
        if(fs.existsSync(file))fs.unlinkSync(file)
      }
      fs.rmdirSync(dir)
    }
  })
  lab=await startLab({directory})
  const a=agent(lab),A=testProfile('ARCH')
  await a.post('register',A)
  const initial=await a.me()
  const draft=await a.propose(1,newEntry)
  const publish=()=>lab.admin.change({action:'publish',id:draft.id,base:1})
  // Interrupt only this disposable SQLite database during the final stock insert.
  const fault=new DatabaseSync(stockFile(directory))
  try{
    fault.exec("CREATE TRIGGER test_stop BEFORE INSERT ON versions WHEN NEW.rev=2 BEGIN SELECT RAISE(ABORT,'Lab write interrupted'); END")
    assert.throws(publish,/Lab write interrupted/)
    assert.equal(lab.admin.pending().length,1)
    assert.equal(lab.admin.pending()[0].id,draft.id)
    assert.deepEqual((await a.me()).exercises,initial.exercises)
    fault.exec('DROP TRIGGER test_stop')
  }finally{fault.close()}
  await lab.close();lab=null
  lab=await startLab({directory})
  const b=agent(lab)
  await b.post('login',A)
  assert.deepEqual(await b.propose(1,newEntry),draft)
  const expected=publish()
  assert.deepEqual(expected.exercises,[...initial.exercises,newEntry])
  assert.equal((await b.propose(1,newEntry)).status,'published')
  assert.throws(publish,e=>e.status===409)
  const waiting=await b.propose(2,{...newEntry,name:newEntry.name+' · Variante'})
  assert.equal(waiting.status,'pending')
  await lab.close();lab=null

  // Take only the closed, committed library, never the users or proposal inbox.
  fs.copyFileSync(stockFile(directory),stockFile(restored),fs.constants.COPYFILE_EXCL)
  assert.equal(catalogDigest(restored),catalogDigest(directory))
  assert.deepEqual(fs.readdirSync(restored),['catalog-lab-v3.sqlite'])
  lab=await startLab({directory:restored})
  assert.deepEqual(lab.admin.notifications(),[])
  assert.deepEqual(lab.admin.review(),[])
  const c=agent(lab)
  await c.post('login',A,401)
  await c.post('register',testProfile('NEW'))
  const result=await c.me()
  assert.equal(result.version,2)
  assert.deepEqual(result.exercises,expected.exercises)
  assert.equal(result.exercises.filter(x=>x.id===newEntry.id).length,1)
  assert.deepEqual(result.exercises.at(-1).images,newEntry.images)
  assert.deepEqual(result.exercises.at(-1).levels,newEntry.levels)
  assert.deepEqual(result.fav,[])
  assert.notEqual(result.profile,initial.profile)
  t.diagnostic('Nur der freigegebene Katalog wurde als geschlossene Datenbank in ein leeres Profil kopiert.')
})
