'use strict';
// Deliberately isolated, synthetic, in-process harness: never loaded in patient HTML.
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const detector=require('./patient-exercise-mismatch-preview');
const provenance=new WeakMap();
const finiteRaw=s=>typeof s==='string'&&/^(?:0|[1-9]\d*)(?:[.,]\d+)?$/.test(s.trim())&&Number.isFinite(Number(s.trim().replace(',','.')));
const validInput=(value,field)=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&(field!=='b'||(Number.isInteger(value)&&value>0));
function makeSession(){
  const raw=fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
  const begin=raw.indexOf('function ph(){'),end=raw.indexOf('function setStatus('),startPut=raw.indexOf('function k(e,s,x,y,day=d)'),endPut=raw.indexOf('function pain(e)');
  if(begin<0||end<=begin||startPut<0||endPut<=startPut)throw Error('Legacy contract changed');
  const records=Object.create(null),storage={getItem(key){return Object.prototype.hasOwnProperty.call(records,key)?records[key]:null},setItem(key,value){records[key]=String(value)}};
  const context=vm.createContext({p:{id:'SYNTH',title:'Synthetic only',version:1,ex:[{n:'A',sets:3,side:'B',u:'kg',m:'Wdh'},{n:'B',sets:3,side:'B',u:'kg',m:'Wdh'}]},v:{},done:[],d:2,localStorage:new Proxy(storage,{get(t,k){if(typeof k==='string'&&Object.prototype.hasOwnProperty.call(records,k))return records[k];return t[k]},set(t,k,v){t.setItem(k,v);return true}}),window:{addEventListener(){}},document:{addEventListener(){}},setStatus(){},resumeDay:()=>2,maxCompletedDay:()=>1});
  vm.runInContext(raw.slice(begin,end)+raw.slice(startPut,endPut),context);
  const session=Object.freeze({context,records,storage});
  provenance.set(session,{history:new Map(),active:new Map(),gate:detector.createGate()});
  return session;
}
function snapshot(session,day,exerciseIndex){
  const c=session.context,raw=JSON.parse(session.records[c.sk()]||'{}'),pairs=[];
  for(let n=1;n<=3;n++){
    const a=raw[day+'|'+exerciseIndex+'|'+n+'|B|a'],b=raw[day+'|'+exerciseIndex+'|'+n+'|B|b'];
    if(!finiteRaw(a)||!finiteRaw(b))return null;
    const pair=[Number(a.replace(',','.')),Number(b.replace(',','.'))];
    pairs.push(pair);
  }
  return detector.valid(pairs)?pairs:null;
}
function ledger(session){const state=provenance.get(session);if(!state)throw Error('Unknown synthetic session');return state}
function validIndex(session,index){return Number.isInteger(index)&&index>=0&&index<session.context.p.ex.length&&session.context.p.ex[index].side==='B'&&session.context.p.ex[index].u==='kg'&&session.context.p.ex[index].m==='Wdh'}
function identity(session,index){const c=session.context,ex=c.p.ex[index];return [c.p.id,c.p.version,ex.n,ex.sets,ex.side,ex.u,ex.m]}
function identityMatches(session,index,entry){return !!entry&&JSON.stringify(entry.identity)===JSON.stringify(identity(session,index))}
function record(session,day,exerciseIndex,set,field,value){
  const state=ledger(session),c=session.context;
  if(!validIndex(session,exerciseIndex)||!Number.isInteger(day)||day<1||c.d!==day||!Number.isInteger(set)||set<1||set>3||!['a','b'].includes(field)||!validInput(value,field))return false;
  const raw=String(value);
  try{c.put(exerciseIndex,set,'B',field,raw)}catch(e){(day===1?state.history:state.active).delete(day+'|'+exerciseIndex);return false}
  let written;try{written=JSON.parse(session.records[c.sk()]||'{}')}catch(e){(day===1?state.history:state.active).delete(day+'|'+exerciseIndex);return false}
  const key=c.k(exerciseIndex,set,'B',field),valid=written[key]===raw;
  if(!valid){const stateMap=day===1?state.history:state.active;stateMap.delete(day+'|'+exerciseIndex);return false;}
  const namespace=day+'|'+exerciseIndex,history=day===1,stateMap=history?state.history:state.active;
  let entry=stateMap.get(namespace);
  if(!entry){entry={fields:new Map(),identity:identity(session,exerciseIndex)};stateMap.set(namespace,entry)}
  if(!identityMatches(session,exerciseIndex,entry)){stateMap.delete(namespace);return false}
  entry.fields.set(set+'|'+field,raw);
  // Only an observed successful write in this process can enter the ledger.
  return true;
}
function confirmedReference(session,exerciseIndex,historySessionId,exerciseId){
  const state=ledger(session);
  if(!validIndex(session,exerciseIndex)||session.context.d!==1||historySessionId!=='SYNTH-SESSION-1'||exerciseId!==session.context.p.ex[exerciseIndex].n)return null;
  const entry=state.history.get('1|'+exerciseIndex),pairs=snapshot(session,1,exerciseIndex);
  if(!identityMatches(session,exerciseIndex,entry)||entry.fields.size!==6||!pairs||!pairs.every((pair,i)=>['a','b'].every((f,j)=>entry.fields.get((i+1)+'|'+f)===String(pair[j]))))return null;
  return Object.freeze({origin:'explicit-synthetic-confirmed',confirmed:true,exerciseId,planId:'SYNTH',revision:'r1',sessionId:historySessionId,side:'B',unitA:'kg',unitB:'Wdh',pairs:Object.freeze(pairs.map(p=>Object.freeze(p)))});
}
function bridge(session,refs,exerciseIndex,exerciseId){
  const state=ledger(session);
  // Caller-provided references are intentionally ignored. The only history is our ledger.
  if(!validIndex(session,exerciseIndex)||exerciseId!==session.context.p.ex[exerciseIndex].n)return Object.freeze({commit:()=>null});
  const bridgeIdentity=JSON.stringify(identity(session,exerciseIndex));
  function commit(set,field,value){
    const c=session.context;
    if(c.d!==2||JSON.stringify(identity(session,exerciseIndex))!==bridgeIdentity)return null;
    if(!record(session,2,exerciseIndex,set,field,value))return null;
    if(set!==3||field!=='b')return null;
    const entry=state.active.get('2|'+exerciseIndex),pairs=snapshot(session,2,exerciseIndex);
    if(!identityMatches(session,exerciseIndex,entry)||entry.fields.size!==6||!pairs||!pairs.every((pair,i)=>['a','b'].every((f,j)=>entry.fields.get((i+1)+'|'+f)===String(pair[j]))))return null;
    const refs=c.p.ex.map((ex,i)=>confirmedReferenceAtDayOne(session,i,ex.n));
    if(refs.some(ref=>ref===null))return null;
    return state.gate.evaluate({context:{planId:'SYNTH',revision:'r1',sessionId:'SYNTH-SESSION-2',historySessionId:'SYNTH-SESSION-1',side:'B',unitA:'kg',unitB:'Wdh'},exerciseId,exerciseCount:c.p.ex.length,pairs,committed:true,commitSet:set,commitField:field,references:refs});
  }
  return Object.freeze({commit});
}
function confirmedReferenceAtDayOne(session,index,id){
  const prev=session.context.d;session.context.d=1;
  try{return confirmedReference(session,index,'SYNTH-SESSION-1',id)}finally{session.context.d=prev}
}
module.exports={makeSession,confirmedReference,bridge,record};

