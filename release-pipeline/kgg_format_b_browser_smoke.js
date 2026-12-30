#!/usr/bin/env node
"use strict";
const assert=require("node:assert/strict");
const path=require("node:path");
const {chromium}=require("playwright");
const NodeCodec=require("./kgg_format_b_codec");

(async()=>{
  const browser=await chromium.launch();
  try{
    const context=await browser.newContext({serviceWorkers:"block"});
    const page=await context.newPage();
    const appPath=path.resolve(__dirname,"../kgg-update/index.html");
    const appUrl="https://kayus24.github.io/kgg/kgg-update/index.html";
    let externalBlocked=0;
    await context.route("**/*",route=>{
      const url=route.request().url();
      if(url===appUrl||url.startsWith(appUrl+"?"))return route.fulfill({path:appPath,contentType:"text/html"});
      externalBlocked++;
      return route.abort();
    });
    const pageErrors=[];
    page.on("pageerror",err=>pageErrors.push(err.message));

    await page.goto(appUrl);
    await page.locator("#adminSecretsModal.open #closeAdminSecrets").click({timeout:5000});

    // 1. Test cross-device persistent numeric IDs in I-001 KGGNativeExerciseSync.openCatalog
    const i001Numeric=await page.evaluate(async()=>{
      const makeProv=(id)=>({syntheticOnly:true,identity:()=>id,name:()=>id,ownIds:()=>[],online:()=>false,list:()=>[]});
      const catA=window.KGGNativeExerciseSync.openCatalog(makeProv("therapist_a"));
      const catB=window.KGGNativeExerciseSync.openCatalog(makeProv("therapist_b"));
      const nA=await catA.assignNumericId("ex_shared_1",null,"dev_a");
      const nB=await catB.assignNumericId("ex_shared_2",null,"dev_b");
      const nA2=await catA.assignNumericId("ex_shared_1",null,"dev_a");
      const tomb=await catA.tombstoneNumericId("ex_shared_1");
      let reused=false;
      try{await catA.assignNumericId("ex_shared_1");}catch(e){reused=(e.message==="exercise_id_tombstoned");}
      return {nA,nB,nA2,tomb,reused,distinct:nA!==nB&&nA===nA2&&tomb===nA};
    });
    assert.equal(i001Numeric.distinct,true);
    assert.equal(i001Numeric.reused,true);

    // 2. Build a 6-exercise Format B plan with >8 sets (10 sets), duplicate exercise, pain 0 vs null
    const link=await page.evaluate(async()=>{
      const tc=window.KGGTherapyCockpit;
      const reg=tc.formatB.createNumericIdRegistry();
      const catalog=Array.from({length:6},(_,i)=>({
        exerciseId:"ex_"+(i+1),
        numericId:reg.assign("ex_"+(i+1)),
        syncRevision:{counter:1,deviceId:"dev_a"},
        displayName:"HTML Test Übung "+(i+1),
        sets:3,unit:"Wdh",loadUnit:"kg",metricUnit:"Wdh",measure:"wdh",side:"BI"
      }));
      window.__testCatalog=catalog;
      tc.setFormatBCatalogAdapter({isOnline:()=>true,readLocal:async()=>window.__testCatalog,refresh:async()=>true});

      const tenPrev=Array.from({length:10},(_,s)=>[String(10+s),"12"]);
      const tenToday=Array.from({length:10},(_,s)=>[String(12.5+s*0.5),s===2?"":"10"]);
      const plan={
        planId:"syn-html-ui-6",
        date:"2026-12-17",
        notes:"UI Export/Reload Test Notiz",
        notesManual:true,
        exercises:[
          {exerciseId:"ex_1",planPositionId:"p1",sets:10,side:"BI",pain:0,
           setStates:["performed","performed","skipped","confirmed","performed","performed","performed","performed","performed","confirmed"],
           previous:tenPrev,today:tenToday},
          {exerciseId:"ex_1",planPositionId:"p2",sets:3,side:"LR",pain:null,
           setStates:["performed","performed","performed"],
           previous:[["15","10"],["15","10"],["15","10"]],today:[["15","10"],["15","10"],["15","10"]]},
          {exerciseId:"ex_2",planPositionId:"p3",sets:3,side:"BI",previous:[["20","10"],["20","10"],["20","10"]],today:[["20","10"],["20","10"],["20","10"]]},
          {exerciseId:"ex_3",planPositionId:"p4",sets:3,side:"BI",previous:[["25","10"],["25","10"],["25","10"]],today:[["25","10"],["25","10"],["25","10"]]},
          {exerciseId:"ex_4",planPositionId:"p5",sets:3,side:"BI",previous:[["30","10"],["30","10"],["30","10"]],today:[["30","10"],["30","10"],["30","10"]]},
          {exerciseId:"ex_5",planPositionId:"p6",sets:3,side:"BI",previous:[["35","10"],["35","10"],["35","10"]],today:[["35","10"],["35","10"],["35","10"]]}
        ]
      };
      return tc.makeFormatBLink(plan,catalog,"https://kayus24.github.io/kgg/kgg-update/index.html",{mode:"numeric"});
    });

    // 3b. Identical-fixture byte/char comparison: Node Codec vs Browser UI-Link
    const identicalFixtureAnalysis=await page.evaluate(async()=>{
      const tc=window.KGGTherapyCockpit;
      const cat=window.__testCatalog;
      const base="https://kayus24.github.io/kgg/kgg-update/index.html";
      const out={};
      for(const mode of ["same","partial","dense"]){
        const p={
          planId:"syn-ident-"+mode,date:"2026-12-17",
          notes:mode==="dense"?"Synthetische Notiz":"",notesManual:mode==="dense",editedAt:mode==="dense"?1797500001:0,
          exercises:cat.map((c,i)=>({
            exerciseId:c.exerciseId,planPositionId:"p_"+i,sets:3,side:"BI",pain:i%2===0?0:null,
            setStates:["performed","performed","performed"],
            previous:[["10","12"],["10","12"],["10","12"]],
            today:mode==="same"?[["10","12"],["10","12"],["10","12"]]:mode==="partial"?[["12.5","12"],["10","12"],["10","12"]]:[["12.5","12"],["15","10"],["17.5","8"]],
            manual:mode==="dense"?[[true,false],[false,true],[false,false]]:undefined
          }))
        };
        const code=await tc.formatB.encodeAsync(p,cat,{mode:"numeric"});
        const uiUrl=await tc.makeFormatBLink(p,cat,base,{mode:"numeric"});
        out[mode]={codeChars:code.length,uiUrlChars:uiUrl.length,urlParamOverhead:uiUrl.length-base.length-code.length,plan:p};
      }
      return out;
    });
    for(const mode of ["same","partial","dense"]){
      const nodeCode=await NodeCodec.encodeAsync(identicalFixtureAnalysis[mode].plan,
        Array.from({length:6},(_,i)=>({exerciseId:"ex_"+(i+1),numericId:i+1,syncRevision:{counter:1,deviceId:"dev_a"},displayName:"HTML Test Übung "+(i+1),sets:3,unit:"Wdh",loadUnit:"kg",metricUnit:"Wdh",measure:"wdh",side:"BI"})),
        {mode:"numeric"});
      const nodeUrl=NodeCodec.makeUrl(nodeCode,"https://kayus24.github.io/kgg/kgg-update/index.html");
      assert.equal(nodeCode.length,identicalFixtureAnalysis[mode].codeChars);
      assert.equal(nodeUrl.length,identicalFixtureAnalysis[mode].uiUrlChars);
      delete identicalFixtureAnalysis[mode].plan;
    }

    // 3. Regular UI Import: open Cockpit -> + Cockpit-Link -> paste URL -> Slot laden
    await page.evaluate(()=>window.KGGTherapyCockpit.open());
    await page.click('[data-tc-action="import-open"]');
    await page.fill("#kggTherapyCockpitImportInput",link);
    await page.click('[data-tc-action="import-submit"]');
    await page.waitForSelector(".kgg-tc-card[data-tc-card='0']");

    // Edit set 10 (S10, index 9) directly in the UI inputs
    await page.fill('input[data-tc-fb-set="9"][data-tc-fb-field="0"]',"22.5");
    await page.fill('input[data-tc-fb-set="9"][data-tc-fb-field="1"]',"14");

    const beforeReload=await page.evaluate(()=>{
      const slot=window.KGGTherapyCockpit.getSlot(0);
      const extraRows=document.querySelectorAll("[data-tc-formatb-extra] .kgg-tc-set-row").length;
      return {
        count:slot.exercises.length,
        sets0:slot.exercises[0].sets,
        today9:slot.exercises[0].today[9],
        pos0:slot.exercises[0].planPositionId,
        pos1:slot.exercises[1].planPositionId,
        pain0:slot.exercises[0].pain,
        pain1:slot.exercises[1].pain,
        extraRows
      };
    });
    assert.equal(beforeReload.count,6);
    assert.equal(beforeReload.sets0,10);
    assert.deepEqual(beforeReload.today9,["22.5","14"]);
    assert.equal(beforeReload.pos0,"p1");
    assert.equal(beforeReload.pos1,"p2");
    assert.strictEqual(beforeReload.pain0,0);
    assert.strictEqual(beforeReload.pain1,null);
    assert.equal(beforeReload.extraRows,2);

    // 4. Neustart (full page.reload) -> verify persisted Format B slot & >8 sets survive
    await page.reload();
    await page.locator("#adminSecretsModal.open #closeAdminSecrets").click({timeout:5000});
    await page.evaluate(()=>window.KGGTherapyCockpit.open());
    await page.waitForSelector(".kgg-tc-card[data-tc-card='0']");
    const afterReload=await page.evaluate(()=>{
      const slot=window.KGGTherapyCockpit.getSlot(0);
      const extraRows=document.querySelectorAll("[data-tc-formatb-extra] .kgg-tc-set-row").length;
      return {
        format:slot.format,
        count:slot.exercises.length,
        sets0:slot.exercises[0].sets,
        today9:slot.exercises[0].today[9],
        pos0:slot.exercises[0].planPositionId,
        pain0:slot.exercises[0].pain,
        pain1:slot.exercises[1].pain,
        extraRows
      };
    });
    assert.equal(afterReload.format,"B");
    assert.equal(afterReload.count,6);
    assert.equal(afterReload.sets0,10);
    assert.deepEqual(afterReload.today9,["22.5","14"]);
    assert.strictEqual(afterReload.pain0,0);
    assert.strictEqual(afterReload.pain1,null);
    assert.equal(afterReload.extraRows,2);

    // 5. Umsortierung (reverse exercise order) -> planPositionId keeps metadata attached to right exercise
    const afterReorder=await page.evaluate(()=>{
      const tc=window.KGGTherapyCockpit;
      const s=tc.getSlot(0);
      const reversed=s.exercises.slice().reverse();
      const updated=tc.updateSlot(0,{exercises:reversed},"reorder");
      const last=updated.exercises[updated.exercises.length-1];
      const secondLast=updated.exercises[updated.exercises.length-2];
      return {
        lastPos:last.planPositionId,
        lastSets:last.sets,
        lastPain:last.pain,
        secondLastPos:secondLast.planPositionId,
        secondLastPain:secondLast.pain
      };
    });
    assert.equal(afterReorder.lastPos,"p1");
    assert.equal(afterReorder.lastSets,10);
    assert.strictEqual(afterReorder.lastPain,0);
    assert.equal(afterReorder.secondLastPos,"p2");
    assert.strictEqual(afterReorder.secondLastPain,null);

    // 6. Regular UI Export via "Plan fertig" button -> verify Format B link & lossless 10-set roundtrip
    await page.evaluate(()=>{
      const tc=window.KGGTherapyCockpit;
      const reg=tc.formatB.createNumericIdRegistry();
      window.__testCatalog=Array.from({length:6},(_,i)=>({
        exerciseId:"ex_"+(i+1),numericId:reg.assign("ex_"+(i+1)),
        syncRevision:{counter:1,deviceId:"dev_a"},displayName:"HTML Test Übung "+(i+1),
        sets:3,unit:"Wdh",loadUnit:"kg",metricUnit:"Wdh",measure:"wdh",side:"BI"
      }));
      tc.setFormatBCatalogAdapter({isOnline:()=>true,readLocal:async()=>window.__testCatalog,refresh:async()=>true});
    });
    await page.click('[data-tc-action="finish"][data-tc-slot="0"]');
    await page.waitForSelector("#kggTherapyCockpitOutputModal:not([hidden])");
    const exported=await page.evaluate(async()=>{
      const text=document.getElementById("kggTherapyCockpitOutput").value;
      const match=text.match(/https:\/\/[^\s]+cockpit=KGGB1(?:%3A|:)z[A-Za-z0-9_-]+/);
      if(!match)throw new Error("missing_exported_formatb_link");
      const dec=await window.KGGTherapyCockpit.decodeFormatB(match[0],window.__testCatalog);
      const last=dec.exercises[dec.exercises.length-1];
      return {
        urlChars:match[0].length,
        hasS10:text.includes("S10: 22.5 kg / 14 Wdh"),
        count:dec.exercises.length,
        lastPos:last.planPositionId,
        lastSets:last.sets,
        lastToday9:last.today[9],
        lastPain:last.pain
      };
    });
    assert.equal(exported.hasS10,true);
    assert.equal(exported.count,6);
    assert.equal(exported.lastPos,"p1");
    assert.equal(exported.lastSets,10);
    assert.deepEqual(exported.lastToday9,["22.5","14"]);
    assert.strictEqual(exported.lastPain,0);

    // 6b. Re-import exported URL via UI and verify edited S10 survives full roundtrip
    const exportedUrl=await page.evaluate(()=>document.getElementById("kggTherapyCockpitOutput").value.match(/https:\/\/[^\s]+/)[0]);
    await page.click('[data-tc-action="output-close"]');
    await page.evaluate(()=>window.KGGTherapyCockpit.open());
    await page.click('[data-tc-action="import-open"]');
    await page.fill("#kggTherapyCockpitImportInput",exportedUrl);
    await page.click('[data-tc-action="import-submit"]');
    await page.waitForSelector(".kgg-tc-card[data-tc-card='0']");
    const reimportedS10=await page.evaluate(()=>window.KGGTherapyCockpit.getSlot(0).exercises.find(e=>e.planPositionId==="p1").today[9]);
    assert.deepEqual(reimportedS10,["22.5","14"]);

    // 7. Missing catalog entry: offline fails closed, online single refresh succeeds
    const missingCheck=await page.evaluate(async(url)=>{
      const tc=window.KGGTherapyCockpit;
      const partial=window.__testCatalog.slice(1);
      tc.setFormatBCatalogAdapter({isOnline:()=>false,readLocal:async()=>partial,refresh:async()=>{throw new Error("must_not_call");}});
      let offlineErr="";
      try{await tc.importCodeAsync(url);}
      catch(e){offlineErr=e.code||e.message;}
      let pulls=0,store=partial.slice();
      tc.setFormatBCatalogAdapter({
        isOnline:()=>true,
        readLocal:async()=>store,
        refresh:async reason=>{pulls++;store=window.__testCatalog.slice();return reason==="cockpit_missing_exercise";}
      });
      const ok=await tc.importCodeAsync(url);
      return {offlineErr,pulls,slotCount:tc.getSlot(ok.slot).exercises.length};
    },exportedUrl);
    assert.equal(missingCheck.offlineErr,"offline");
    assert.equal(missingCheck.pulls,1);
    assert.equal(missingCheck.slotCount,6);

    // 8. Two isolated Chromium browser profiles (offline cross-device IDs, forced collision, tombstones, wrong mapping fail-closed)
    const contextB=await browser.newContext({serviceWorkers:"block"});
    try{
      const pageB=await contextB.newPage();
      await contextB.route("**/*",route=>{
        const url=route.request().url();
        if(url===appUrl||url.startsWith(appUrl+"?"))return route.fulfill({path:appPath,contentType:"text/html"});
        externalBlocked++;
        return route.abort();
      });
      await pageB.goto(appUrl);
    await pageB.locator("#adminSecretsModal.open #closeAdminSecrets").click({timeout:5000});
      const twoProfile=await pageB.evaluate(async(url)=>{
        const tc=window.KGGTherapyCockpit;
        const provB={syntheticOnly:true,identity:()=>"therapist_b",name:()=>"therapist_b",ownIds:()=>[],online:()=>true,list:()=>[]};
        const catB=window.KGGNativeExerciseSync.openCatalog(provB);
        const nB1=await catB.assignNumericId("ex_offline_new",null,"dev_b");
        const nB2=await catB.assignNumericId("ex_offline_2",null,"dev_b");
        let collisionRejected=false;
        try{await catB.assignNumericId("ex_offline_3",nB1,"dev_b");}catch(e){collisionRejected=(e.message==="numeric_id_collision");}
        await catB.tombstoneNumericId("ex_offline_new");
        let tombRejected=false;
        try{await catB.assignNumericId("ex_offline_4",nB1,"dev_b");}catch(e){tombRejected=(e.message==="numeric_id_collision");}
        // Wrong numeric ID mapping in Profile B must fail closed (basis_mismatch)
        const swappedCatalog=Array.from({length:6},(_,i)=>({
          exerciseId:"ex_"+(i+1),numericId:i===0?2:(i===1?1:i+1),
          syncRevision:{counter:1,deviceId:"dev_a"},displayName:"HTML Test Übung "+(i+1),
          sets:3,unit:"Wdh",loadUnit:"kg",metricUnit:"Wdh",measure:"wdh",side:"BI"
        }));
        let swappedRejected=false;
        try{await tc.decodeFormatB(url,swappedCatalog);}catch(e){swappedRejected=(e.code==="basis_mismatch");}
        return {nB1,nB2,collisionRejected,tombRejected,swappedRejected};
      },exportedUrl);
      assert.notEqual(twoProfile.nB1,i001Numeric.nA);
      assert.equal(twoProfile.collisionRejected,true);
      assert.equal(twoProfile.tombRejected,true);
      assert.equal(twoProfile.swappedRejected,true);

      assert.equal(pageErrors.length,0,"pageErrors: "+pageErrors.join("; "));
      console.log(JSON.stringify({
        status:"PASS",
        browser:"chromium",
        externalBlocked,
        identicalFixtureAnalysis,
        i001Numeric,
        beforeReload,
        afterReload,
        afterReorder,
        exported,
        reimportedS10,
        missingCheck,
        twoProfile
      },null,2));
    }finally{
      await contextB.close();
    }
  }finally{
    await browser.close();
  }
})().catch(err=>{console.error(err);process.exit(1);});
