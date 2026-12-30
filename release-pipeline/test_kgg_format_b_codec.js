#!/usr/bin/env node
"use strict";

const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const B=require("./kgg_format_b_codec");

const BASE_URL="https://kayus24.github.io/kgg/kgg-update/index.html";

// 1. Persistent collision-free numeric ID registry & tombstone tests
{
  const reg=B.createNumericIdRegistry();
  const id1=reg.assign("ex_alpha");
  const id2=reg.assign("ex_beta");
  assert.equal(id1,1);
  assert.equal(id2,2);
  assert.equal(reg.assign("ex_alpha"),1);
  assert.throws(()=>reg.assign("ex_alpha",99),/numeric_id_conflict/);
  assert.throws(()=>reg.assign("ex_gamma",1),/numeric_id_collision/);

  // Tombstone must never allow numeric ID reuse
  const tombNum=reg.tombstone("ex_alpha");
  assert.equal(tombNum,1);
  assert.throws(()=>reg.assign("ex_alpha"),/exercise_id_tombstoned/);
  assert.throws(()=>reg.assign("ex_delta",1),/numeric_id_collision/);
  const id3=reg.assign("ex_delta");
  assert.equal(id3,3);

  // Migration preserves existing numericIds regardless of array order
  const snap=reg.exportState();
  const reg2=B.createNumericIdRegistry(snap);
  const migrated=reg2.migrate([
    {exerciseId:"ex_zeta",displayName:"Zeta"},
    {exerciseId:"ex_beta",numericId:2,displayName:"Beta"},
    {exerciseId:"ex_alpha",numericId:1,deleted:true,displayName:"Alpha"}
  ]);
  assert.equal(migrated.entries.ex_beta,2);
  assert.equal(migrated.entries.ex_zeta,4);
  assert.equal(migrated.tombstones.ex_alpha,1);
}

// Build a synthetic 40-entry catalog with persistent numeric IDs and syncRevisions
const reg=B.createNumericIdRegistry();
const catalog=Array.from({length:40},(_,i)=>{
  const exerciseId="ex_"+String(i+1).padStart(3,"0");
  const numericId=reg.assign(exerciseId);
  return {
    exerciseId,
    numericId,
    syncRevision:{counter:1+(i%4),deviceId:"dev_"+(i%3)},
    displayName:"Synthetische Übung "+(i+1),
    sets:3,
    unit:i%5===0?"Zeit":"Wdh",
    loadUnit:i%5===0?"Stufe":"kg",
    metricUnit:i%5===0?"Zeit":"Wdh",
    measure:i%5===0?"zeit":"wdh",
    side:i%2===0?"LR":"BI",
    mediaHash:null,
    mediaSize:0,
    authorId:"therapist_a",
    progressionGroupId:i<4?"grp_1":"",
    progressionVariants:i<4?[{id:"pv_1",name:"Leicht"},{id:"pv_2",name:"Schwer"}]:[],
    activeProgressionId:i<4?"pv_1":""
  };
});

