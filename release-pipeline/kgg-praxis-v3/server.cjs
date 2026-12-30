'use strict'
// KGG Praxis v3 · rein lokaler Test. Keine Bereitstellung, keine echten Konten.
const fs=require('node:fs'),http=require('node:http'),crypto=require('node:crypto')
const {DatabaseSync}=require('node:sqlite')
const {promisify}=require('node:util')
const scrypt=promisify(crypto.scrypt)
const path=require('node:path')
const {adapt}=require('./colleague-lab.cjs')
const {openCatalog,exactKeys}=require('./catalog.cjs')
const hash=x=>crypto.createHash('sha256').update(x).digest('hex')
const key=n=>n.normalize('NFKC').trim().toLowerCase()
const nonce=(size=32)=>crypto.randomBytes(size).toString('hex')
const derive=(pw,salt)=>scrypt(pw,salt,32,{N:131072,r:8,p:1,maxmem:160*1024*1024})
const assets=new Map(Object.entries({
  '/join':['index.html','text/html'],
  '/app.js':['app.js','application/javascript'],
  '/manifest.webmanifest':['manifest.webmanifest','application/manifest+json'],
  '/icon192.png':['icon192.png','image/png'], '/icon512.png':['icon512.png','image/png'],
  '/sw.js':['sw.js','application/javascript'],
  '/therapie':['../../therapist-app/releases/web/r0426/colleague.html','text/html']
}))

