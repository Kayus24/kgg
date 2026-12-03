#!/usr/bin/env node
'use strict';

const fs=require('fs');
const path=require('path');
const vm=require('vm');

const ROOT=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(ROOT,'patient-numpad-visibility-fix.js'),'utf8');
const indexSource=fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
function assert(condition,message){if(!condition)throw new Error(message)}
assert(indexSource.includes("typeof api.isDirty==='function'"),'core closePad is missing the dirty-state commit gate');

function classList(initial=[]){
  const values=new Set(initial);
  return {add(...xs){xs.forEach(x=>values.add(x))},remove(...xs){xs.forEach(x=>values.delete(x))},contains(x){return values.has(x)},toggle(x,on){if(on===undefined)on=!values.has(x);on?values.add(x):values.delete(x);return on}};
}
function input(name){const el={name,value:'',placeholder:'kg',classList:classList(),matches(sel){return sel==='input.num'},closest(sel){return sel==='input.num'?el:null},getBoundingClientRect(){return {left:20,top:100,right:140,bottom:150,width:120,height:50}}};return el}

const timers=[];
const frames=new Map();let frameId=0,frameTime=0;
function flushFrames(){for(let n=0;frames.size&&n<120;n++){frameTime+=16;const batch=[...frames.entries()];frames.clear();for(const [,fn] of batch)fn(frameTime)}if(frames.size)throw Error('animation did not settle')}
const listeners={};
const padBox={getBoundingClientRect(){return {left:0,top:600,right:400,bottom:800,width:400,height:200}}};
const pad={classList:classList(['hide']),querySelector(sel){return sel==='.padBox'?padBox:null}};
const padVal={textContent:'0'};
const main={style:{},scrollTop:0,scrollHeight:1200,clientHeight:800,getBoundingClientRect(){return {left:0,top:0,right:400,bottom:800,width:400,height:800}}};
const body={classList:classList(),appendChild(){}};
const document={
  readyState:'complete',activeElement:null,body,head:{appendChild(){}},documentElement:{clientWidth:400},
  getElementById(id){if(id==='pad')return pad;if(id==='padVal')return padVal;return null},
  querySelector(sel){return sel==='main'?main:null},querySelectorAll(){return []},
  createElement(){return {id:'',style:{},classList:classList(),remove(){},querySelector(){return null}}},
  addEventListener(type,fn){(listeners[type]||(listeners[type]=[])).push(fn)}
};
function fire(type,target){for(const fn of listeners[type]||[])fn({target})}
function flush(maxDelay=Infinity){const ready=timers.filter(t=>t.delay<=maxDelay);for(const t of ready)timers.splice(timers.indexOf(t),1);ready.sort((a,b)=>a.delay-b.delay).forEach(t=>t.fn());flushFrames()}

const commits=[];
const closeCalls=[];
let baseActive=null;
const outside={matches(){return false},closest(){return null}};
const context={console,document,MutationObserver:function(){this.observe=()=>{};this.disconnect=()=>{}},getComputedStyle(){return {fontSize:'16px',borderRadius:'12px'}},performance:{now:()=>frameTime},requestAnimationFrame(fn){const id=++frameId;frames.set(id,fn);return id},cancelAnimationFrame(id){frames.delete(id)},addEventListener(){},setTimeout(fn,delay=0){timers.push({fn,delay});return timers.length},clearTimeout(){},window:{
  __KGG_TEST__:true,innerWidth:400,innerHeight:800,scrollBy(){},
  put(ei,s,side,key,value){commits.push({ei,s,side,key,value})},
  openPad(el,meta){baseActive={el,meta};document.activeElement=el;pad.classList.remove('hide');padVal.textContent=el.value||'0'},
  closePad(ok){closeCalls.push(ok);const api=context.window.__kggNumpadEditingApi;const dirty=!api||typeof api.isDirty!=='function'||api.isDirty();if(ok&&baseActive&&dirty){const value=padVal.textContent||'0';baseActive.el.value=value;const m=baseActive.meta;context.window.put(m.ei,m.s,m.side,m.key,value)}pad.classList.add('hide');baseActive=null},
  padPress(x){let cur=padVal.textContent;if(cur==='0')cur='';padVal.textContent=(cur+x)||'0'},
  padBack(){let cur=padVal.textContent.slice(0,-1);padVal.textContent=cur||'0'},
  padUseLast(){padVal.textContent='9'}
}};
context.window.window=context.window;context.window.document=document;context.globalThis=context;
vm.createContext(context);vm.runInContext(source,context,{filename:'patient-numpad-visibility-fix.js'});

