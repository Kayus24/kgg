'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {promisify}=require('node:util');
const {setTimeout:delay}=require('node:timers/promises');
const {chromium}=require('playwright');
const mkdtemp=promisify(fs.mkdtemp);
const rm=promisify(fs.rm);
const ROOT=path.resolve(__dirname,'..');
const OUT=path.resolve(__dirname,'..','tmp','offen','T51-browser-evidence');
const PLAN={i:'synthetic-warning-t51',t:'Synthetic warning acceptance',v:1,d:6,e:[['Exercise A',3,'B','kg','Wdh'],['Exercise B',3,'B','kg','Wdh']]};
const TOKEN='KGGH2:'+Buffer.from(JSON.stringify(PLAN),'utf8').toString('base64url');
const DAY1=[[[10,8],[12,7],[14,6]],[[20,10],[25,9],[30,8]]];
const DAY2=[[20,10],[25,9],[30,8]];
function mime(file){return ({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'})[path.extname(file)]||'application/octet-stream'}
function createServer(){
 const server=http.createServer((req,res)=>{
  let pathname;try{pathname=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);if(pathname==='/')pathname='/index.html'}catch{res.writeHead(400).end();return}
  const file=path.resolve(ROOT,'.'+pathname);
  if(file!==ROOT&&!file.startsWith(ROOT+path.sep)){res.writeHead(403).end();return}
  fs.readFile(file,(error,data)=>{if(error){res.writeHead(error.code==='ENOENT'?404:500).end();return}
   res.writeHead(200,{'content-type':mime(file),'cache-control':'no-store','x-content-type-options':'nosniff'});res.end(data);
  });
 });
 return server;
}
async function waitFor(fn,label,timeout=15000){
 const end=Date.now()+timeout;let last;
 while(Date.now()<end){try{const value=await fn();if(value)return value}catch(e){last=e}await delay(100)}
 throw Error('Timed out waiting for '+label+(last?': '+last.message:''));
}
async function enterValue(page,input,value){
 if(await page.locator('#installBox:not(.hide)').count())await page.locator('#installBox .btn2').click();
 const card=input.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ex ")][1]');
 await page.waitForFunction(()=>!window.__kggPadClosedAt||Date.now()-window.__kggPadClosedAt>=475);
 if(!await card.evaluate(el=>el.classList.contains('kggOpen'))){
  await card.locator('h3').click();
  await waitFor(()=>card.evaluate(el=>el.classList.contains('kggOpen')),'card opened by heading');
 }
 await input.click();
 await page.locator('#pad').waitFor({state:'visible'});
 assert.equal(await input.evaluate(el=>window.__kggPadDraftApi.getActive()?.input===el),true);
 for(const digit of String(value))await page.locator('.padGrid button').filter({hasText:new RegExp('^'+digit+'$')}).click();
 await page.locator('.padOk').click();
 await waitFor(async()=>await input.inputValue()===String(value),'committed numpad value');
 assert.equal(await input.inputValue(),String(value));
}
async function main(){
 await fs.promises.mkdir(OUT,{recursive:true});
 const profile=await mkdtemp(path.join(os.tmpdir(),'kgg-t51-profile-'));
 const server=createServer();let context,page,serverStarted=false,primaryError=null;
 const evidence={startedAt:new Date().toISOString(),host:'127.0.0.1',externalRequests:'blocked',syntheticOnly:true,uiFixture:'legacy numpad mode; cards opened via their visible headings; each value entered by pointer click on the real input and visible keypad controls; no application state injected',steps:[]};
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});serverStarted=true;
  const address=server.address();assert(address&&typeof address==='object'&&address.port>0);
  const base='http://127.0.0.1:'+address.port+'/';
  context=await chromium.launchPersistentContext(profile,{headless:true,executablePath:chromium.executablePath(),serviceWorkers:'allow',args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
  await context.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.hostname==='127.0.0.1'&&url.port===String(address.port))return route.continue();
   evidence.steps.push({type:'blocked-request',url:url.origin+url.pathname});
   return route.abort('blockedbyclient');
  });
  page=context.pages()[0]||await context.newPage();
  const consoleErrors=[];page.on('pageerror',e=>consoleErrors.push(e.message));
  await page.addInitScript(()=>{localStorage.setItem('kggPatientSetViewModeV1','legacy');localStorage.setItem('kggInstallAsked','1');window.__kggMismatchEvents=[];window.addEventListener('kggmismatchwarning',e=>window.__kggMismatchEvents.push({at:Date.now(),detail:e.detail}))});
  await page.goto(base+'?kggReactPad=0&plan='+encodeURIComponent(TOKEN),{waitUntil:'domcontentloaded'});
  await waitFor(()=>page.locator('#plan:not(.hide)').count().then(n=>n===1), 'synthetic plan render');
  await waitFor(()=>page.evaluate(()=>!!navigator.serviceWorker?.controller),'service worker controller');
  await page.waitForFunction(()=>document.body.classList.contains('kggAlwaysCollapsed')&&document.querySelector('#list .ex')?.dataset.kggAlwaysBound==='1');
  assert.equal(await page.locator('#kggSetViewSwitch').getAttribute('aria-checked'),'false');
  evidence.steps.push({type:'loaded',at:new Date().toISOString(),port:address.port,serviceWorker:await page.evaluate(()=>navigator.serviceWorker.controller.scriptURL)});
  for(let ei=0;ei<2;ei++){
   const inputs=page.locator('#list .ex').nth(ei).locator('input.num');
   for(let si=0;si<3;si++){
    await enterValue(page,inputs.nth(si*2),DAY1[ei][si][0]);
    await enterValue(page,inputs.nth(si*2+1),DAY1[ei][si][1]);
   }
  }
  const day1=await page.evaluate(()=>({day:d,values:JSON.parse(localStorage[Object.keys(localStorage).find(k=>k.endsWith('-values'))]||'{}')}));
  assert.equal(day1.day,1);
  await page.locator('#plan .btn').click();
  await page.locator('#end').waitFor({state:'visible'});
  await page.getByRole('button',{name:'Zurück zum Plan'}).click();
  await waitFor(()=>page.evaluate(()=>d===2),'day 2 after finalize');
  const before=await page.evaluate(()=>({values:JSON.parse(localStorage[Object.keys(localStorage).find(k=>k.endsWith('-values'))]||'{}'),day:d,done:JSON.parse(localStorage[Object.keys(localStorage).find(k=>k.endsWith('-done'))]||'[]')}));
  assert.deepEqual(before.done,[1]);
  const inputs=page.locator('#list .ex').nth(0).locator('input.num');
  for(let si=0;si<3;si++){
   await enterValue(page,inputs.nth(si*2),DAY2[si][0]);
   if(si<2)await enterValue(page,inputs.nth(si*2+1),DAY2[si][1]);
  }
  const beforeWarning=await page.evaluate(()=>({values:JSON.parse(localStorage[Object.keys(localStorage).find(k=>k.endsWith('-values'))]||'{}'),day:d}));
  await enterValue(page,inputs.nth(5),DAY2[2][1]);
  const warning=await waitFor(()=>page.evaluate(()=>window.__kggMismatchEvents?.[0]||null),'timestamped mismatch warning');
  await page.locator('#kggMismatchNotice[role="alert"]').waitFor({state:'visible'});
  const after=await page.evaluate(()=>({values:JSON.parse(localStorage[Object.keys(localStorage).find(k=>k.endsWith('-values'))]||'{}'),notice:document.getElementById('kggMismatchNotice')?.innerText,day:d}));
  assert.match(after.notice,/Möglicherweise wurden die Werte/);
  const changed=Object.keys(after.values).filter(k=>beforeWarning.values[k]!==after.values[k]);
  assert.deepEqual(changed,['2|0|3|B|b']);
  assert.equal(after.values['2|0|3|B|b'],'8');
  assert.equal(after.values['1|1|1|B|a'],'20');
  assert.equal(after.values['2|1|1|B|a'],undefined);
  evidence.warning={at:new Date(warning.at).toISOString(),detail:warning.detail,visibleText:after.notice,day:after.day,changedKeys:changed,priorValuesUnchanged:true};
  await page.screenshot({path:path.join(OUT,'T51-warning.png'),fullPage:true});
  evidence.steps.push({type:'visible-warning-and-unchanged-values',result:'PASS'});
  await waitFor(()=>page.evaluate(()=>caches.keys().then(keys=>keys.length>0)),'service worker cache');
  await context.setOffline(true);
  await page.reload({waitUntil:'domcontentloaded'});
  await waitFor(()=>page.evaluate(()=>document.querySelectorAll('#list .ex').length===2&&!!navigator.serviceWorker?.controller),'offline reload app and controller');
  const offline=await page.evaluate(()=>({online:navigator.onLine,day:d,values:JSON.parse(localStorage[Object.keys(localStorage).find(k=>k.endsWith('-values'))]||'{}'),notice:document.getElementById('kggMismatchNotice')?.innerText||null,controller:!!navigator.serviceWorker?.controller,exercises:document.querySelectorAll('#list .ex').length}));
  assert.equal(offline.online,false);assert.equal(offline.day,2);assert.equal(offline.exercises,2);assert.equal(offline.values['2|0|3|B|b'],'8');
  assert.deepEqual(offline.values,after.values);
  assert.deepEqual(consoleErrors,[]);
  evidence.offlineReload={at:new Date().toISOString(),...offline};
  evidence.consoleErrors=consoleErrors;
  evidence.status='PASS';evidence.finishedAt=new Date().toISOString();
  await fs.promises.writeFile(path.join(OUT,'T51-browser-evidence.json'),JSON.stringify(evidence,null,2)+'\n');
  console.log(JSON.stringify(evidence,null,2));
 }catch(error){primaryError=error;evidence.status='FAIL';evidence.error=error.stack||String(error);evidence.finishedAt=new Date().toISOString();await fs.promises.writeFile(path.join(OUT,'T51-browser-evidence.json'),JSON.stringify(evidence,null,2)+'\n').catch(()=>{});throw error}
 finally{
  if(context){try{await context.setOffline(false)}catch{}try{await context.close()}catch(e){if(!primaryError)throw e}}
  if(serverStarted)await new Promise(resolve=>server.close(resolve));
  await rm(profile,{recursive:true,force:true});
 }
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1});