async function startLab({directory,clock=Date.now}={}) {
 const db=new DatabaseSync(directory?path.join(directory,'accounts-lab-v3.sqlite'):':memory:')
 const catalog=openCatalog(db,directory)
 db.exec(`
   PRAGMA busy_timeout=3000;
   CREATE TABLE IF NOT EXISTS users(
    id INTEGER PRIMARY KEY, login TEXT UNIQUE, name TEXT, color TEXT, salt BLOB, verifier BLOB,
    created INTEGER NOT NULL, active INTEGER DEFAULT 1, fav TEXT DEFAULT '[]', profile TEXT UNIQUE,
    resetHash TEXT, resetUntil INTEGER);
   CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, uid INTEGER, expires INTEGER, device TEXT UNIQUE);
 `)
 const sql=q=>db.prepare(q)
 const user=n=>sql('SELECT * FROM users WHERE login=?').get(key(n))
 function transaction(work) {
  db.exec('BEGIN IMMEDIATE')
  try {const result=work();db.exec('COMMIT');return result}
  catch(e) {db.exec('ROLLBACK');throw e}
 }
 // Die folgenden Befugnisse gehören allein dem Testprozess, nicht einem vom Client gelieferten Feld.
 const admin={
  ...catalog.admin,
  notifications:()=>sql('SELECT name,created FROM users ORDER BY id').all().map(row=>({...row})),
  revoke(name) {
   return transaction(()=>{
    const u=user(name)
    if(!u)throw Error('Konto fehlt')
    catalog.block(u.id)
    sql('UPDATE users SET active=-1,resetHash=NULL,resetUntil=NULL WHERE id=?').run(u.id)
    sql('DELETE FROM sessions WHERE uid=?').run(u.id)
   })
  },
  devices(name) {
   return sql('SELECT device,expires FROM sessions WHERE uid=(SELECT id FROM users WHERE login=?) AND expires>?')
    .all(key(name),clock()).map(row=>({...row}))
  },
  dropDevice(name,device) {
   return sql('DELETE FROM sessions WHERE uid=(SELECT id FROM users WHERE login=?) AND device=?')
    .run(key(name),device).changes===1
  },
  issueReset(name,verified) {
   if(verified!==true)throw Error('Identität prüfen')
   return transaction(()=>{
    const u=user(name)
    if(u?.active!==1)throw Error('Kein aktives Konto')
    const code=nonce()
    sql('UPDATE users SET resetHash=?,resetUntil=? WHERE id=?').run(hash(code),clock()+600000,u.id)
    sql('DELETE FROM sessions WHERE uid=?').run(u.id)
    return code
   })
  }
 }
 let busy=false,attempts=[],host
 let networkDown=false
 const disconnected=[]
 const server=http.createServer(async(req,res)=>{
 if(networkDown){disconnected.push(req.url);res.destroy();return}
 res.setHeader('Cache-Control','no-store')
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('Referrer-Policy','no-referrer')
 res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'; connect-src 'self'")
 const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value))}
 const route=req.url
 try{
 if(req.headers.host!==host||req.socket.remoteAddress!=='127.0.0.1')return send(403,'Nur lokal')
 if(req.method==='GET'&&assets.has(route)){
  const [file,type]=assets.get(route)
  let bytes=fs.readFileSync(path.join(__dirname,file))
  if(route==='/therapie')bytes=Buffer.from(adapt(bytes.toString()))
  res.writeHead(200,{'Content-Type':type+(type.startsWith('image/')?'':'; charset=utf-8')})
  return res.end(bytes)
 }
 if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json')return send(403,'Anfrage abgelehnt')
 let raw='';req.setEncoding('utf8')
 for await(const part of req){raw+=part;if(raw.length>2048)return send(413,'Zu groß')}
 let body;try{body=JSON.parse(raw)}catch{return send(400,'Ungültige Eingabe')}
 if(!body||typeof body!=='object')return send(400,'Ungültige Anfrage')
 const session=hash((req.headers.cookie||'').match(/(?:^|; )kgg_v3=([a-f0-9]{64})/)?.[1]||'')
 const now=clock()
 if(['/register','/login','/reset'].includes(route)){
  const reset=route==='/reset', register=route==='/register'
  if(!exactKeys(body,reset?['name','password','code']:['name','password','color']))return send(400,'Ungültige Eingabe')
  const name=typeof body.name==='string'?body.name.normalize('NFKC').trim():'',pw=body.password
  if(!/^Labor [A-Z0-9]{1,6}$/i.test(name)||typeof pw!=='string'||pw.length<12||pw.length>128)
    return send(400,'Nur Laborprofile und ein Testpasswort mit 12 bis 128 Zeichen verwenden.')
  if(reset && (typeof body.code!=='string'||!/^[a-f0-9]{64}$/.test(body.code)))return send(400,'Ungültige Eingabe')
  attempts=attempts.filter(t=>now-t<60000)
  if(busy||attempts.length>=18)return send(429,'Bitte kurz warten.')
  attempts.push(now);busy=true
  try{
   const u=user(name)
   const salt=register||reset||!u?crypto.randomBytes(16):u.salt
   const verifier=await derive(pw,salt)
   const active=user(name)
   if(reset){
    // Gültigkeit nach der asynchronen Ableitung erneut am gespeicherten Stand prüfen.
    const updated=transaction(()=>{
     const result=sql('UPDATE users SET salt=?,verifier=?,resetHash=NULL,resetUntil=NULL WHERE login=? AND resetHash=? AND resetUntil>? AND active=1')
       .run(salt,verifier,key(name),hash(body.code),clock())
     if(result.changes)sql('DELETE FROM sessions WHERE uid=?').run(active.id)
     return result.changes===1
    })
    return updated?send(200,{}):send(401,'Rücksetzung nicht möglich.')
   }
   if(register){
    if(!['Petrol','Blau','Violett','Orange','Rot'].includes(body.color))return send(400,'Farbe auswählen')
    if(active)return send(409,'Name bereits vergeben.')
    sql('INSERT INTO users(login,name,color,salt,verifier,created,profile) VALUES(?,?,?,?,?,?,?)')
      .run(key(name),name,body.color,salt,verifier,now,nonce(16))
   } else if(!active||!u||!crypto.timingSafeEqual(active.verifier,verifier)||active.active!==1||active.resetHash){
    return send(401,'Anmeldung nicht möglich.')
   }
   const current=user(name)
   const token=nonce(),binding=nonce(16)
   transaction(()=>{
    sql('DELETE FROM sessions WHERE hash=? OR expires<=?').run(session,clock())
    sql('INSERT INTO sessions VALUES(?,?,?,?)').run(hash(token),current.id,clock()+86400000,binding)
   })
   res.setHeader('Set-Cookie','kgg_v3='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400')
   return send(200,{binding})
  }finally{busy=false}
 }
 const u=sql('SELECT users.*,device FROM users JOIN sessions ON uid=id WHERE hash=? AND expires>?').get(session,now)
 if(!u||u.active!==1||u.resetHash)return send(401,'Bitte anmelden.')
 if(body.binding!==u.device && (route!=='/me'||body.binding!==undefined))return send(409,'Anmeldung hat sich geändert.')
 if(route==='/logout'){
  sql('DELETE FROM sessions WHERE hash=?').run(session)
  res.setHeader('Set-Cookie','kgg_v3=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return send(200,{})
 }
 if(route==='/proposal'){
  if(!exactKeys(body,['binding','id'])||typeof body.id!=='string')return send(400,'Ungültige Testdaten.')
  const result=catalog.status(u.id,body.id)
  return result?send(200,result):send(404,'Vorschlag nicht vorhanden.')
 }
 if(route==='/propose'){
  if(!exactKeys(body,['binding','base','exercise']))return send(400,'Ungültige Testdaten.')
  return send(200,catalog.propose(u.id,{base:body.base,exercise:body.exercise}))
 }
 if(route!=='/favorite'&&route!=='/me')return send(403,'Keine Berechtigung.')
 const {version,exercises}=catalog.read()
 const ids=new Set(exercises.map(x=>x.id))
 const fav=new Set(JSON.parse(u.fav))
 const visible=()=>[...fav].filter(id=>ids.has(id))
 if(route==='/favorite'){
  if(!exactKeys(body,['binding','version','id','on'])||!ids.has(body.id)||typeof body.on!=='boolean')return send(400,'Ungültig')
  if(body.version!==version)return send(409,'Bibliothek neu laden.')
  if(body.on)fav.add(body.id);else fav.delete(body.id)
  sql('UPDATE users SET fav=? WHERE id=?').run(JSON.stringify([...fav]),u.id)
  return send(200,visible())
 }
 return send(200,{name:u.name,color:u.color,profile:u.profile,binding:u.device,fav:visible(),version,
   ...(version!==body.version||body.binding!==u.device?{exercises}:{})})
 }catch(err){
   if([400,409].includes(err.status))return send(err.status,err.message)
   return send(503,'Bibliothek derzeit nicht verfügbar.')
 }
 })
 await new Promise((resolve,reject)=>{
  server.once('error',reject)
  server.listen(0,'127.0.0.1',()=>{host='127.0.0.1:'+server.address().port;resolve()})
 })
 return {url:'http://'+host,admin,disconnected,
  setDisconnected(value){networkDown=value},
  async close(){
  await new Promise(resolve=>{server.close(resolve);server.closeIdleConnections()})
  db.close()
 }}
}
module.exports={startLab}