const controller=context.window.__kggNumpadEditingApi;
assert(controller&&typeof controller.getSnapshot==='function','editing API is missing stable getSnapshot()');
assert(typeof controller.subscribe==='function','editing API is missing subscribe()');
const initialSnapshot=controller.getSnapshot();
assert(initialSnapshot&&initialSnapshot.padOpen===false&&initialSnapshot.input===null&&initialSnapshot.meta===null&&initialSnapshot.padValue===''&&initialSnapshot.dirty===false,'initial controller snapshot is not closed/clean');
assert(controller.getSnapshot()===initialSnapshot,'getSnapshot() is not referentially stable without a state change');
const controllerChanges=[];
const unsubscribeController=controller.subscribe(()=>controllerChanges.push(controller.getSnapshot()));
const probeA=input('probeA'),probeB=input('probeB');
context.window.openPad(probeA,{ei:9,s:1,side:'B',key:'a'});
const openSnapshot=controller.getSnapshot();
assert(controllerChanges.length===1&&openSnapshot.padOpen===true&&openSnapshot.input===probeA&&openSnapshot.meta.key==='a'&&openSnapshot.padValue==='0'&&!openSnapshot.dirty,'open did not publish the expected controller snapshot');
assert(controller.getSnapshot()===openSnapshot,'open snapshot is not referentially stable');
context.window.padPress('7');
const typedSnapshot=controller.getSnapshot();
assert(controllerChanges.length===2&&typedSnapshot.padValue==='7'&&typedSnapshot.dirty===true,'padPress did not publish dirty buffer state');
context.window.openPad(probeB,{ei:9,s:1,side:'B',key:'b'});
const switchedSnapshot=controller.getSnapshot();
assert(controllerChanges.length===3&&probeA.value==='7'&&switchedSnapshot.input===probeB&&switchedSnapshot.meta.key==='b'&&!switchedSnapshot.dirty,'field switch did not publish exactly one clean target snapshot');
context.window.padPress('8');
assert(controllerChanges.length===4&&controller.getSnapshot().padValue==='8'&&controller.getSnapshot().dirty===true,'second field edit did not publish');
assert(controller.commitEditingInPlace()===true,'controller commit failed');
const committedSnapshot=controller.getSnapshot();
assert(controllerChanges.length===5&&committedSnapshot.dirty===false&&probeB.value==='8','commit did not publish clean state');
context.window.closePad(false);
const closedSnapshot=controller.getSnapshot();
assert(controllerChanges.length===6&&closedSnapshot.padOpen===false&&closedSnapshot.input===null&&closedSnapshot.meta===null&&closedSnapshot.padValue===''&&!closedSnapshot.dirty,'close did not publish a closed snapshot');
unsubscribeController();
context.window.openPad(probeA,{ei:9,s:2,side:'B',key:'a'});
assert(controllerChanges.length===6,'unsubscribe did not stop controller notifications');
context.window.closePad(false);flush(120);commits.length=0;closeCalls.length=0;

body.classList.add('kggSetViewCompact');
const compactChanges=[];
const unsubscribeCompact=controller.subscribe(()=>compactChanges.push(controller.getSnapshot()));
const compactA=input('compactA'),compactB=input('compactB');
context.window.openPad(compactA,{ei:10,s:1,side:'B',key:'a'});
context.window.padPress('6');
context.window.openPad(compactB,{ei:10,s:1,side:'B',key:'b'});
assert(compactChanges.length===3,'compact switch published a transient or missing controller snapshot');
assert(compactA.value==='6','compact switch did not commit the dirty source field');
assert(compactChanges[2].input===compactB&&compactChanges[2].meta.key==='b'&&!compactChanges[2].dirty,'compact switch did not publish one clean target snapshot');
assert(closeCalls.length===0&&!pad.classList.contains('hide'),'compact controller switch blinked or closed the numpad');
context.window.closePad(false);flush(120);
unsubscribeCompact();
body.classList.remove('kggSetViewCompact');
commits.length=0;closeCalls.length=0;

const a=input('A'),b=input('B'),c=input('C'),d=input('D'),e=input('E'),f=input('F');
const ma={ei:0,s:1,side:'B',key:'a'},mb={ei:0,s:1,side:'B',key:'b'},mc={ei:0,s:2,side:'B',key:'a'};

const cleanA=input('cleanA'),cleanB=input('cleanB');
context.window.openPad(cleanA,ma);
context.window.openPad(cleanB,mb);
assert(commits.length===0&&cleanA.value==='', 'untouched empty field was committed as a phantom value during switch');
assert(closeCalls.length===0&&!pad.classList.contains('hide'),'clean field switch blinked or closed the numpad');
context.window.closePad(false);flush(120);commits.length=0;closeCalls.length=0;

