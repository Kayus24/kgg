'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync('index.html','utf8'),scan=fs.readFileSync('patient-start-scan.js','utf8');
for(const existing of [false,true])for(const fail of ['values','done','meta','plan','multi']){
  const data=new Map(existing?['values','done','meta','plan','multi'].map(k=>[k,k==='multi'?'{"plans":[],"active":0}':'old']):[]);
  const before=new Map(data);
  let quota=true,warnings=0;
  const localStorage={getItem:k=>data.get(k)??null,removeItem:k=>data.delete(k),setItem(k,v){if(quota&&k===fail)throw Error('quota');data.set(k,v)}};
  const c={localStorage,p:{},v:{a:42},done:[1],sk:()=>'values',dk:()=>'done',mk:()=>'meta',resumeDay:()=>1,maxCompletedDay:()=>1,setStatus:()=>warnings++,MULTI_KEY:'multi',PLAN_KEY:'plan'};
  vm.runInNewContext(html.slice(html.indexOf('function save(){'),html.indexOf("document.addEventListener('visibilitychange'",html.indexOf('function save(){')))+scan.match(/  function storeCurrentPlan\(raw\)\{[^]*?\n  \}/)[0],c);
  assert.throws(()=>c.storeCurrentPlan({i:'demo'}),/quota/);
  assert.deepEqual(data,before);
  if(['plan','multi'].includes(fail))assert.equal(warnings,0);
  else {assert.equal(c.safeSave(),false);assert.equal(warnings,1)}
  assert.deepEqual(data,before);
  quota=false;assert.equal(c.safeSave(),true);c.storeCurrentPlan({i:'demo'});
  assert.equal(JSON.parse(data.get('values')).a,42);assert.equal(JSON.parse(data.get('multi')).plans[0].i,'demo');
}
console.log('10/10 storage failure, rollback and retry PASS');
