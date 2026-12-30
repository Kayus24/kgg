'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {promisify}=require('node:util');
const {setTimeout:delay}=require('node:timers/promises');
const {chromium}=require('playwright');
const mkdtemp=promisify(fs.mkdtemp),rm=promisify(fs.rm);
const ROOT=path.resolve(__dirname,'..');
const OUT=path.resolve(__dirname,'..','tmp','offen','T52-browser-evidence');
const PLAN={i:'synthetic-compact-t52',t:'Synthetic compact-card acceptance',v:1,d:6,e:[['Exercise A',3,'B','kg','Wdh'],['Exercise B',3,'B','kg','Wdh']]};
const TOKEN='KGGH2:'+Buffer.from(JSON.stringify(PLAN),'utf8').toString('base64url');
function mime(file){return ({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'})[path.extname(file)]||'application/octet-stream'}
function createServer(){return http.createServer((req,res)=>{
 let pathname;try{pathname=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);if(pathname==='/')pathname='/index.html'}catch{res.writeHead(400).end();return}
 const file=path.resolve(ROOT,'.'+pathname);
 if(file!==ROOT&&!file.startsWith(ROOT+path.sep)){res.writeHead(403).end();return}
 fs.readFile(file,(error,data)=>{if(error){res.writeHead(error.code==='ENOENT'?404:500).end();return}
  res.writeHead(200,{'content-type':mime(file),'cache-control':'no-store','x-content-type-options':'nosniff'});res.end(data);
 });
})}
async function waitFor(fn,label,timeout=12000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{const v=await fn();if(v)return v}catch(e){last=e}await delay(100)}throw Error('Timed out waiting for '+label+(last?': '+last.message:''))}
async function main(){
 await fs.promises.mkdir(OUT,{recursive:true});
 const profile=await mkdtemp(path.join(os.tmpdir(),'kgg-t52-profile-'));
 const server=createServer();let context,serverStarted=false,primaryError=null;
 const evidence={startedAt:new Date().toISOString(),syntheticOnly:true,defaultCompactMode:true,uiStateInjection:false,cssClassMutation:false,externalRequests:'blocked',steps:[]};
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});serverStarted=true;
  const address=server.address();assert(address&&typeof address==='object'&&address.port>0);
  evidence.loopbackPort=address.port;const base='http://127.0.0.1:'+address.port+'/';
  context=await chromium.launchPersistentContext(profile,{headless:true,executablePath:chromium.executablePath(),serviceWorkers:'allow',args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.hostname==='127.0.0.1'&&url.port===String(address.port))return route.continue();evidence.steps.push({type:'blocked-request',url:url.origin+url.pathname});return route.abort('blockedbyclient')});
  const page=context.pages()[0]||await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'?plan='+encodeURIComponent(TOKEN),{waitUntil:'domcontentloaded'});
  await waitFor(()=>page.locator('#plan:not(.hide)').count().then(n=>n===1),'synthetic plan');
  await waitFor(()=>page.locator('#kggSetViewSwitch[aria-checked="true"]').count().then(n=>n===1),'default compact view');
  await waitFor(()=>page.evaluate(()=>document.body.classList.contains('kggAlwaysCollapsed')&&document.querySelector('#list .ex')?.dataset.kggAlwaysBound==='1'),'default collapsed-card owner');
  if(await page.locator('#installBox:not(.hide)').count())await page.locator('#installBox button').filter({hasText:'Nein danke'}).click();
  const initial=await page.evaluate(()=>({mode:localStorage.getItem('kggPatientSetViewModeV1'),compact:document.body.classList.contains('kggSetViewCompact'),collapsed:document.body.classList.contains('kggCardsCollapsed'),alwaysCollapsed:document.body.classList.contains('kggAlwaysCollapsed'),stylePresent:!!document.getElementById('kggPatientCardSettingsStyle'),cards:[...document.querySelectorAll('#list .ex')].map(c=>({open:c.classList.contains('kggOpen'),setHeight:c.querySelector('.set').getBoundingClientRect().height,setDisplay:getComputedStyle(c.querySelector('.set')).display,cardRect:c.getBoundingClientRect().toJSON(),setRect:c.querySelector('.set').getBoundingClientRect().toJSON()}))}));
  assert.equal(initial.mode,null);assert.equal(initial.compact,true);assert.equal(initial.collapsed,false);assert.equal(initial.alwaysCollapsed,true);assert.equal(initial.cards.length,2);assert(initial.cards.every(c=>!c.open&&c.setHeight<=1),'default compact cards are not visually collapsed: '+JSON.stringify(initial.cards));
  evidence.steps.push({type:'default-compact-baseline',at:new Date().toISOString(),...initial});
  await page.screenshot({path:path.join(OUT,'T52-collapsed-baseline.png'),fullPage:true});
  const card=page.locator('#list .ex').nth(0);
  await card.locator('h3').click();
  await waitFor(()=>card.evaluate(el=>el.classList.contains('kggOpen')&&getComputedStyle(el.querySelector('.set')).display!=='none'),'card expansion gesture');
  const expanded=await card.evaluate(el=>({open:el.classList.contains('kggOpen'),display:getComputedStyle(el.querySelector('.set')).display,rect:(()=>{const r=el.querySelector('.set').getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}})(),proxyCount:el.querySelectorAll('.kggCompactTapProxy').length,compact:document.body.classList.contains('kggSetViewCompact'),collapsed:document.body.classList.contains('kggCardsCollapsed')}));
  assert.equal(expanded.open,true);assert.notEqual(expanded.display,'none');assert(expanded.rect.width>0&&expanded.rect.height>0);assert(expanded.proxyCount>=2);assert.equal(expanded.compact,true);assert.equal(expanded.collapsed,false);
  evidence.steps.push({type:'expanded-by-real-card-heading-click',at:new Date().toISOString(),...expanded});
  await page.screenshot({path:path.join(OUT,'T52-expanded-compact-card.png'),fullPage:true});
  await card.locator('.set').first().locator('.kggCompactTapProxy[data-kgg-key="a"]').click();
  await waitFor(()=>page.locator('#pad:not(.hide)').count().then(n=>n===1),'compact input proxy opens keypad');
  const pad=await page.evaluate(()=>({visible:!document.getElementById('pad').classList.contains('hide'),active:window.__kggPadDraftApi?.getActive()?.input?.getAttribute('onclick')||null,bodyPadOpen:document.body.classList.contains('kggPadOpen'),cardOpen:document.querySelector('#list .ex').classList.contains('kggOpen'),proxyActive:!!document.querySelector('.kggCompactTapProxy .kggCompactSourceRing.kggActive')}));
  assert.equal(pad.visible,true);assert.match(pad.active,/ei:0,s:1,side:'B',key:'a'/);assert.equal(pad.cardOpen,true);
  evidence.steps.push({type:'real-compact-tap-proxy-opens-keypad',at:new Date().toISOString(),...pad});
  await page.screenshot({path:path.join(OUT,'T52-compact-keypad.png'),fullPage:true});
  assert.deepEqual(errors,[]);
  evidence.consoleErrors=errors;evidence.status='PASS';evidence.finishedAt=new Date().toISOString();
  await fs.promises.writeFile(path.join(OUT,'T52-browser-evidence.json'),JSON.stringify(evidence,null,2)+'\n');
  console.log(JSON.stringify(evidence,null,2));
 }catch(error){primaryError=error;evidence.status='FAIL';evidence.error=error.stack||String(error);evidence.finishedAt=new Date().toISOString();await fs.promises.writeFile(path.join(OUT,'T52-browser-evidence.json'),JSON.stringify(evidence,null,2)+'\n').catch(()=>{});throw error}
 finally{if(context){try{await context.close()}catch(e){if(!primaryError)throw e}}if(serverStarted)await new Promise(resolve=>server.close(resolve));await rm(profile,{recursive:true,force:true})}
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1});
