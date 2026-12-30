'use strict';
const {cleanupBrowserSession}=require('./kgg_browser_harness_cleanup.cjs');
const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const plan={i:'synthetic-browser-50',t:'Synthetic browser acceptance',v:1,d:6,e:[['A',3,'B','kg','Wdh'],['B',3,'B','kg','Wdh']]};
const token='KGGH2:'+Buffer.from(JSON.stringify(plan),'utf8').toString('base64url');
const base='http://127.0.0.1:8765/';
const url=base+'?kggReactPad=0&plan='+encodeURIComponent(token);
async function main(){
 const targets=await (await fetch('http://127.0.0.1:9333/json/list')).json();
 const target=targets.find(x=>x.type==='page');assert(target?.webSocketDebuggerUrl,'isolated Edge page target missing');
 const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true})});
 let id=0;const pending=new Map(),logs=[];ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)}if(m.method==='Runtime.consoleAPICalled')logs.push({type:m.params.type,args:m.params.args?.map(a=>a.value||a.description)});if(m.method==='Runtime.exceptionThrown')logs.push({exception:m.params.exceptionDetails?.text});if(m.method==='Network.loadingFailed')logs.push({networkFailed:m.params.errorText,url:m.params.requestId});});
 const call=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}))});
 const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result?.value};
 const waitFor=async expression=>{for(let i=0;i<600;i++){try{const v=await evaluate(expression);if(v)return v}catch{}await delay(200)}throw Error('Timed out waiting for '+expression)};
 let runError;try{
 await call('Page.enable');await call('Runtime.enable');await call('Network.enable');await call('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});await call('Page.navigate',{url});
 const state=JSON.parse(await waitFor("(()=>{const x={title:document.title,ready:document.readyState,plan:document.getElementById('plan')?.className,ex:document.querySelectorAll('#list .ex').length,inputs:document.querySelectorAll('input.num').length};return x.ready==='complete'&&x.ex===2?JSON.stringify(x):null})()"));
 assert(!state.plan.includes('hide'));assert(state.inputs>=12);
 const legacy=JSON.parse(await evaluate("(()=>{const input=document.querySelector('input.num');input.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'mouse'}));return JSON.stringify({open:!document.getElementById('pad').classList.contains('hide'),active:!!window.__kggNumpadEditingApi?.getEditingInput(),buttons:[...document.querySelectorAll('#pad button')].map(b=>({text:b.textContent.trim(),onclick:b.getAttribute('onclick'),id:b.id,className:b.className}))})})()"));
 assert(legacy.open&&legacy.active,'legacy pointer event should open the actual numpad');
 const sw=JSON.parse(await waitFor("navigator.serviceWorker?.controller?JSON.stringify({controller:true,scope:navigator.serviceWorker.controller.scriptURL}):null"));
 await call('Page.navigate',{url:base+'?kggReactPad=1&kggReactGrid=1&plan='+encodeURIComponent(token)});
 const react=JSON.parse(await waitFor("(()=>{const roots=[...document.querySelectorAll('[data-kgg-react-island]')].map(e=>e.getAttribute('data-kgg-react-island'));return document.readyState==='complete'&&roots.includes('numpad-header')&&roots.includes('numpad-grid')&&document.querySelectorAll('[data-kgg-react-numpad-grid] > button').length===12?JSON.stringify({ex:document.querySelectorAll('#list .ex').length,roots,gridButtons:document.querySelectorAll('[data-kgg-react-numpad-grid] > button').length,inputs:document.querySelectorAll('input.num').length}):null})()"));
 assert.equal(react.ex,2);assert(react.inputs>=12);assert(react.gridButtons>0,'React numpad grid should mount real interactive controls');
 await evaluate("(()=>{const input=document.querySelector('input.num');input.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'mouse'}));return true})()");
 assert.equal(await evaluate("!document.getElementById('pad').classList.contains('hide')"),true);
 await call('Page.navigate',{url:base+'?kggReactPad=1&kggReactGrid=1&plan='+encodeURIComponent(token)});
 await waitFor("document.readyState==='complete'&&document.querySelectorAll('#list .ex').length===2");
 await waitFor("caches.keys().then(keys=>keys.some(k=>k==='kgg-handyplan-v96-icon-v64'))");
 const cacheEntries=await evaluate("caches.open('kgg-handyplan-v96-icon-v64').then(c=>c.keys().then(xs=>xs.map(x=>new URL(x.url).pathname+new URL(x.url).search)))");
 console.log('REACT_CACHE '+JSON.stringify(cacheEntries));
 await call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
 await call('Page.reload');
 let offline;try{offline=JSON.parse(await waitFor("(()=>{const roots=[...document.querySelectorAll('[data-kgg-react-island]')].map(e=>e.getAttribute('data-kgg-react-island'));return document.querySelectorAll('#list .ex').length===2&&roots.includes('numpad-header')?JSON.stringify({ex:document.querySelectorAll('#list .ex').length,ready:document.readyState,roots,offline:navigator.onLine===false,controller:!!navigator.serviceWorker?.controller,reactFlag:localStorage.getItem('kggPatientReactPadV1'),resources:performance.getEntriesByType('resource').map(x=>x.name).filter(x=>x.includes('react')),errors:logs}):null})()"))}catch(error){const diagnostic=await evaluate("JSON.stringify({href:location.href,ready:document.readyState,online:navigator.onLine,body:document.body?.innerText?.slice(0,500),ex:document.querySelectorAll('#list .ex').length,roots:[...document.querySelectorAll('[data-kgg-react-island]')].map(x=>x.getAttribute('data-kgg-react-island')),controller:!!navigator.serviceWorker?.controller,reactFlag:localStorage.getItem('kggPatientReactPadV1')})");console.log('OFFLINE_DIAGNOSTIC '+diagnostic+' '+JSON.stringify(logs));throw error;}
 assert.equal(offline.ex,2);assert.equal(offline.offline,true);assert(offline.controller);assert.equal(offline.reactFlag,'1');assert(offline.roots.includes('numpad-header'),'persistent React header must remount offline');assert(!offline.roots.includes('numpad-grid'),'query-only React grid pilot must not be assumed persistent after import URL cleanup');
 console.log(JSON.stringify({status:'PASS',origin:'loopback only',syntheticImport:{exercises:state.ex,inputs:state.inputs},legacyNumpad:legacy,serviceWorker:sw,reactNumpad:react,reactCache:cacheEntries,offlineReload:offline},null,2));
 }catch(error){runError=error;throw error;}finally{try{await cleanupBrowserSession({call,ws});}catch(cleanupError){if(runError)console.error('CLEANUP_FAILED '+(cleanupError.stack||cleanupError));else throw cleanupError;}}
}
main().catch(e=>{console.error(e.stack||e);process.exit(1)});
