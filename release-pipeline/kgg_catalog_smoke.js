'use strict';
// A synthetic document provider. No OAuth, Android permissions or network.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHash}=require('node:crypto');
const hash=b=>createHash('sha256').update(b).digest('hex');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kgg-i001-'));
const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const digest=hash(image);
const writers=['t0','t1','t2','t3','t4'];
const acl=new Set(writers);
const objects=new Map(), latest=new Map(), files=new Set();
let uploaded=0;
function put(key,bytes){
  const file=path.join(dir,hash(key));
  if(files.has(file)){assert.deepEqual(fs.readFileSync(file),bytes);return;}
  assert(bytes.length<=8000000);
  fs.writeFileSync(file,bytes,{flag:'wx'});files.add(file);uploaded+=bytes.length;
}
function read(actor,scope,key){
  if(!acl.has(actor)||(scope!=='shared'&&actor!==scope))throw Error('403');
  return fs.readFileSync(path.join(dir,hash(scope+'/'+key)));
}
// Single serialized catalog writer in the fixture only. Per-device immutable
// requests carry their parent revision. SAF itself does not provide this lock.
function publish(actor,device,exerciseId,parent,displayName,deleted=false,scope='shared'){
  if(!acl.has(actor)||!writers.includes(actor)||!['shared',actor].includes(scope))throw Error('403');
  const key=scope+'/'+exerciseId,old=latest.get(key);
  if(old?.deleted||old&&old.authorId!==actor||JSON.stringify(old?.syncRevision||null)!==JSON.stringify(parent))throw Error('conflict');
  const syncRevision={counter:(parent?.counter||0)+1,deviceId:device};
  const item={exerciseId,authorId:actor,authorName:actor,displayName,aliases:['Test'],syncRevision,
    scope,mediaHash:digest,mediaSize:image.length,deleted,sets:3,unit:'Wdh'};
  const data=Buffer.from(JSON.stringify(item)),object=hash(data);
  put(scope+'/'+digest,image);
  put(scope+'/'+object,data);
  put(scope+'/'+device+'/'+exerciseId+'/'+syncRevision.counter,Buffer.from(JSON.stringify({parent,object,exerciseId,syncRevision,deleted})));
  objects.set(key,object);latest.set(key,item);return item;
}
function fixture(){
  for(let i=0;i<100;i++)publish(writers[i%5],'a','common'+i,null,'Gemeinsam '+i);
  for(const id of writers){
    for(let i=0;i<100;i++)publish(id,'a',id+'-'+i,null,'Variante '+i,false,i<20?id:'shared');
    put(id+'/relations',Buffer.from(JSON.stringify(Array.from({length:200},(_,i)=>i<100?'common'+i:id+'-'+(i-100)))));
  }
  for(const scope of ['shared',...writers]){
    put(scope+'/index',Buffer.from(JSON.stringify([...objects].filter(([key])=>key.startsWith(scope+'/')))));
  }
  assert.equal(latest.size,600);
  assert.throws(()=>read('t1','t0','index'),/403/);
  assert.throws(()=>read('t1','t0',digest),/403/);
  const bytes=[...files].reduce((n,f)=>n+fs.statSync(f).size,0);
  assert.equal(bytes,uploaded);
  console.log({assignments:1000,objects:600,shared:500,images:6,bytes,uploaded,files:files.size});
  const parent=latest.get('shared/common0').syncRevision;
  const item=publish('t0','b','common0',parent,'Ã„nderung');
  assert.throws(()=>publish('t0','a','common0',parent,'Parallel'),/conflict/);
  publish('t0','a','common5',latest.get('shared/common5').syncRevision,'Andere');
  publish('t0','a','common0',item.syncRevision,'GelÃ¶scht',true);
  assert.throws(()=>publish('t0','b','common0',item.syncRevision,'Alt'),/conflict/);
  acl.delete('t1');assert.throws(()=>read('t1','shared',digest),/403/);acl.add('t1');
  const key=objects.get('shared/common5');
  const good=read('t2','shared',key);
  assert.equal(hash(good),key);assert.notEqual(hash(good.subarray(0,20)),key);
  assert.throws(()=>JSON.parse(good.subarray(0,20)));
  console.log('AP1 simulated provider PASS');
}
fixture();
process.on('exit',()=>{for(const f of files)fs.unlinkSync(f);fs.rmdirSync(dir);});

