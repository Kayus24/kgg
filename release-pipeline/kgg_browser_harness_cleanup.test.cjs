'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {cleanupBrowserSession}=require('./kgg_browser_harness_cleanup.cjs');
function fakeWs(state=1){return {OPEN:1,CLOSED:3,readyState:state,closed:false,close(){this.closed=true;this.readyState=3;}};}
test('restores online emulation before closing an open CDP socket',async()=>{
 const ws=fakeWs(),calls=[];
 await cleanupBrowserSession({ws,call:async(...args)=>calls.push(args)});
 assert.equal(calls.length,1);
 assert.equal(calls[0][0],'Network.emulateNetworkConditions');
 assert.equal(calls[0][1].offline,false);
 assert.equal(ws.closed,true);
});
test('closes the socket even when online restore rejects',async()=>{
 const ws=fakeWs();
 await assert.rejects(cleanupBrowserSession({ws,call:async()=>{throw Error('CDP disconnected');}}),/CDP disconnected/);
 assert.equal(ws.closed,true);
});
test('closes without sending restore when CDP socket is already closed',async()=>{
 const ws=fakeWs(3);let called=false;
 await cleanupBrowserSession({ws,call:async()=>{called=true;}});
 assert.equal(called,false);
 assert.equal(ws.closed,false);
});
test('bounds a stuck online restore and still closes the socket',async()=>{
 const ws=fakeWs();
 await assert.rejects(cleanupBrowserSession({ws,call:()=>new Promise(()=>{}),timeoutMs:10}),/Timed out restoring online/);
 assert.equal(ws.closed,true);
});
console.log('PASS cleanup regression: success, rejected restore, closed socket, bounded timeout');

test('browser harness invokes cleanup from a finally path and preserves the primary failure',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const src=fs.readFileSync(path.join(__dirname,'T50-headless-browser-smoke.cjs'),'utf8');
 assert.match(src,/let runError;try\{/);
 assert.match(src,/finally\{try\{await cleanupBrowserSession\(\{call,ws\}\)/);
 assert.match(src,/if\(runError\)console\.error\('CLEANUP_FAILED/);
});
