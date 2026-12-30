'use strict'
const $=id=>document.getElementById(id)
const palette={Petrol:'#06746c',Blau:'#2156b4',Violett:'#7843ae',Orange:'#c95812',Rot:'#b93346'}
let creating=false,page='welcome',state=null,epoch=0,running=null,promptEvent
const cacheKey='kgg-lab-offline-v3',activeKey='kgg-lab-current-v3'
let detached=false,expiryTimer
for(const [color,hex] of Object.entries(palette)){
 const el=document.createElement('input')
 el.type='radio';el.name='color';el.value=color;el.ariaLabel=color;el.style.background=hex
 el.checked=color==='Petrol';el.onchange=()=>$('label').textContent=color
 document.querySelector('.row').append(el)
}
function show(next){
 page=next
 for(const id of ['welcome','account','waiting','home'])$(id).hidden=id!==next
 $('logout').hidden=!['waiting','home'].includes(next);$('msg').textContent=''
}
function auth(create){
 epoch++;creating=create;show('account')
 $('heading').textContent=$('submit').textContent=create?'Konto erstellen':'Anmelden'
 $('colors').hidden=!create;$('pw').autocomplete=create?'new-password':'current-password'
}
$('signup').onclick=()=>auth(true);$('signin').onclick=()=>auth(false)
$('cancel').onclick=()=>{$('pw').value='';show('welcome')}
async function post(path,payload={}){
 const response=await fetch('/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(12000)})
 const result=await response.json()
 if(!response.ok)throw Object.assign(Error(result),{status:response.status})
 return result
}
function active(){
 try{return localStorage.getItem(activeKey)}
 catch{return null}
}
function closeFrame(){
 const app=$('therapy')
 app.onload=null;app.hidden=$('back').hidden=true
 app.removeAttribute('src')
 delete app.dataset.scope;delete app.dataset.pictures;delete app.dataset.imported
}
function reset(remove=true){
 const binding=state?.binding
 epoch++;state=null;clearTimeout(expiryTimer)
 closeFrame()
 $('list').replaceChildren();$('form').reset();$('label').textContent='Petrol'
 $('hello').textContent=$('status').textContent=''
 $('dot').style.background=''
 try{
  if(remove&&(!binding||active()===binding)){
   localStorage.removeItem(cacheKey)
   localStorage.removeItem(activeKey)
  }
 }catch{}
 show('welcome')
}
function remember(){
 if(!state||active()!==state.binding)return
 const warning='Lokale Kopie konnte nicht gesichert werden.'
 try{
  localStorage.setItem(cacheKey,JSON.stringify({until:Date.now()+8*3600000,state}))
  if($('msg').textContent===warning)$('msg').textContent=''
 }catch{
  // Eine ältere Kopie darf die bestätigte Änderung offline nicht zurückdrehen.
  try{if(active()===state.binding)localStorage.removeItem(cacheKey)}catch{}
  $('msg').textContent=warning
 }
}
function loadCopy(binding){
 let saved
 try{saved=JSON.parse(localStorage.getItem(cacheKey)||'null')}catch{}
 if(binding && saved?.state?.binding===binding && saved.until>Date.now()){
  state=saved.state;display(true)
  clearTimeout(expiryTimer)
  expiryTimer=setTimeout(()=>{if(state?.binding===binding)refresh()},saved.until-Date.now()+1)
 }else{
  reset()
  $('msg').textContent='Keine Verbindung. Bitte in der Praxis erneut öffnen.'
 }
}
addEventListener('storage',e=>{
 if(e.key!==activeKey && e.key!==null)return
 if(state && active()!==state.binding){
  reset(false);detached=true
 }
})
function display(offline=false){
 show('home');$('hello').textContent='Hallo, '+state.name
 $('dot').style.background=palette[state.color]
 $('status').textContent=(offline?'Offline · letzte Kopie':'Abgeglichen')+' · '+state.exercises.length+' Übungen · '+state.fav.length+' gemerkt'
 $('list').replaceChildren()
 for(const e of state.exercises){
  const card=document.createElement('article'),title=document.createElement('h2'),photos=document.createElement('div'),save=document.createElement('button')
  title.textContent=e.name;photos.className='photos'
  e.images.forEach((src,i)=>{const img=new Image();img.alt=e.name+' · '+(i+1);img.src=src;photos.append(img)})
  const liked=state.fav.includes(e.id);save.textContent=liked?'✓ Gemerkt':'Merken';save.disabled=offline
  save.onclick=async()=>{
   const stamp=++epoch;save.disabled=true
   try{const fav=await post('favorite',{binding:state.binding,version:state.version,id:e.id,on:!liked});if(stamp===epoch&&active()===state.binding){state.fav=fav;display();remember()}}
   catch(err){if(stamp!==epoch)return;if(err.status===401)reset();else if(err.status===409)await refresh();else $('msg').textContent='Änderung nicht gespeichert.';save.disabled=false}
  }
  card.append(title,photos,save);$('list').append(card)
 }
}
async function refresh(){
 if(running===epoch||page==='account'||detached)return
 const stamp=epoch,binding=state?.binding||active()||undefined
 running=stamp
 try{
  const result=await post('me',{version:state?.version,binding})
  if(stamp!==epoch)return
  if(active()!==result.binding&&active()!==null){reset(false);detached=true;return}
  if(!active())localStorage.setItem(activeKey,result.binding)
  if(state&&(result.version!==state.version||result.profile!==state.profile))closeFrame()
  const next={...state,...result}
  const changed=JSON.stringify(next)!==JSON.stringify(state)||$('status').textContent.startsWith('Offline')
  clearTimeout(expiryTimer)
  state=next
  if(changed)display()
  remember()
 }catch(e){
  if(stamp!==epoch)return
  if(binding&&binding!==active()){reset(false);detached=true;return}
  if(e.status===401||e.status===403)reset()
  else if(e.status===409){reset(false);detached=true}
  else loadCopy(binding)
 }finally{if(running===stamp)running=null}
}
$('form').onsubmit=async ev=>{
 ev.preventDefault();$('submit').disabled=true;$('msg').textContent=''
 try{
  const result=await post(creating?'register':'login',{name:$('name').value,password:$('pw').value,color:$('form').elements.color.value})
  epoch++;detached=false;state=null
  $('pw').value=''
  localStorage.removeItem(cacheKey)
  localStorage.setItem(activeKey,result.binding)
  show('waiting');await refresh()
 }catch(e){$('msg').textContent=e.status?e.message:'Anmeldung derzeit nicht erreichbar.'}
 finally{$('submit').disabled=false}
}
$('logout').onclick=async()=>{
 const binding=state?.binding||active()
 const stamp=++epoch
 try{await post('logout',{binding});if(stamp===epoch)reset()}
 catch(err){
  if(stamp!==epoch)return
  if(err.status===401)reset()
  else if(err.status===409){reset(false);detached=true}
  else $('msg').textContent='Zum Abmelden bitte Verbindung herstellen.'
 }
}
$('open').onclick=()=>{
 if(!state||active()!==state.binding)return
 const {profile,version,exercises,binding}=state
 const app=$('therapy')
 closeFrame()
 const scope=profile+'-'+version
 app.dataset.scope=scope
 function valid(){return state?.binding===binding&&active()===binding&&app.dataset.scope===scope}
 app.onload=async()=>{
  if(!valid())return
  try{
   const bridge=app.contentWindow.KGGNativeExerciseSync
   if(!bridge&&app.contentWindow.location.href==='about:blank')return
   const result=bridge.merge({exerciseBank:exercises.map(({name,id})=>({id,name,updatedAt:'2026-12-21T00:00:00Z'}))})
   if(result.bank.total!==exercises.length)throw Error('wrong count')
   let count=0
   for(const e of exercises){
    if(!e.images.length)continue
    const saved=await app.contentWindow.importLabPictures(e.name,e.images)
    if(!valid())return
    if(saved!==e.images.length)throw Error('image count')
    count+=saved
   }
   if(!valid())return
   app.dataset.pictures=String(count)
   app.dataset.imported=String(result.bank.total);app.hidden=$('back').hidden=false
  }catch(err){
   if(!valid())return
   console.error(err.message);$('msg').textContent='Übernahme nicht möglich.'
  }
 }
 app.src='/therapie'
}
$('back').onclick=closeFrame
addEventListener('beforeinstallprompt',e=>{e.preventDefault();promptEvent=e})
$('install').onclick=async()=>{
 if(promptEvent){await promptEvent.prompt();promptEvent=null;return}
 $('help').hidden=false;$('help').textContent='iPhone oder iPad · In Safari auf Teilen und „Zum Home-Bildschirm“ tippen. Android · In Chrome das Menü öffnen und „App installieren“ wählen. Im Laborfenster ist keine Installation möglich.'
}
if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{})
addEventListener('offline',()=>{if(page==='home')refresh()});addEventListener('online',refresh);addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()})
setInterval(()=>{if(!document.hidden&&['home','waiting'].includes(page))refresh()},4000)
refresh()