// Exercise the assembled app and real IndexedDB in a clean browser profile.
// Only provider operations and the successful plan-owner receipt are fixtures.
async function browserTest(){
  const {chromium}=require('playwright');
  const browser=await chromium.launch();
  try{
    const context=await browser.newContext({serviceWorkers:'block'});
    const url='https://catalog.invalid/';
    const app=process.argv[2]?path.resolve(process.argv[2]):path.resolve(__dirname,'../kgg-update/index.html');
    await context.route('**/*',r=>r.request().url()===url?r.fulfill({path:app,contentType:'text/html'}):r.abort());
    const rows=[...latest.values()].filter(r=>r.scope==='shared'&&!r.deleted);
    const init=({rows,image,writers})=>{
      const ok=(v,m)=>{if(!v)throw Error(m);};
      const rejects=async(p,m)=>{try{await p;}catch(e){if(e.message===m)return;throw e;}throw Error('expected '+m);};
      let me='tester',network=true,mode='',calls=0;
      const provider={syntheticOnly:true,identity:()=>me,name:()=>me,ownIds:()=>[],
        online:()=>network,list:()=>writers.map(id=>({id,name:id,visible:true})),
        search:(_q,ids)=>rows.filter(r=>ids.includes(r.authorId)).map(item=>({item,visible:true,fetch:true,adopt:true})),
        get:ref=>({visible:mode!=='revoked',fetch:mode!=='noFetch',adopt:mode!=='readOnly',item:rows.find(r=>r.exerciseId===ref.exerciseId)}),
        media:()=>mode==='missing'?null:new Uint8Array(mode==='corrupt'?image.map(x=>x^1):image),
        link:ref=>{
          ok(Object.keys(ref).sort().join()==='exerciseId,syncRevision','private field in outbox');
          calls++;
          const key='receipt-'+ref.exerciseId;
          localStorage.setItem(key,JSON.stringify(ref));
          if(mode==='lostAck')throw Error('503');
          return true;
        }
      };
      const api=window.KGGNativeExerciseSync.openCatalog(provider);
      const save=(planId,refs)=>{
        const key='kgg_html_app_v2_state',s=JSON.parse(localStorage.getItem(key)||'{}');
        s.recent=[{id:planId,name:'SYNTHETIC',exercises:refs.map(r=>({sourceId:r.exerciseId,catalogRevision:r.revision}))}];
        localStorage.setItem(key,JSON.stringify(s));
      };
      window.lab={api,ok,rejects,save,provider,rows,mode:v=>mode=v,online:v=>network=v,identity:v=>me=v,calls:()=>calls};
    };
    const load=async()=>{
      const page=await context.newPage();await page.goto(url);
      await page.evaluate(init,{rows,image:[...image],writers});return page;
    };
    let p=await load();
    const metrics=await p.evaluate(async()=>{
      const {api:a,ok,rejects,save,provider,rows,mode}=lab;
      let refused=false;
      try{KGGNativeExerciseSync.openCatalog({});}catch(e){refused=e.message==='catalog_provider_unverified';}
      ok(refused,'unverified provider');
      ok((await a.listEligibleColleagues()).every(c=>c.selected),'default');
      const times=[];
      for(let i=0;i<15;i++){
        const start=performance.now(),hits=await a.searchExercises('Variante');
        times.push(performance.now()-start);ok(hits.length===400,'eligible records');
      }
      const variants=await a.searchExercises('Variante 45');
      ok(variants.length===5&&new Set(variants.map(x=>x.exerciseId)).size===5,'same label');
      const [x,y]=variants;
      mode('noFetch');await rejects(a.getExercise(x),'forbidden');
      mode('readOnly');ok((await a.getExercise(x)).displayName===x.displayName,'read without adoption');
      mode('');save('stale',[x]);await rejects(a.preparePlanSave('stale',[x]),'stale_receipt');
      await a.preparePlanSave('abort',[x]);ok((await a.adoptOnPlanSaved('abort')).status==='not_saved','no receipt');
      await a.cancelPlanSave('abort');ok(!(await a.getOwned(x.exerciseId)),'aborted');
      await a.preparePlanSave('save',[x,x]);save('save',[x]);
      for(const [m,e] of [['missing','missing_media'],['corrupt','invalid_media'],['readOnly','forbidden'],['noFetch','forbidden'],['revoked','forbidden']]){
        mode(m);await rejects(a.adoptOnPlanSaved('save'),e);
        ok(!(await a.getOwned(x.exerciseId)),'partial write');
      }
      mode('');
      const item=rows.find(r=>r.exerciseId===x.exerciseId);
      item.patient='synthetic';await rejects(a.adoptOnPlanSaved('save'),'invalid_document');delete item.patient;
      item.syncRevision.counter++;await rejects(a.adoptOnPlanSaved('save'),'conflict');item.syncRevision.counter--;
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(v){if(v.id.endsWith('/personal'))throw Error('quota');return put.call(this,v);};
      try{await rejects(a.adoptOnPlanSaved('save'),'quota');}finally{IDBObjectStore.prototype.put=put;}
      ok(!(await a.getOwned(x.exerciseId)),'rollback');
      await a.setColleagueIncluded(y.authorId,false);
      localStorage.setItem('testRefs',JSON.stringify([x,y]));
      times.sort((a,b)=>a-b);
      return {p50:times[7],max:times[14],rows:rows.length};
    });
    console.log('Search ms',metrics);
    await p.close();p=await load();
    await p.evaluate(async()=>{
      const {api:a,ok,mode,calls,rows,provider}=lab;
      const [x,y]=JSON.parse(localStorage.testRefs);
      ok(!(await a.listEligibleColleagues()).find(c=>c.id===y.authorId).selected,'persistent selection');
      const list=provider.list;provider.list=()=>list().concat({id:'new',name:'New',visible:true});
      ok((await a.listEligibleColleagues()).find(c=>c.id==='new').selected,'new colleague');
      mode('lostAck');await a.flush();
      ok((await a.getSyncStatus()).pending===1&&calls()===1,'recovered with pending upload');
      await a.flush();ok(calls()===1,'backoff');
      await a.preparePlanSave('save',[x]);ok((await a.adoptOnPlanSaved('save')).status==='unchanged','idempotent');
      await a.setColleagueIncluded(x.authorId,false);
      const hits=await a.searchExercises('Variante 45');
      ok(hits.length===4&&hits[0].owned&&hits[0].authorId===x.authorId,'pinned author');
      const old=rows.find(r=>r.exerciseId===x.exerciseId);old.displayName='Remote change';old.syncRevision.counter++;
      ok((await a.getOwned(x.exerciseId)).displayName===x.displayName,'pin retained');
    });
    await p.close();p=await load();
    await p.evaluate(async()=>{
      const {api:a,ok,online,identity,rejects}=lab;
      const [x,y]=JSON.parse(localStorage.testRefs);
      online(false);const hits=await a.searchExercises('');
      ok(hits.length===1&&hits[0].offlineAvailable,'offline isolation');
      ok((await a.readMedia(x.exerciseId))[0]===137,'offline image');
      ok((await a.getExercise(x)).authorId===x.authorId,'offline details');
      await rejects(a.readMedia(y.exerciseId),'forbidden');
      identity('other');await rejects(a.searchExercises(''),'identity_changed');identity('tester');
      online(true);
      await new Promise(resolve=>setTimeout(resolve,2100));await a.flush();
      const status=await a.getSyncStatus();
      ok(status.pending===0&&status.recovery===0&&status.lastSuccess,'reconnected');
      ok(Object.keys(localStorage).filter(k=>k.startsWith('receipt-')).length===1,'no duplicate');
    });
    await p.evaluate(async()=>{
      const {api:a,ok}=lab;
      const hit=(await a.searchExercises('Variante 46')).find(r=>!r.owned);
      await a.addToPlan(hit);
      const planId=await a.prepareCurrentPlan();
      ok((await a.getSyncStatus()).recovery===1,'prepare real plan');
      ok((await a.adoptOnPlanSaved(planId)).status==='not_saved','no early adoption');
      localStorage.testPlan=JSON.stringify({planId,hit});
    });
    await p.close();p=await load();
    await p.evaluate(async()=>{
      const {api:a,ok}=lab;
      const {planId,hit}=JSON.parse(localStorage.testPlan);
      const restored=KGGDataStore.getCurrentPlan().exercises.find(e=>e.sourceId===hit.exerciseId);
      ok(restored?.catalogRevision?.counter===hit.revision.counter,'draft pin after restart');
      await document.getElementById('finishPatientBtn').onclick();
      ok(!JSON.parse(localStorage.kgg_html_app_v2_custom_exercise_bank||'[]').some(e=>e.name===hit.displayName),'duplicate bank row');
      ok((await a.adoptOnPlanSaved(planId)).status==='adopted','real archive receipt');
    });
    await p.close();p=await load();
    await p.evaluate(async()=>{
      lab.online(false);
      const {hit,planId}=JSON.parse(localStorage.testPlan);
      const entry=JSON.parse(localStorage.kgg_html_app_v2_state).recent[0];
      lab.ok(entry.id===planId&&entry.exercises.some(e=>e.sourceId===hit.exerciseId),'real archive after reload');
      lab.ok((await lab.api.readMedia(hit.exerciseId))[0]===137,'real plan offline');
      // Simulated process loss after the archive transaction committed but
      // before its acknowledgement: reopen and repeat the same completion.
      const retry=await lab.api.adoptOnPlanSaved(planId);
      lab.ok(retry.status==='unchanged','repeat completion after restart');
      const status=await lab.api.getSyncStatus();
      lab.ok(status.recovery===0&&status.pending===1,'single committed archive receipt');
      const owned=await lab.api.getOwned(hit.exerciseId);
      lab.ok(owned?.exerciseId===hit.exerciseId,'owned archive survives repeat');
      const recent=JSON.parse(localStorage.kgg_html_app_v2_state).recent;
      lab.ok(recent.filter(x=>x.id===planId).length===1,'no duplicate recent plan');
      lab.ok(entry.exercises.filter(x=>x.sourceId===hit.exerciseId).length===1,'no duplicate archived exercise');
    });
    console.log('Catalog browser PASS incl. real archive');
  }finally{await browser.close();}
}
browserTest().catch(e=>{console.error(e);process.exitCode=1;});