// 2. Lossless clinical/training edge-case roundtrip
{
  const plan={
    planId:"syn-edge-001",
    date:"2026-12-17",
    notes:"Synthetische Notiz mit Umlauten äöüß",
    notesManual:true,
    editedAt:1797500000,
    removedIds:["pos_old_1"],
    exercises:[
      {
        // Zero vs empty vs skipped vs confirmed; pain=0 vs null; decimals; Zusatzsatz (5 > base 3)
        exerciseId:"ex_001",
        planPositionId:"pos_1",
        sets:5,
        side:"LR",
        pain:0,
        setPain:[0,null,2,0,10],
        setStates:["performed","empty","skipped","confirmed","performed"],
        previous:[["0","12"],["",""],["10.5","8"],["12.25","10"],["0.5","15"]],
        today:[["0","12"],["",""],["",""],["12,5","10"],["0.75","15"]],
        manual:[[true,false],[false,false],[false,true],[true,true],[false,false]],
        manualFields:["startLoad","activeProgressionId"],
        startLoad:"10.5",
        activeProgressionId:"pv_2",
        sideValues:{L:[["10","12"]],R:[["12","12"]]}
      },
      {
        // Duplicate exercise in same plan with distinct planPositionId & pain=null (missing)
        exerciseId:"ex_001",
        planPositionId:"pos_2_dup",
        sets:3,
        side:"L",
        pain:null,
        setStates:["confirmed","skipped","performed"],
        previous:[["15","10"],["15","10"],["15","10"]],
        today:[["15","10"],["",""],["17.5","8"]],
        manual:[[false,false],[false,false],[true,false]],
        manualFields:[]
      }
    ]
  };

  const code=B.encode(plan,catalog,{mode:"numeric"});
  assert.match(code,/^KGGB1:z[A-Za-z0-9_-]+$/);
  const url=B.makeUrl(code,BASE_URL);
  const decoded=B.decode(url,catalog);

  assert.equal(decoded.planId,plan.planId);
  assert.equal(decoded.name,"Plan ohne Patientendaten");
  assert.equal(decoded.notes,plan.notes);
  assert.equal(decoded.notesManual,true);
  assert.equal(decoded.editedAt,plan.editedAt);
  assert.deepEqual(decoded.removedIds,plan.removedIds);
  assert.equal(decoded.exercises.length,2);

  const e0=decoded.exercises[0];
  assert.equal(e0.planPositionId,"pos_1");
  assert.equal(e0.sets,5);
  assert.equal(e0.baseSets,3);
  assert.equal(e0.extraSets,2);
  assert.strictEqual(e0.pain,0);
  assert.deepEqual(e0.setPain,[0,null,2,0,10]);
  assert.deepEqual(e0.setStates,["performed","empty","skipped","confirmed","performed"]);
  assert.deepEqual(e0.today,[["0","12"],["",""],["",""],["12.5","10"],["0.75","15"]]);
  assert.deepEqual(e0.manual,plan.exercises[0].manual);
  assert.deepEqual(e0.manualFields,plan.exercises[0].manualFields);
  assert.equal(e0.activeProgressionId,"pv_2");
  assert.deepEqual(e0.sideValues,plan.exercises[0].sideValues);

  const e1=decoded.exercises[1];
  assert.equal(e1.exerciseId,"ex_001");
  assert.equal(e1.planPositionId,"pos_2_dup");
  assert.equal(e1.side,"L");
  assert.strictEqual(e1.pain,null);
  assert.deepEqual(e1.setStates,["confirmed","skipped","performed"]);

  // Unrelated catalog entries modified/added + catalog reordered -> must still PASS
  const reordered=catalog.slice().reverse().map(x=>
    x.exerciseId==="ex_020"?{...x,displayName:"Geänderte irrelevante Übung",syncRevision:{counter:99,deviceId:"dev_z"}}:x
  );
  reordered.push({...catalog[0],exerciseId:"ex_extra_999",numericId:999,displayName:"Extra"});
  const decodedReordered=B.decode(url,reordered);
  assert.equal(decodedReordered.exercises.length,2);

  // Negative / fail-closed tests
  assert.throws(()=>B.decode(url,catalog.filter(x=>x.exerciseId!=="ex_001")),/missing_entry/);
  assert.throws(()=>B.decode(url,catalog.map(x=>x.exerciseId==="ex_001"?{...x,syncRevision:{counter:99,deviceId:"dev_0"}}:x)),/basis_mismatch/);
  assert.throws(()=>B.decode(url,catalog.map(x=>x.exerciseId==="ex_001"?{...x,displayName:"Manipuliert"}:x)),/basis_mismatch/);
  assert.throws(()=>B.decode(url,catalog.map(x=>x.exerciseId==="ex_001"?{...x,numericId:99}:x.exerciseId==="ex_002"?{...x,numericId:1}:x)),/missing_entry|basis_mismatch/);

  // Tamper test
  const rawBody=code.slice(B.PREFIX.length);
  const flipped=rawBody.slice(0,5)+(rawBody[5]==="A"?"B":"A")+rawBody.slice(6);
  assert.throws(()=>B.decode(B.PREFIX+flipped,catalog),/integrity_failed|invalid_payload|invalid_base64|unexpected_eof|trailing/);

  // Duplicate planPositionId must fail closed
  assert.throws(()=>B.encode({...plan,exercises:[plan.exercises[0],{...plan.exercises[1],planPositionId:"pos_1"}]},catalog),/duplicate_plan_position_id/);
}

