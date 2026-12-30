'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {simulate,session}=require('../patient-exercise-mismatch-synthetic-ui.cjs');
const rows=[[20,10],[25,9],[30,8]];
let n=0;function test(label,fn){fn();n++;console.log('PASS '+label)}
test('synthetic HTML has accessible, non-mutating warning after third confirmed pair',()=>{
  const x=simulate();assert.equal(x.warning.to,'B');assert.equal(x.evidence.filter(p=>p.warn).length,1);
  assert.deepEqual(x.evidence.find(p=>p.warn),{set:3,field:'b',warn:true});
  assert.match(x.html,/role="status"/);assert.match(x.html,/Möglicherweise wurden die Werte/);
  assert.match(x.html,/synthetische Testdaten/);assert.match(x.html,/nichts verschoben/);
});
test('missing confirmed history keeps warning UI hidden',()=>{let x=simulate({confirmedHistory:false});assert.equal(x.warning,null);assert.match(x.html,/Noch kein Warnhinweis/);});
test('synthetic quota on last set never warns',()=>{let x=simulate({failAt:3});assert.equal(x.warning,null);assert.match(x.html,/Noch kein Warnhinweis/);});
test('revision change prior to last set never warns',()=>{let x=simulate({versionChange:true});assert.equal(x.warning,null);assert.match(x.html,/Noch kein Warnhinweis/);});
test('duplicate sixth field cannot display a second warning',()=>{const {b}=session();for(let i=1;i<=3;i++){b.commit(i,'a',rows[i-1][0]);const w=b.commit(i,'b',rows[i-1][1]);if(i===3)assert.equal(w.to,'B');}assert.equal(b.commit(3,'b',8),null)});
test('view renderer escapes untrusted warning message',()=>{const {view}=require('../patient-exercise-mismatch-synthetic-ui.cjs');assert.doesNotMatch(view({warning:{message:'<script>alert(1)</script>'}}),/<script>/)});
test('actual patient index loads only the pure detector, never the static synthetic UI',()=>{const html=fs.readFileSync(path.resolve(__dirname,'..','index.html'),'utf8');assert.equal(html.includes('patient-exercise-mismatch-synthetic-ui'),false);assert.equal((html.match(/src=[\"']\.\/patient-exercise-mismatch-preview\.js[\"']/g)||[]).length,1);assert.match(html,/addEventListener\('kggmismatchwarning'/);assert.match(html,/notice\.textContent=window\.KGGPatientI18n/)});
console.log('RESULT '+n+'/'+n+' synthetic HTML preview tests PASS; browser visual / patient UI NOT_RUN');