const zeroA=input('zeroA'),zeroB=input('zeroB');
context.window.openPad(zeroA,ma);
context.window.padPress('0');
assert(context.window.__kggNumpadCommitTest.isDirty(),'explicit zero press did not mark the edit dirty');
context.window.openPad(zeroB,mb);
assert(commits.length===1&&commits[0].value==='0'&&zeroA.value==='0','explicitly entered zero was not committed');
context.window.closePad(false);flush(120);commits.length=0;closeCalls.length=0;

context.window.openPad(a,ma);padVal.textContent='12';context.window.__kggNumpadEditingApi.markDirty();
fire('pointerdown',b);
assert(commits.length===0,'pointerdown committed before the target field opened');
context.window.openPad(b,mb);
assert(commits.length===1&&commits[0].value==='12'&&a.value==='12','field A was not saved during the in-place switch');
assert(closeCalls.length===0,'field switch called closePad and caused a visible blink');
assert(!pad.classList.contains('hide'),'numpad closed during A to B switch');
assert(context.window.__kggNumpadCommitTest.getEditingInput()===b,'field B did not become the active editor');

padVal.textContent='20';context.window.__kggNumpadEditingApi.markDirty();
context.window.openPad(c,mc);
assert(commits.length===2&&commits[1].value==='20'&&b.value==='20','field B was not saved during the next in-place switch');
assert(closeCalls.length===0&&!pad.classList.contains('hide'),'numpad blinked during B to C switch');
flush(120);
assert(context.window.__kggNumpadCommitTest.getEditingInput()===c,'delayed cleanup cleared the open field C');

padVal.textContent='30';context.window.__kggNumpadEditingApi.markDirty();
fire('pointerdown',outside);
assert(closeCalls.length===1&&closeCalls[0]===true,'outside tap did not close with save');
assert(commits.length===3&&commits[2].value==='30','outside tap did not save field C');
flush(120);
assert(context.window.__kggNumpadCommitTest.getEditingInput()===null,'closed editor was not cleaned after outside save');

context.window.openPad(d,ma);padVal.textContent='44';context.window.__kggNumpadEditingApi.markDirty();
fire('pointerdown',d);
assert(commits.length===3,'same-field pointerdown caused an unnecessary save');
context.window.closePad(false);flush(120);
assert(commits.length===3,'cancel path saved field D');

context.window.openPad(e,ma);padVal.textContent='55';context.window.__kggNumpadEditingApi.markDirty();
context.window.openPad(f,mb);
assert(commits.length===4&&commits[3].value==='55','programmatic field switch did not save field E');
assert(closeCalls.length===2&&closeCalls[1]===false,'programmatic switch unexpectedly closed the numpad');
assert(!pad.classList.contains('hide'),'numpad was not left open after programmatic switch');

context.window.closePad(false);flush(120);
const scrollField=input('scrollField'),scrollOther=input('scrollOther');
main.scrollHeight=1800;
main.scrollTop=180;
scrollField.getBoundingClientRect=()=>{
  const top=720-(main.scrollTop-180);
  return {left:20,top,right:140,bottom:top+50,width:120,height:50};
};
context.window.openPad(scrollField,ma);
assert(main.scrollTop>180,'opening the numpad did not move the field above the pad');
const raisedPosition=main.scrollTop;
context.window.openPad(scrollOther,mb);
assert(main.scrollTop===raisedPosition,'field switching unexpectedly reset the scroll position');
context.window.closePad(false);
assert(main.scrollTop===raisedPosition,'close jumped immediately instead of animating');
const returnPositions=[];
for(let n=0;frames.size&&n<120;n++){
  frameTime+=16;const batch=[...frames.entries()];frames.clear();
  for(const [,fn] of batch)fn(frameTime);
  returnPositions.push(main.scrollTop);
}
assert(new Set(returnPositions).size>=8,'return lacked intermediate positions');
assert(returnPositions.every((y,i)=>i===0||y<=returnPositions[i-1]),'return reversed direction');
assert(main.scrollTop===180,'closing the numpad did not restore the pre-open scroll position');
assert(main.style.paddingBottom==='','return left temporary padding behind');

main.scrollTop=65;
context.window.openPad(scrollOther,ma);
main.scrollTop=240;
context.window.closePad(false);
context.window.openPad(scrollOther,ma);
flush(120);
assert(!pad.classList.contains('hide')&&main.scrollTop===240,'stale cleanup changed an already reopened numpad');
context.window.closePad(false);flush(120);
assert(main.scrollTop===240,'reopened numpad did not preserve its own initial scroll position');

console.log('Patient numpad stay-open switch smoke: OK');