// 3. 6-exercise plans (same, partial, dense) + 20 irregular 6-exercise stress plans
function makeSyntheticPlan(count,mode,seedOffset=0){
  let seed=12345678+seedOffset;
  const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/4294967296*n);};
  const exercises=[];
  for(let i=0;i<count;i++){
    const cat=catalog[i%catalog.length];
    const sets=mode==="irregular"?1+rand(6):3;
    const prev=Array.from({length:sets},(_,s)=>[String(10+((i+s)%8)*2.5),String(10+(s%3))]);
    let today;
    if(mode==="same")today=prev.map(p=>p.slice());
    else if(mode==="partial")today=prev.map((p,s)=>s===0?[String(Number(p[0])+2.5),p[1]]:p.slice());
    else today=prev.map((p,s)=>mode==="irregular"&&rand(4)===0?["",""]:[String(Number(p[0])+(s+1)*0.5),String(8+s)]);
    exercises.push({
      exerciseId:cat.exerciseId,
      planPositionId:"p_"+i,
      sets,
      side:cat.side,
      pain:mode==="irregular"?(rand(3)===0?null:rand(11)):(i%2===0?0:null),
      setStates:today.map(p=>(p[0]===""&&p[1]==="")?"skipped":"performed"),
      previous:prev,
      today,
      manual:mode==="dense"||mode==="irregular"?prev.map((_,s)=>[s%2===0,false]):undefined
    });
  }
  return {
    planId:"syn-6ex-"+mode+"-"+seedOffset,
    date:"2026-12-17",
    notes:mode==="dense"||mode==="irregular"?"Synthetische Notiz":"",
    notesManual:mode==="dense",
    editedAt:mode==="dense"?1797500001:0,
    exercises
  };
}

const sixResults={};
for(const mode of ["same","partial","dense"]){
  const p=makeSyntheticPlan(6,mode);
  const code=B.encode(p,catalog,{mode:"numeric"});
  const url=B.makeUrl(code,BASE_URL);
  const dec=B.decode(url,catalog);
  assert.equal(dec.exercises.length,6);
  sixResults[mode]={codeChars:code.length,urlChars:url.length};
}

const stressUrls=[];
for(let k=0;k<20;k++){
  const p=makeSyntheticPlan(6,"irregular",k+1);
  const code=B.encode(p,catalog,{mode:"numeric"});
  const url=B.makeUrl(code,BASE_URL);
  const dec=B.decode(url,catalog);
  assert.equal(dec.exercises.length,6);
  stressUrls.push(url.length);
}

// 4. Boundary tests: 3, 10, 20, 40 exercises
const boundaryResults={};
for(const n of [3,10,20,40]){
  const p=makeSyntheticPlan(n,"partial",n);
  const code=B.encode(p,catalog,{mode:"numeric"});
  const url=B.makeUrl(code,BASE_URL);
  const dec=B.decode(url,catalog);
  assert.equal(dec.exercises.length,n);
  boundaryResults[n]={codeChars:code.length,urlChars:url.length};
}

