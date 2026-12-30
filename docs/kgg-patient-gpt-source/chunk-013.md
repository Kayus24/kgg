# KGG Patient Source Chunk 013

- Source file: `patient-exercise-mismatch-preview.js`
- Characters: 1-3295
- Full source SHA-256: `a9b014b80912103300fce074f1b8f8bfe27d53c6907d3aaeb33ed36e5dfdc45f`

```
/* Local synthetic-only mismatch warning. No storage ownership, mutations or live deployment. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.KGGExerciseMismatchPreview=api;
})(typeof window==='object'?window:null,function(){
  'use strict';
  function valid(p){return Array.isArray(p)&&p.length===3&&p.every(q=>Array.isArray(q)&&q.length===2&&typeof q[0]==='number'&&Number.isFinite(q[0])&&q[0]>=0&&typeof q[1]==='number'&&Number.isInteger(q[1])&&q[1]>0)}
  function same(a,b){return a.every((q,i)=>q[0]===b[i][0]&&q[1]===b[i][1])}
  function context(c){return c&&typeof c.planId==='string'&&c.planId.trim()&&typeof c.revision==='string'&&c.revision.trim()&&typeof c.side==='string'&&c.side==='B'&&c.unitA==='kg'&&c.unitB==='Wdh'&&typeof c.sessionId==='string'&&c.sessionId.trim()}
  function trustworthy(entry,c){return entry&&entry.origin==='explicit-synthetic-confirmed'&&entry.confirmed===true&&entry.exerciseId&&typeof entry.exerciseId==='string'&&entry.exerciseId.trim()&&entry.planId===c.planId&&entry.revision===c.revision&&entry.side===c.side&&entry.unitA===c.unitA&&entry.unitB===c.unitB&&entry.sessionId===c.historySessionId&&valid(entry.pairs)}
  function detect(input){
    const c=input&&input.context,entries=input&&input.references;
    if(!input||input.committed!==true||input.commitField!=='b'||input.commitSet!==3||!context(c)||typeof c.historySessionId!=='string'||!c.historySessionId.trim()||c.historySessionId===c.sessionId||!Array.isArray(entries)||entries.length<2||!valid(input.pairs)||typeof input.exerciseId!=='string'||!input.exerciseId.trim())return null;
    const ids=new Set();
    for(const entry of entries){if(!trustworthy(entry,c)||ids.has(entry.exerciseId))return null;ids.add(entry.exerciseId)}
    if(!Number.isInteger(input.exerciseCount)||input.exerciseCount<2||ids.size!==input.exerciseCount||!ids.has(input.exerciseId))return null;
    return matchVerified(input.pairs,input.exerciseId,entries);
  }
  // Pure matching only: caller must establish provenance before invoking.
  function matchVerified(pairs,exerciseId,entries){
    if(!valid(pairs)||!Array.isArray(entries)||entries.length<2)return null;
    const ids=new Set();for(const e of entries){if(!e||!valid(e.pairs)||typeof e.exerciseId!=='string'||!e.exerciseId||ids.has(e.exerciseId))return null;ids.add(e.exerciseId)}
    const input={pairs,exerciseId};
    const own=entries.find(x=>x.exerciseId===input.exerciseId);
    if(!own||same(input.pairs,own.pairs))return null;
    const matches=entries.filter(x=>x.exerciseId!==input.exerciseId&&same(input.pairs,x.pairs));
    if(matches.length!==1)return null;
    const target=matches[0];
    return {from:input.exerciseId,to:target.exerciseId,message:'Möglicherweise wurden die Werte bei einer anderen Übung eingegeben. Bitte prüfen; es wurde nichts verschoben.'};
  }
  function createGate(){const warned=new Set();return {
    evaluate(payload){const result=detect(payload);if(!result)return null;const c=payload.context,key=JSON.stringify([c.planId,c.revision,c.sessionId,payload.exerciseId,result.to]);if(warned.has(key))return null;warned.add(key);return result},
    clear(){warned.clear()}
  }}
  return {detect,createGate,valid,matchVerified};
});
```
