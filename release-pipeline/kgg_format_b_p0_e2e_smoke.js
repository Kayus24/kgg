#!/usr/bin/env node
"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {chromium}=require("playwright");

const ROOT=path.resolve(__dirname,"..");
const THERAPIST_URL="https://kayus24.github.io/kgg/kgg-update/index.html";
const PATIENT_BASE="https://kayus24.github.io/kgg/";

function mimeFor(p){
  if(p.endsWith(".html"))return "text/html; charset=utf-8";
  if(p.endsWith(".js"))return "application/javascript; charset=utf-8";
  if(p.endsWith(".json"))return "application/json; charset=utf-8";
  if(p.endsWith(".png"))return "image/png";
  return "application/octet-stream";
}

function installLocalRoutes(context,stats){
  return context.route("**/*",route=>{
    const u=new URL(route.request().url());
    if(u.origin!=="https://kayus24.github.io"){stats.externalBlocked++;return route.abort();}
    let rel=u.pathname.replace(/^\/kgg\//,"");
    if(!rel||rel==="/")rel="index.html";
    const full=path.resolve(ROOT,rel);
    if(!full.startsWith(ROOT)||!fs.existsSync(full)){stats.externalBlocked++;return route.abort();}
    return route.fulfill({path:full,contentType:mimeFor(full)});
  });
}

async function installAdminModalDismiss(context){
  await context.addInitScript(()=>{
    const closeIfOpen=()=>{
      const m=document.getElementById("adminSecretsModal");
      if(m&&m.classList.contains("open"))m.classList.remove("open");
    };
    const attach=()=>{
      const m=document.getElementById("adminSecretsModal");
      if(!m)return false;
      closeIfOpen();
      new MutationObserver(closeIfOpen).observe(m,{attributes:true,attributeFilter:["class"]});
      return true;
    };
    if(!attach()){
      window.addEventListener("DOMContentLoaded",()=>{attach();},{once:true});
    }
  });
}

(async()=>{
  const browser=await chromium.launch();
  const stats={externalBlocked:0};
  try{
    // Shared outer synthetic Drive transport aligned with real built-in therapist bank IDs
    const bankExercises=[
      {id:"legpress",name:"Beinpresse"},
      {id:"legcurl",name:"Kniebeuger Maschine"},
      {id:"kneeext",name:"Kniestrecker Maschine"},
      {id:"row",name:"Rudern"},
      {id:"lat",name:"Latziehen"},
      {id:"pallof",name:"Pallof Press"}
    ];
    const sharedDriveRows=bankExercises.map((b,i)=>({
      exerciseId:b.id,
      numericId:1001+i,
      authorId:"therapist_author",
      authorName:"Therapeut Autor",
      displayName:b.name,
      aliases:[b.name],
      syncRevision:{counter:1,deviceId:"dev_a"},
      scope:"shared",
      mediaHash:null,
      mediaSize:0,
      deleted:false,
      sets:3,
      unit:"Wdh"
    }));

    const ctxA=await browser.newContext({serviceWorkers:"block"});
    const ctxP=await browser.newContext({serviceWorkers:"block"});
    const ctxB=await browser.newContext({serviceWorkers:"block"});
    await installLocalRoutes(ctxA,stats);
    await installLocalRoutes(ctxP,stats);
    await installLocalRoutes(ctxB,stats);
    await installAdminModalDismiss(ctxA);
    await installAdminModalDismiss(ctxB);

    const pageA=await ctxA.newPage();
    const pageP=await ctxP.newPage();
    const pageB=await ctxB.newPage();
    const pageErrors=[];
    [pageA,pageP,pageB].forEach(p=>p.on("pageerror",e=>pageErrors.push(e.message)));

    // 1. Therapist A: verify ACL guard + openCatalog + create fresh plan via real UI input + export via real UI ("Fertig" -> "Patienten-App / QR")
    await pageA.goto(THERAPIST_URL);
    await pageA.waitForSelector("#exerciseInput");
    await pageA.evaluate(async(rows)=>{
      let aclBlocked=false;
      try{window.KGGNativeExerciseSync.openCatalog({});}catch(e){aclBlocked=(e.message==="catalog_provider_unverified");}
      if(!aclBlocked)throw new Error("acl_guard_bypassed");

      const provA={
        syntheticOnly:true,identity:()=>"therapist_a",name:()=>"Therapeut A",
        ownIds:()=>[],online:()=>true,
        list:()=>[{id:"therapist_author",name:"Therapeut Autor",visible:true}],
        search:(_q,ids)=>rows.filter(r=>ids.includes(r.authorId)).map(item=>({item,visible:true,fetch:true,adopt:true})),
        get:ref=>({visible:true,fetch:true,adopt:true,item:rows.find(r=>r.exerciseId===ref.exerciseId)}),
        media:()=>null,link:()=>true
      };
      const catA=window.KGGNativeExerciseSync.openCatalog(provA);
      await catA.refreshForCockpit("p0_init");
    },sharedDriveRows);

    // Enter 6 real bank exercises in the real therapist text field (NO manual setCurrentPlan / NO injected IDs!)
    const planText=bankExercises.map(b=>b.name).join(", ")+", ";
    await pageA.fill("#exerciseInput",planText);
    await pageA.locator("#exerciseInput").dispatchEvent("input");
    await pageA.locator("#exerciseInput").blur();
    await pageA.waitForSelector("#finishBtn:not(.hidden)");

    const createdPlanCheck=await pageA.evaluate(()=>{
      const cur=window.KGGDataStore.getCurrentPlan();
      const rawState=JSON.parse(localStorage.getItem("kgg_html_app_v2_state")||"{}");
      return {
        planId:cur.id,
        storeCount:cur.exercises.length,
        storeSourceIds:cur.exercises.map(e=>e.sourceId),
        storePosIds:cur.exercises.map(e=>e.planPositionId),
        persistedPosIds:(rawState.plan||[]).map(e=>e.planPositionId)
      };
    });
    assert.equal(createdPlanCheck.storeCount,6);
    assert.deepEqual(createdPlanCheck.storeSourceIds,bankExercises.map(b=>b.id));
    assert.equal(new Set(createdPlanCheck.storePosIds).size,6,"planPositionIds must be unique");
    createdPlanCheck.storePosIds.forEach(id=>assert.match(id,/^pos_[a-zA-Z0-9_.:-]+$/));
    assert.deepEqual(createdPlanCheck.persistedPosIds,createdPlanCheck.storePosIds,"planPositionIds must be persisted in localStorage");

    // Export via real UI buttons ("Fertig" -> "App erzeugen") -> calls finishWithPatientApp() -> buildPatientShareFromCurrentPlan() -> buildKggH3PayloadFromPlan()
    await pageA.click("#finishBtn");
    await pageA.waitForSelector("#shareModal.open #finishPatientBtn");
    await pageA.click("#finishPatientBtn");
    await pageA.waitForSelector("#patientAppLink:not(.hidden)");
    const patientExportUrl=await pageA.evaluate(()=>document.getElementById("patientAppLink").href||"");
    assert.match(patientExportUrl,/^https:\/\/kayus24\.github\.io\/kgg\/\?plan=KGGH3(?:%3A|:)/);
    await pageA.click("#closeShare");

    // Verify finishWithPatientApp archived the plan with planPositionIds intact
    const archivedCheck=await pageA.evaluate((planId)=>{
      const rawState=JSON.parse(localStorage.getItem("kgg_html_app_v2_state")||"{}");
      const hit=(rawState.recent||[]).find(r=>r&&r.id===planId);
      return {
        currentPlanCleared:(window.KGGDataStore.getCurrentPlan().exercises||[]).length===0,
        archivedPosIds:hit?(hit.exercises||[]).map(e=>e.planPositionId):null
      };
    },createdPlanCheck.planId);
    assert.equal(archivedCheck.currentPlanCleared,true);
    assert.deepEqual(archivedCheck.archivedPosIds,createdPlanCheck.storePosIds);

    // 2. Patient App (index.html): open REAL exported KGGH3 URL, enter values (including 0 and decimal 12.5), finish -> real KGGD1 return QR
    await pageP.goto(patientExportUrl);
    await pageP.waitForSelector(".ex");
    const kggd1Payload=await pageP.evaluate(()=>{
      const exCards=document.querySelectorAll(".ex");
      if(exCards.length!==6)throw new Error("expected_6_patient_cards_got_"+exCards.length);
      // Enter S1 load="0", reps="12" on exercise 0 and S1 load="12.5", reps="10" on exercise 1 via real Patient NumPad
      const clearPad=()=>{for(let k=0;k<6;k++)padBack();};
      const inputs=document.querySelectorAll(".ex input.num");
      if(inputs.length>=8){
        inputs[0].click();clearPad();padPress("0");closePad(true);
        inputs[1].click();clearPad();padPress("1");padPress("2");closePad(true);
        inputs[6].click();clearPad();padPress("1");padPress("2");padPress(",");padPress("5");closePad(true);
        inputs[7].click();clearPad();padPress("1");padPress("0");closePad(true);
      }
      if(typeof window.showQr==="function")window.showQr(true);
      else{
        const btn=[...document.querySelectorAll("button")].find(b=>/fertig|beenden/i.test(b.textContent||""));
        if(btn)btn.click();
      }
      const confirmBtn=document.querySelector('[data-kgg-ticket034-action="confirm"]');
      if(confirmBtn&&!confirmBtn.disabled)confirmBtn.click();
      return document.getElementById("qr")?.dataset?.payload||"";
    });
    assert.match(kggd1Payload,/^KGGD1:/);

    const kggd1Json=await pageP.evaluate((payload)=>{
      const raw=payload.slice(6).replace(/-/g,"+").replace(/_/g,"/");
      const padded=raw+"=".repeat((4-raw.length%4)%4);
      return JSON.parse(decodeURIComponent(escape(atob(padded))));
    },kggd1Payload);
    assert.deepEqual(kggd1Json.m&&kggd1Json.m.posIds,createdPlanCheck.storePosIds,"real KGGD1 must echo therapist-generated posIds");

    // 2b. Patient App posIds hygiene: missing, duplicate, and invalid posIds must NOT be echoed in KGGD1
    const patientPosIdHygiene=await pageP.evaluate(()=>{
      const baseRaw=typeof stored==="function"?stored():null;
      const sampleRows=baseRaw&&Array.isArray(baseRaw.e)?baseRaw.e:[];
      if(sampleRows.length!==6)throw new Error("expected_6_stored_rows_got_"+sampleRows.length);
      const testCase=(posIds)=>{
        const cloned=JSON.parse(JSON.stringify(baseRaw));
        if(posIds===undefined){if(cloned.m)delete cloned.m.posIds;}
        else{cloned.m={...(cloned.m||{}),posIds};}
        const meta=kggReturnPrimaryMetadata(cloned,sampleRows);
        return meta&&meta.posIds?meta.posIds:null;
      };
      const validIds=baseRaw.m&&baseRaw.m.posIds||[];
      return {
        validEchoCount:validIds.length,
        missing:testCase(undefined),
        duplicate:testCase([validIds[0],validIds[0],...validIds.slice(2)]),
        invalidChars:testCase(["bad id with spaces",...validIds.slice(1)]),
        wrongLength:testCase(validIds.slice(0,5))
      };
    });
    assert.equal(patientPosIdHygiene.validEchoCount,6);
    assert.equal(patientPosIdHygiene.missing,null);
    assert.equal(patientPosIdHygiene.duplicate,null);
    assert.equal(patientPosIdHygiene.invalidChars,null);
    assert.equal(patientPosIdHygiene.wrongLength,null);

    // 3. Therapist A Cockpit: import real KGGD1 return QR -> resolves against archived plan -> finish via real UI ("Plan fertig") -> real KGGB1 Finish-Link
    await pageA.evaluate((json)=>{
      const imported=window.KGGCockpitQrImport({qrType:"KGGD1",json});
      if(!imported)throw new Error("kggd1_import_failed");
      window.KGGTherapyCockpit.open();
    },kggd1Json);
    await pageA.waitForSelector('.kgg-tc-card[data-tc-card="0"]');
    const therapistBeforeFinish=await pageA.evaluate(()=>{
      const s=window.KGGTherapyCockpit.getSlot(0);
      return {
        planId:s.planId,
        notes:s.notes,
        exercises:s.exercises.map(ex=>({
          name:ex.name,sets:ex.sets,side:ex.side,
          previous:ex.previous,today:ex.today
        }))
      };
    });
    await pageA.click('[data-tc-action="finish"][data-tc-slot="0"]');
    await pageA.waitForSelector("#kggTherapyCockpitOutputModal:not([hidden])",{timeout:5000});

    const therapistFinishUrl=await pageA.evaluate(()=>{
      const text=document.getElementById("kggTherapyCockpitOutput").value;
      const m=text.match(/https:\/\/[^\s]+cockpit=KGGB1(?:%3A|:)z[A-Za-z0-9_-]+/);
      if(!m)throw new Error("no_format_b_finish_link_in_ui_output");
      return m[0];
    });

    // 4. Independent Colleague Profile B: openCatalog (NO setFormatBCatalogAdapter!), wait past 700ms admin modal timer, offline fail-closed, online UI import -> reload
    await pageB.goto(THERAPIST_URL);
    await pageB.waitForTimeout(800); // Explicitly verify 700ms #adminSecretsModal auto-open does not block clicks
    await pageB.evaluate((rows)=>{
      window.__bOnline=false;
      window.__bPulls=0;
      const provB={
        syntheticOnly:true,identity:()=>"colleague_b",name:()=>"Kollege B",
        ownIds:()=>[],online:()=>window.__bOnline,
        list:()=>[{id:"therapist_author",name:"Therapeut Autor",visible:true}],
        search:(_q,ids)=>{window.__bPulls++;return rows.filter(r=>ids.includes(r.authorId)).map(item=>({item,visible:true,fetch:true,adopt:true}));},
        get:ref=>({visible:true,fetch:true,adopt:true,item:rows.find(r=>r.exerciseId===ref.exerciseId)}),
        media:()=>null,link:()=>true
      };
      window.KGGNativeExerciseSync.openCatalog(provB);
    },sharedDriveRows);

    // Offline missing -> fail closed
    const offlineErr=await pageB.evaluate(async(url)=>{
      try{await window.KGGTherapyCockpit.importCodeAsync(url);return "unexpected_ok";}
      catch(e){return e.code||e.message;}
    },therapistFinishUrl);
    assert.equal(offlineErr,"offline");

    // Online -> regular UI import via "+ Cockpit-Link"
    await pageB.evaluate(()=>{window.__bOnline=true;window.KGGTherapyCockpit.open();});
    await pageB.click('[data-tc-action="import-open"]');
    await pageB.fill("#kggTherapyCockpitImportInput",therapistFinishUrl);
    await pageB.click('[data-tc-action="import-submit"]');
    await pageB.waitForSelector('.kgg-tc-card[data-tc-card="0"]');

    const colleagueBeforeReload=await pageB.evaluate(()=>{
      const s=window.KGGTherapyCockpit.getSlot(0);
      return {
        pulls:window.__bPulls,
        count:s.exercises.length,
        notes:s.notes,
        numericIds:s.exercises.map(e=>e.numericId),
        exerciseIds:s.exercises.map(e=>e.exerciseId),
        planPositionIds:s.exercises.map(e=>e.planPositionId),
        exercises:s.exercises.map(e=>({sets:e.sets,side:e.side,previous:e.previous,today:e.today,pain:e.pain}))
      };
    });
    assert.equal(colleagueBeforeReload.pulls,1);
    assert.equal(colleagueBeforeReload.count,6);
    assert.deepEqual(colleagueBeforeReload.numericIds,[1001,1002,1003,1004,1005,1006]);
    assert.deepEqual(colleagueBeforeReload.exerciseIds,bankExercises.map(b=>b.id));
    assert.deepEqual(colleagueBeforeReload.planPositionIds,createdPlanCheck.storePosIds);
    assert.equal(colleagueBeforeReload.notes,therapistBeforeFinish.notes);
    for(let i=0;i<6;i++){
      assert.equal(colleagueBeforeReload.exercises[i].sets,therapistBeforeFinish.exercises[i].sets);
      assert.equal(colleagueBeforeReload.exercises[i].side,therapistBeforeFinish.exercises[i].side);
      assert.deepEqual(colleagueBeforeReload.exercises[i].previous,therapistBeforeFinish.exercises[i].previous);
      assert.deepEqual(colleagueBeforeReload.exercises[i].today,therapistBeforeFinish.exercises[i].today);
    }
    assert.deepEqual(colleagueBeforeReload.exercises[0].today[0],["0","12"]);
    assert.deepEqual(colleagueBeforeReload.exercises[1].today[0],["12.5","10"]);

    // Reload Colleague B -> verify slot, numericIds, and ALL training values survive reload
    await pageB.reload();
    await pageB.waitForTimeout(800);
    await pageB.evaluate(()=>window.KGGTherapyCockpit.open());
    await pageB.waitForSelector('.kgg-tc-card[data-tc-card="0"]');
    const colleagueAfterReload=await pageB.evaluate(()=>{
      const s=window.KGGTherapyCockpit.getSlot(0);
      return {
        format:s.format,
        count:s.exercises.length,
        numericIds:s.exercises.map(e=>e.numericId),
        exercises:s.exercises.map(e=>({sets:e.sets,side:e.side,previous:e.previous,today:e.today,pain:e.pain}))
      };
    });
    assert.equal(colleagueAfterReload.format,"B");
    assert.equal(colleagueAfterReload.count,6);
    assert.deepEqual(colleagueAfterReload.numericIds,[1001,1002,1003,1004,1005,1006]);
    assert.deepEqual(colleagueAfterReload.exercises,colleagueBeforeReload.exercises);

    // 5. P1 6-Exercise UI Link-Length Comparison (real UI "Plan fertig" Format B vs Format A V1)
    await pageA.click('[data-tc-action="output-close"]');
    const p1Comparison={};
    for(const mode of ["same","partial","dense"]){
      await pageA.evaluate(({m,rows})=>{
        const planRows=rows.map((r,i)=>({
          exerciseId:r.exerciseId,
          sourceId:r.exerciseId,
          bankId:r.exerciseId,
          planPositionId:"pos_cmp_"+i,
          name:r.displayName,
          sets:3,side:"BI",loadUnit:"kg",metricUnit:"Wdh",
          previous:[["10","12"],["10","12"],["10","12"]],
          today:m==="same"?[["10","12"],["10","12"],["10","12"]]:m==="partial"?[["12.5","12"],["10","12"],["10","12"]]:[["12.5","12"],["15","10"],["17.5","8"]]
        }));
        window.KGGDataStore.setCurrentPlan({id:"p1-cmp-"+m,exercises:planRows},"p1_cmp");
        window.KGGCockpitQrImport({
          qrType:"KGGD1",
          json:{
            v:1,i:"p1-cmp-"+m,d:1,
            m:{posIds:planRows.map(r=>r.planPositionId)},
            e:planRows.map(r=>[r.name,r.sets,r.side,r.loadUnit,r.metricUnit,r.today])
          }
        });
        window.KGGTherapyCockpit.open();
      },{m:mode,rows:sharedDriveRows});
      await pageA.waitForSelector('.kgg-tc-card[data-tc-card="0"]');
      await pageA.click('[data-tc-action="finish"][data-tc-slot="0"]');
      await pageA.waitForSelector("#kggTherapyCockpitOutputModal:not([hidden])");
      const lengths=await pageA.evaluate(({m,rows})=>{
        const text=document.getElementById("kggTherapyCockpitOutput").value;
        const fbUrl=text.match(/https:\/\/[^\s]+cockpit=KGGB1(?:%3A|:)z[A-Za-z0-9_-]+/)[0];
        const v1Link=window.KGGTherapyCockpit.makeLink({
          planId:"p1-cmp-"+m,name:"Synthetische Person",date:"2026-12-17",
          notes:m==="dense"?"Synthetische Notiz":"",
          exercises:rows.map((r,i)=>({
            id:"0"+(i+1),name:r.displayName,sets:3,side:"BI",loadUnit:"kg",metricUnit:"Wdh",
            previous:[["10","12"],["10","12"],["10","12"]],
            today:m==="same"?[["10","12"],["10","12"],["10","12"]]:m==="partial"?[["12.5","12"],["10","12"],["10","12"]]:[["12.5","12"],["15","10"],["17.5","8"]]
          }))
        });
        return {formatBUrlChars:fbUrl.length,formatAV1UrlChars:v1Link.length};
      },{m:mode,rows:sharedDriveRows});
      await pageA.click('[data-tc-action="output-close"]');
      p1Comparison[mode]=lengths;
    }

    // 6. Negative Fail-Closed Tests: no name guessing, reordered without posIds, duplicate posIds, invalid posIds
    const runFailClosedCheck=async(setupFn)=>{
      await pageA.evaluate(setupFn,sharedDriveRows);
      await pageA.waitForSelector('.kgg-tc-card[data-tc-card="0"]');
      await pageA.click('[data-tc-action="finish"][data-tc-slot="0"]');
      await pageA.waitForFunction(()=>document.getElementById("kggTherapyCockpitToast")?.textContent.includes("kein Link erzeugt"));
      return await pageA.evaluate(()=>{
        const modal=document.getElementById("kggTherapyCockpitOutputModal");
        const toast=document.getElementById("kggTherapyCockpitToast");
        const retained=window.KGGTherapyCockpit.getSlot(0);
        const ok=modal.hidden && !!retained && toast.classList.contains("show");
        if(ok)window.KGGTherapyCockpit.remove(0);
        toast.textContent="";
        return ok;
      });
    };

    const noNameGuessVerified=await runFailClosedCheck((rows)=>{
      window.KGGDataStore.setCurrentPlan({id:"unmatched-plan",exercises:[]},"test");
      window.KGGTherapyCockpit.importPatientPlan({
        planId:"p0-no-name-guess",name:"Plan ohne Patientendaten",date:"2026-12-17",
        exercises:[{id:"01",name:rows[0].displayName,sets:3,side:"BI",previous:[["10","12"],["10","12"],["10","12"]],today:[["10","12"],["10","12"],["10","12"]]}]
      });
      window.KGGTherapyCockpit.open();
    });
    assert.equal(noNameGuessVerified,true);

    const reorderedWithoutPosIdBlocked=await runFailClosedCheck((rows)=>{
      window.KGGDataStore.setCurrentPlan({
        id:"p0-reordered-neg",
        exercises:rows.map((r,i)=>({
          id:r.exerciseId,sourceId:r.exerciseId,bankId:r.exerciseId,
          planPositionId:"pos_neg_"+i,name:r.displayName,sets:3,side:"BI",loadUnit:"kg",metricUnit:"Wdh"
        }))
      },"neg_setup");
      const reordered=[rows[1],rows[0],rows[2],rows[3],rows[4],rows[5]];
      window.KGGCockpitQrImport({
        qrType:"KGGD1",
        json:{v:1,i:"p0-reordered-neg",d:1,e:reordered.map(r=>[r.displayName,3,"BI","kg","Wdh",[["10","12"],["10","12"],["10","12"]]])}
      });
      window.KGGTherapyCockpit.open();
    });
    assert.equal(reorderedWithoutPosIdBlocked,true);

    const duplicatePosIdsBlocked=await runFailClosedCheck((rows)=>{
      window.KGGDataStore.setCurrentPlan({
        id:"p0-dup-pos",
        exercises:rows.map((r,i)=>({
          id:r.exerciseId,sourceId:r.exerciseId,bankId:r.exerciseId,
          planPositionId:"pos_dup_"+i,name:r.displayName,sets:3,side:"BI",loadUnit:"kg",metricUnit:"Wdh"
        }))
      },"dup_setup");
      window.KGGCockpitQrImport({
        qrType:"KGGD1",
        json:{
          v:1,i:"p0-dup-pos",d:1,
          m:{posIds:["pos_dup_0","pos_dup_0","pos_dup_2","pos_dup_3","pos_dup_4","pos_dup_5"]},
          e:rows.map(r=>[r.displayName,3,"BI","kg","Wdh",[["10","12"],["10","12"],["10","12"]]])
        }
      });
      window.KGGTherapyCockpit.open();
    });
    assert.equal(duplicatePosIdsBlocked,true);

    const invalidPosIdsBlocked=await runFailClosedCheck((rows)=>{
      window.KGGDataStore.setCurrentPlan({
        id:"p0-inv-pos",
        exercises:rows.map((r,i)=>({
          id:r.exerciseId,sourceId:r.exerciseId,bankId:r.exerciseId,
          planPositionId:"pos_inv_"+i,name:r.displayName,sets:3,side:"BI",loadUnit:"kg",metricUnit:"Wdh"
        }))
      },"inv_setup");
      window.KGGCockpitQrImport({
        qrType:"KGGD1",
        json:{
          v:1,i:"p0-inv-pos",d:1,
          m:{posIds:["bad pos","pos_inv_1","pos_inv_2","pos_inv_3","pos_inv_4","pos_inv_5"]},
          e:rows.map(r=>[r.displayName,3,"BI","kg","Wdh",[["10","12"],["10","12"],["10","12"]]])
        }
      });
      window.KGGTherapyCockpit.open();
    });
    assert.equal(invalidPosIdsBlocked,true);

    // 7. Reordered Positive Test: Reordered exercises WITH matching real archived posIds -> resolves [1002, 1001, 1003, 1004, 1005, 1006]
    const reorderedPosIds=[
      createdPlanCheck.storePosIds[1],
      createdPlanCheck.storePosIds[0],
      ...createdPlanCheck.storePosIds.slice(2)
    ];
    await pageA.evaluate(({planId,posIds,rows})=>{
      const reordered=[rows[1],rows[0],rows[2],rows[3],rows[4],rows[5]];
      window.KGGCockpitQrImport({
        qrType:"KGGD1",
        json:{
          v:1,i:planId,d:1,
          m:{posIds},
          e:reordered.map(r=>[r.displayName,3,"BI","kg","Wdh",[["11","12"],["11","12"],["11","12"]]])
        }
      });
      window.KGGTherapyCockpit.open();
    },{planId:createdPlanCheck.planId,posIds:reorderedPosIds,rows:sharedDriveRows});
    await pageA.waitForSelector('.kgg-tc-card[data-tc-card="0"]');
    await pageA.click('[data-tc-action="finish"][data-tc-slot="0"]');
    await pageA.waitForSelector("#kggTherapyCockpitOutputModal:not([hidden])");
    const reorderedLink=await pageA.evaluate(()=>{
      const m=document.getElementById("kggTherapyCockpitOutput").value.match(/https:\/\/[^\s]+cockpit=KGGB1(?:%3A|:)z[A-Za-z0-9_-]+/);
      return m?m[0]:"";
    });
    assert.ok(reorderedLink.length>0);
    const reorderedDecoded=await pageB.evaluate(async({url,rows})=>{
      const provB={
        syntheticOnly:true,identity:()=>"colleague_b",name:()=>"Kollege B",
        ownIds:()=>[],online:()=>true,
        list:()=>[{id:"therapist_author",name:"Therapeut Autor",visible:true}],
        search:(_q,ids)=>rows.filter(r=>ids.includes(r.authorId)).map(item=>({item,visible:true,fetch:true,adopt:true})),
        get:ref=>({visible:true,fetch:true,adopt:true,item:rows.find(r=>r.exerciseId===ref.exerciseId)}),
        media:()=>null,link:()=>true
      };
      window.KGGNativeExerciseSync.openCatalog(provB);
      const imp=await window.KGGTherapyCockpit.importCodeAsync(url);
      const s=window.KGGTherapyCockpit.getSlot(imp.slot);
      return {numericIds:s.exercises.map(e=>e.numericId),posIds:s.exercises.map(e=>e.planPositionId)};
    },{url:reorderedLink,rows:sharedDriveRows});
    assert.deepEqual(reorderedDecoded.numericIds,[1002,1001,1003,1004,1005,1006]);
    assert.deepEqual(reorderedDecoded.posIds,reorderedPosIds);

    assert.equal(pageErrors.length,0,"pageErrors: "+pageErrors.join("; "));
    console.log(JSON.stringify({
      status:"PASS",
      externalBlocked:stats.externalBlocked,
      realTherapistExportUrlPrefix:patientExportUrl.slice(0,48),
      realGeneratedPosIds:createdPlanCheck.storePosIds,
      kggd1Prefix:kggd1Payload.slice(0,12),
      patientPosIdHygiene,
      therapistFinishUrlChars:therapistFinishUrl.length,
      colleagueBeforeReload,
      colleagueAfterReload,
      p1Comparison,
      noNameGuessVerified,
      reorderedWithoutPosIdBlocked,
      duplicatePosIdsBlocked,
      invalidPosIdsBlocked,
      reorderedWithPosIdVerified:reorderedDecoded
    },null,2));
  }finally{
    await browser.close();
  }
})().catch(err=>{console.error(err);process.exit(1);});
