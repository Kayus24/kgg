'use strict';
const assert=require('node:assert/strict');
const {makeSession,confirmedReference,bridge,record}=require('../patient-exercise-mismatch-synthetic-bridge.cjs');
const pairs=[[20,10],[25,9],[30,8]],own=[[10,10],[15,9],[20,8]];
let n=0;function test(label,fn){fn();n++;console.log('PASS '+label)}
function history(s){
  s.context.d=1;
  for(let ei=0;ei<2;ei++)for(let set=1;set<=3;set++){
    const vals=(ei===0?own:pairs)[set-1];
    assert.equal(record(s,1,ei,set,'a',vals[0]),true);
    assert.equal(record(s,1,ei,set,'b',vals[1]),true);
  }
  assert.equal(confirmedReference(s,1,'SYNTH-SESSION-1','B').pairs[0][0],20);
  s.context.d=2;
}
function setup(withHistory=true){const s=makeSession();if(withHistory)history(s);return s}
function commitThree(b,values=pairs){let result=null;for(let i=1;i<=3;i++){assert.equal(b.commit(i,'a',values[i-1][0]),null);result=b.commit(i,'b',values[i-1][1]);if(i<3)assert.equal(result,null)}return result}
test('real legacy put 1/2 no alert and third b triggers readback warning',()=>{const s=setup();assert.equal(commitThree(bridge(s,[],0,'A')).to,'B')});
test('readback fail-closed when storage throws after memory mutation',()=>{const s=setup(),b=bridge(s,[],0,'A');for(let i=1;i<=2;i++){b.commit(i,'a',pairs[i-1][0]);b.commit(i,'b',pairs[i-1][1]);}b.commit(3,'a',pairs[2][0]);s.storage.setItem=()=>{throw Error('quota')};assert.equal(b.commit(3,'b',pairs[2][1]),null);assert.equal(s.context.v[s.context.k(0,3,'B','b')],'8')});
test('readback mismatch suppresses warning',()=>{const s=setup(),b=bridge(s,[],0,'A');for(let i=1;i<=2;i++){b.commit(i,'a',pairs[i-1][0]);b.commit(i,'b',pairs[i-1][1]);}b.commit(3,'a',pairs[2][0]);s.storage.setItem=()=>{};assert.equal(b.commit(3,'b',pairs[2][1]),null)});
test('caller forged references are ignored',()=>{const s=setup(false),b=bridge(s,[{origin:'explicit-synthetic-confirmed',confirmed:true,exerciseId:'B',pairs}],0,'A');assert.equal(commitThree(b),null)});
test('dedupe after third committed pair',()=>{const s=setup(),b=bridge(s,[],0,'A');assert.equal(commitThree(b).to,'B');assert.equal(b.commit(3,'b',pairs[2][1]),null)});
test('missing history cannot be manufactured from persisted legacy values',()=>{const s=setup(false);s.context.d=1;for(let ei=0;ei<2;ei++)for(let i=1;i<=3;i++){const pp=(ei===0?own:pairs)[i-1];s.context.put(ei,i,'B','a',String(pp[0]));s.context.put(ei,i,'B','b',String(pp[1]))}assert.equal(confirmedReference(s,1,'SYNTH-SESSION-1','B'),null);s.context.d=2;assert.equal(commitThree(bridge(s,[],0,'A')),null)});
test('unknown side/field/set and index never commit',()=>{const s=setup(),b=bridge(s,[],0,'A');const before=JSON.stringify(s.context.v);for(const args of [[4,'b',8],[3,'P',8],['1','a',20],[0,'a',20],[1,'a','20']])assert.equal(b.commit(...args),null);assert.equal(JSON.stringify(s.context.v),before);assert.equal(bridge(s,[],20,'A').commit(1,'a',20),null)});
test('old sets cannot satisfy current six-field provenance requirement',()=>{const s=setup(),b=bridge(s,[],0,'A');s.context.put(0,1,'B','a','20');s.context.put(0,1,'B','b','10');s.context.put(0,2,'B','a','25');s.context.put(0,2,'B','b','9');b.commit(3,'a',30);assert.equal(b.commit(3,'b',8),null)});
test('blank stored values are not accepted as confirmed reference',()=>{const s=setup();s.context.d=1;s.context.put(1,1,'B','a','');assert.equal(confirmedReference(s,1,'SYNTH-SESSION-1','B'),null)});
test('malformed blank written field never counted',()=>{const s=setup(),b=bridge(s,[],0,'A');assert.equal(b.commit(1,'a',''),null);for(let i=1;i<=3;i++){if(i!==1)b.commit(i,'a',pairs[i-1][0]);assert.equal(b.commit(i,'b',pairs[i-1][1]),null)}assert.equal(b.commit(3,'b',pairs[2][1]),null)});
test('failed final commit invalidates previous session evidence',()=>{const s=setup(),b=bridge(s,[],0,'A');for(let i=1;i<=2;i++){b.commit(i,'a',pairs[i-1][0]);b.commit(i,'b',pairs[i-1][1])}b.commit(3,'a',30);s.storage.setItem=()=>{throw Error('quota')};assert.equal(b.commit(3,'b',8),null);s.storage.setItem=function(k,v){s.records[k]=String(v)};assert.equal(b.commit(3,'b',8),null)});
test('only synthetic observed confirmed historical commits pass',()=>{const s=setup();s.context.d=1;const good=confirmedReference(s,0,'SYNTH-SESSION-1','A');assert.equal(good.origin,'explicit-synthetic-confirmed');assert.equal(Object.isFrozen(good.pairs[0]),true)});
test('R1: plan revision after historical commits invalidates confirmed reference',()=>{const s=setup();s.context.d=1;s.context.p.version=2;assert.equal(confirmedReference(s,1,'SYNTH-SESSION-1','B'),null)});
test('R1: plan revision after history suppresses warning even with fresh active commits',()=>{const s=setup();s.context.p.version=2;assert.equal(commitThree(bridge(s,[],0,'A')),null)});
test('R1: plan revision midway active commits resets evidence',()=>{const s=setup(),b=bridge(s,[],0,'A');for(let i=1;i<=2;i++){b.commit(i,'a',pairs[i-1][0]);b.commit(i,'b',pairs[i-1][1])}s.context.p.version=2;b.commit(3,'a',30);assert.equal(b.commit(3,'b',8),null)});
test('R1: changed version cannot enter bridge; restoring before a fully new batch allows normal commits',()=>{const s=setup(),b=bridge(s,[],0,'A');s.context.p.version=2;assert.equal(b.commit(1,'a',20),null);s.context.p.version=1;assert.equal(commitThree(b).to,'B')});
console.log('RESULT '+n+'/'+n+' internal synthetic provenance + original Legacy put/readback fixtures PASS');