// 5. I-001 Catalog Adapter tests (offline cache, single authorized refresh, fail-closed)
(async()=>{
  const p=makeSyntheticPlan(6,"partial",99);
  const url=B.makeUrl(await B.encodeAsync(p,catalog,{mode:"numeric"}),BASE_URL);

  // Offline hit: succeeds without refresh
  let refreshCalls=0;
  const offlineOk=await B.decodeWithCatalog(url,{
    isOnline:()=>false,
    readLocal:async()=>catalog,
    refresh:async()=>{refreshCalls++;return true;}
  });
  assert.equal(offlineOk.exercises.length,6);
  assert.equal(refreshCalls,0);

  // Online missing -> single authorized refresh with NO plan/patient/values args
  let localStore=catalog.slice(1);
  const refreshArgs=[];
  const onlineRefreshed=await B.decodeWithCatalog(url,{
    isOnline:()=>true,
    readLocal:async()=>localStore,
    refresh:async reason=>{
      refreshArgs.push(reason);
      localStore=catalog.slice();
      return true;
    }
  });
  assert.equal(onlineRefreshed.exercises.length,6);
  assert.deepEqual(refreshArgs,["cockpit_missing_exercise"]);

  // Offline missing -> fail closed
  await assert.rejects(B.decodeWithCatalog(url,{
    isOnline:()=>false,
    readLocal:async()=>catalog.slice(1),
    refresh:async()=>{throw Error("must_not_call");}
  }),/offline/);

  // Refresh unavailable -> fail closed
  await assert.rejects(B.decodeWithCatalog(url,{
    isOnline:()=>true,
    readLocal:async()=>catalog.slice(1),
    refresh:async()=>false
  }),/catalog_refresh_unavailable/);

  // 6. Legacy Format A (KGGTC1) untouched & rejects KGGB1 fail-closed
  const v082Html=fs.readFileSync(path.join(__dirname,"../kgg-update/src/patches/v082-therapy-cockpit.html"),"utf8");
  const script=v082Html.match(/<script\b[^>]*id="kgg-therapy-cockpit-script"[^>]*>([\s\S]*?)<\/script>/i)[1];
  const w={fflate:require("../vendor/fflate-0.8.3.js"),location:{href:"https://example.test/"},KGG_PATCHES:{},addEventListener(){},dispatchEvent(){}};
  const domElements={
    kggTherapyCockpitToast:{textContent:"",classList:{values:new Set(),add(v){this.values.add(v);},remove(v){this.values.delete(v);}}},
    kggTherapyCockpitOutputModal:{hidden:true},
    kggTherapyCockpitOutput:{value:""}
  };
  const d={readyState:"loading",body:{classList:{values:new Set(),add(v){this.values.add(v);},contains(v){return this.values.has(v);}}},title:"SYNTHETIC",listeners:[],addEventListener(type,fn,options){this.listeners.push({type,fn,options});},getElementById(id){return domElements[id]||null}};
  const ctx={window:w,document:d,TextEncoder,TextDecoder,URL,URLSearchParams,Uint8Array,Array,Object,Number,String,Math,Date,JSON,Error,RegExp,unescape,encodeURIComponent,decodeURIComponent,
    btoa:v=>Buffer.from(v,"binary").toString("base64"),atob:v=>Buffer.from(v,"base64").toString("binary"),navigator:{},setTimeout,clearTimeout,console};
  vm.createContext(ctx);vm.runInContext(script,ctx);
  const legacyPlan={
    planId:"syn-legacy-6",name:"Synthetische Person",date:"2026-12-17",
    exercises:Array.from({length:6},(_,i)=>({id:"0"+(i+1),sets:3,side:"BI",previous:[["10","12"],["10","12"],["10","12"]],today:[["10","12"],["10","12"],["10","12"]]}))
  };
  const legacyCode=w.KGGTherapyCockpit.encode(legacyPlan);
  const legacyDecoded=w.KGGTherapyCockpit.decode(legacyCode);
  assert.equal(legacyDecoded.exercises.length,6);
  assert.throws(()=>w.KGGTherapyCockpit.decode(url),/invalid_format/);

  // 7. Integrated v145-cockpit-format-b.html patch test on top of v082-therapy-cockpit.html
  const v145Html=fs.readFileSync(path.join(__dirname,"../kgg-update/src/patches/v145-cockpit-format-b.html"),"utf8");
  // B-eligible finish must fail closed: never fall back to the lossy legacy A finish path.
  const finishHandler=v145Html.match(/finishFormatBSlotFromUi\(slotIndex\)\.then\(done=>([\s\S]*?)\n      }\n    },true\);/);
  assert.ok(finishHandler,"Format-B finish handler present");
  assert.doesNotMatch(finishHandler[1],/api\.finish\(slotIndex\)/,"Format-B failure must not create a legacy Format-A link");
  assert.match(finishHandler[1],/Format-B-Link konnte nicht erstellt werden/);
  assert.match(finishHandler[1],/Format-B-Link fehlgeschlagen/);
  const v145Script=v145Html.match(/<script\b[^>]*id="kgg-v145-cockpit-format-b"[^>]*>([\s\S]*?)<\/script>/i)[1];
  // Replace only the cockpit remove boundary before v145 captures it; no real persistence or UI.
  const removedSlots=[];
  const legacyFinishCalls=[];
  w.KGGTherapyCockpit.finish=index=>{legacyFinishCalls.push(index);return true;};
  w.KGGTherapyCockpit.remove=index=>{removedSlots.push(index);return true;};
  w.localStorage={getItem(){return null;},setItem(){}};
  ctx.crypto=require("node:crypto").webcrypto;
  ctx.TextEncoder=TextEncoder;ctx.TextDecoder=TextDecoder;
  vm.runInContext(v145Script,ctx);
  // Dynamic isolated click-handler smoke: false, rejection and successful Format-B link.
  const api=w.KGGTherapyCockpit;
  const finishButton={getAttribute(name){return name==="data-tc-slot"?"0":null;},closest(selector){return selector==='[data-tc-action="finish"]'?this:null;}};
  const clickHandler=d.listeners.filter(x=>x.type==="click").at(-1).fn;
  assert.equal(typeof clickHandler,"function","v145 finish click listener registered");
  const syntheticSlot={format:"B",planId:"syn-finish-001",notes:"synthetic",exercises:[{name:"Synthetic",today:[["1","2"]],loadUnit:"kg",metricUnit:"Wdh"}]};
  api.getSlot=()=>syntheticSlot;
  const clickFinish=async()=>{
    const event={target:finishButton,prevented:false,stopped:false,preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;}};
    clickHandler(event);
    assert.equal(event.prevented,true,"Format-B finish click prevents legacy handler");
    assert.equal(event.stopped,true,"Format-B finish click stops legacy handler");
    await new Promise(resolve=>setImmediate(resolve));
    return event;
  };
  const originalMakeFormatBLink=api.makeFormatBLink;
  const originalConsoleError=ctx.console.error;
  let adapterReads=0;
  api.setFormatBCatalogAdapter({readLocal:async()=>{adapterReads++;throw Error("synthetic_catalog_unavailable");}});
  await clickFinish();
  assert.match(domElements.kggTherapyCockpitToast.textContent,/Format-B-Link konnte nicht erstellt werden/);
  assert.equal(domElements.kggTherapyCockpitToast.classList.values.has('show'),true,'false path visibly shows toast');
  assert.equal(domElements.kggTherapyCockpitOutputModal.hidden,true,'false path keeps output modal closed');
  assert.equal(domElements.kggTherapyCockpitOutput.value,'','false path leaves output unchanged');
  assert.equal(removedSlots.length,0,"false path must not remove slot");
  assert.equal(legacyFinishCalls.length,0,"false path must not call legacy Format-A finish");
  assert.equal(adapterReads,1);
  const falseToast=domElements.kggTherapyCockpitToast.textContent;

  domElements.kggTherapyCockpitToast.textContent="";
  domElements.kggTherapyCockpitToast.classList.remove("show");
  api.setFormatBCatalogAdapter({readLocal:async()=>catalog});
  api.makeFormatBLink=async()=>{throw Error("synthetic_encoder_rejection");};
  ctx.console.error=()=>{};
  await clickFinish();
  ctx.console.error=originalConsoleError;
  assert.match(domElements.kggTherapyCockpitToast.textContent,/Format-B-Link fehlgeschlagen/);
  assert.equal(domElements.kggTherapyCockpitToast.classList.values.has('show'),true,'rejection path visibly shows toast');
  assert.equal(domElements.kggTherapyCockpitOutputModal.hidden,true,'rejection path keeps output modal closed');
  assert.equal(domElements.kggTherapyCockpitOutput.value,'','rejection path leaves output unchanged');
  assert.equal(removedSlots.length,0,"rejection path must not remove slot");
  assert.equal(legacyFinishCalls.length,0,"rejection path must not call legacy Format-A finish");
  const rejectionToast=domElements.kggTherapyCockpitToast.textContent;

  domElements.kggTherapyCockpitToast.textContent="";
  domElements.kggTherapyCockpitToast.classList.remove("show");
  api.makeFormatBLink=async()=>"https://example.test/?p=KGGB1%3Asynthetic";
  await clickFinish();
  assert.equal(removedSlots.length,1,"successful B finish removes exactly the completed slot");
  assert.equal(legacyFinishCalls.length,0,"successful B finish must not call legacy Format-A finish");
  assert.equal(removedSlots[0],0);
  assert.equal(domElements.kggTherapyCockpitOutputModal.hidden,false,"successful B finish opens output modal");
  assert.match(domElements.kggTherapyCockpitOutput.value,/KGGB1%3Asynthetic/);
  assert.equal(domElements.kggTherapyCockpitToast.textContent,"","successful B finish does not show error toast");
  assert.equal(domElements.kggTherapyCockpitToast.classList.values.has('show'),false,'successful B finish leaves error toast hidden');
  api.makeFormatBLink=originalMakeFormatBLink;
  assert.equal(w.KGG_PATCHES["kgg-v145-cockpit-format-b"].installed,true);
  assert.equal(w.KGGTherapyCockpit.isFormatB(url),true);
  assert.equal(w.KGGTherapyCockpit.isFormatB(legacyCode),false);
  const link145=await w.KGGTherapyCockpit.makeFormatBLink(p,catalog,BASE_URL,{mode:"numeric"});
  const dec145=await w.KGGTherapyCockpit.decodeFormatB(link145,catalog);
  assert.equal(dec145.exercises.length,6);
  // Verify importCodeAsync routes KGGB1 through the registered catalog adapter without altering Format A
  let importedPlan=null;
  const origImport=w.KGGTherapyCockpit.importPatientPlan;
  w.KGGTherapyCockpit.importPatientPlan=plan=>{importedPlan=plan;return {slot:0,persisted:true};};
  w.KGGTherapyCockpit.setFormatBCatalogAdapter({isOnline:()=>true,readLocal:async()=>catalog,refresh:async()=>true});
  const res145=await w.KGGTherapyCockpit.importCodeAsync(link145);
  assert.equal(res145.slot,0);
  assert.equal(importedPlan.exercises.length,6);
  w.KGGTherapyCockpit.importPatientPlan=origImport;

  console.log(JSON.stringify({
    status:"PASS",
    sixResults,
    stressMin:Math.min(...stressUrls),
    stressMax:Math.max(...stressUrls),
    stressMean:Number((stressUrls.reduce((a,b)=>a+b,0)/stressUrls.length).toFixed(2)),
    boundaryResults,
    legacyFormatA:"PASS",
    catalogAdapter:"PASS",
    v145PatchIntegration:"PASS",
    dynamicFinishClick:{falseToast,rejectionToast,success:"PASS",legacyFallbackCalls:legacyFinishCalls.length}
  },null,2));
})().catch(err=>{console.error(err);process.exit(1);});
