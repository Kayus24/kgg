    const setStates=Array.from({length:sets},(_,i)=>cleanSetState(ex.setStates?.[i],today[i]));
    const pain=cleanPain(ex.pain);
    let setPain=null;
    if(Array.isArray(ex.setPain)){
      if(ex.setPain.length!==sets)throw fail("set_structure_invalid");
      setPain=ex.setPain.map(cleanPain);
    }

    const manual=Array.from({length:sets},(_,i)=>[Boolean(ex.manual?.[i]?.[0]),Boolean(ex.manual?.[i]?.[1])]);
    const manualFields=Array.isArray(ex.manualFields)?ex.manualFields.filter(f=>MANUAL_FIELDS.includes(f)):[];
    if(Array.isArray(ex.manualFields)&&manualFields.length!==ex.manualFields.length)throw fail("manual_fields_invalid");

    const sideValues=ex.sideValues&&typeof ex.sideValues==="object"?{
      L:Array.isArray(ex.sideValues.L)?ex.sideValues.L.map(p=>[cleanValue(p[0]),cleanValue(p[1])]):null,
      R:Array.isArray(ex.sideValues.R)?ex.sideValues.R.map(p=>[cleanValue(p[0]),cleanValue(p[1])]):null
    }:null;

    return {
      catalogEntry,planPositionId,sets,side,previous,today,setStates,pain,setPain,
      manual,manualFields,sideValues,overrides:extractOverrides(ex,catalogEntry)
    };
  }

  function encodeCore(plan,catalogEntries,options,basisDigest){
    if(!window.fflate||typeof window.fflate.deflateSync!=="function")throw fail("compression_unavailable");
    const mode=(options&&options.mode)==="string"?"string":"numeric";
    const items=plan?.exercises;
    if(!Array.isArray(items)||items.length<1||items.length>MAX_EXERCISES)throw fail("exercise_count_invalid");

    const index=indexCatalog(catalogEntries);
    const seenPos=new Set();
    const rows=items.map((ex,idx)=>{
      const row=normalizeExerciseForEncode(ex,index,idx,mode);
      if(seenPos.has(row.planPositionId))throw fail("duplicate_plan_position_id");
      seenPos.add(row.planPositionId);
      return row;
    });

    const planId=String(plan.planId||plan.id||"").trim();
    if(planId.length>100)throw fail("plan_id_invalid");
    const date=String(plan.date||"").slice(0,10);
    if(!VALID_DATE_RE.test(date))throw fail("date_invalid");
    const notes=String(plan.notes||"").replace(/\u0000/g,"").slice(0,2000);
    const notesManual=Boolean(plan.notesManual);
    const editedAt=Number(plan.editedAt||0);
    if(!Number.isFinite(editedAt)||editedAt<0)throw fail("edited_at_invalid");
    const removedIds=Array.isArray(plan.removedIds)?plan.removedIds.map(x=>validateId(x)).slice(0,MAX_EXERCISES):[];

    const w=new BW();
    w.put(FORMAT_VERSION,4);
    w.put(mode==="numeric"?1:0,1);
    w.put(notes.length>0||notesManual?1:0,1);
    w.put(removedIds.length>0?1:0,1);
    w.put(editedAt>0?1:0,1);

    w.str(planId);
    w.str(date);
    if(notes.length>0||notesManual){w.str(notes);w.put(notesManual?1:0,1);}
    if(removedIds.length>0){w.u(removedIds.length);for(const r of removedIds)w.str(r);}
    if(editedAt>0)w.u(Math.round(editedAt));

    w.raw(basisDigest);
    w.u(rows.length);

    for(const r of rows){
      if(mode==="numeric")w.u(r.catalogEntry.numericId);
      else w.str(r.catalogEntry.exerciseId);
      w.str(r.planPositionId);
      w.u(r.sets);
      w.put(SIDES.indexOf(r.side),2);
      if(r.pain===null){w.put(0,1);}else{w.put(1,1);w.put(r.pain,4);}
      if(r.setPain===null){w.put(0,1);}else{
        w.put(1,1);
        for(let i=0;i<r.sets;i++){
          if(r.setPain[i]===null)w.put(0,1);else{w.put(1,1);w.put(r.setPain[i],4);}
        }
      }
      for(let i=0;i<r.sets;i++)w.put(SET_STATES.indexOf(r.setStates[i]),2);
      const samePrevToday=JSON.stringify(r.previous)===JSON.stringify(r.today);
      w.put(samePrevToday?1:0,1);
      for(let i=0;i<r.sets;i++){w.str(r.previous[i][0]);w.str(r.previous[i][1]);}
      if(!samePrevToday){for(let i=0;i<r.sets;i++){w.str(r.today[i][0]);w.str(r.today[i][1]);}}
      const hasManual=r.manual.some(p=>p[0]||p[1]);
      w.put(hasManual?1:0,1);
      if(hasManual){for(let i=0;i<r.sets;i++){w.put(r.manual[i][0]?1:0,1);w.put(r.manual[i][1]?1:0,1);}}
      w.u(r.manualFields.length);
      for(const f of r.manualFields)w.put(MANUAL_FIELDS.indexOf(f),5);
      const hasSideValues=Boolean(r.sideValues&&(r.sideValues.L||r.sideValues.R));
      w.put(hasSideValues?1:0,1);
      if(hasSideValues)w.str(JSON.stringify(r.sideValues));
      const overrideKeys=Object.keys(r.overrides);
      w.u(overrideKeys.length);
      if(overrideKeys.length>0)w.str(JSON.stringify(r.overrides));
    }
    return w.finish();
  }

  async function encodeAsync(plan,catalogEntries,options){
    const index=indexCatalog(catalogEntries);
    const mode=(options&&options.mode)==="string"?"string":"numeric";
    const items=plan?.exercises;
    if(!Array.isArray(items)||items.length<1||items.length>MAX_EXERCISES)throw fail("exercise_count_invalid");
    const selectedEntries=items.map((ex,i)=>normalizeExerciseForEncode(ex,index,i,mode).catalogEntry);
    const basisDigest=await computeSelectedBasisAsync(selectedEntries);
    const bodyBytes=encodeCore(plan,catalogEntries,options,basisDigest);
    const integrity=(await sha256Async(bodyBytes)).subarray(0,8);
    const full=new Uint8Array(bodyBytes.length+8);
    full.set(bodyBytes,0);full.set(integrity,bodyBytes.length);
    if(full.length>MAX_PAYLOAD_BYTES)throw fail("link_too_large");
    const code=PREFIX+b64UrlEncode(window.fflate.deflateSync(full,{level:6}));
    if(code.length>MAX_CODE_CHARS)throw fail("link_too_large");
    return code;
  }

  function extractCode(input){
    const text=String(input||"").trim();
    if(text.startsWith(PREFIX))return text;
    if(/^https?:\/\//i.test(text)){
      try{
        const u=new URL(text,window.location.href);
        const c=u.searchParams.get("cockpit")||u.searchParams.get("kggtc");
        if(c&&c.startsWith(PREFIX))return c;
        const h=String(u.hash||"").replace(/^#/,"");
        if(h.startsWith(PREFIX))return h;
      }catch(_){}
    }
    throw fail("invalid_format");
  }

  function isFormatB(input){
    try{extractCode(input);return true;}catch(_){return false;}
  }

  function parsePayloadAndBody(codeOrUrl){
    if(!window.fflate||typeof window.fflate.inflateSync!=="function")throw fail("compression_unavailable");
    const code=extractCode(codeOrUrl);
    if(code.length>MAX_CODE_CHARS)throw fail("invalid_format");
    const compressed=b64UrlDecode(code.slice(PREFIX.length));
    let full;
    try{
      full=window.fflate.inflateSync(compressed,{out:new Uint8Array(MAX_PAYLOAD_BYTES+1)});
    }catch(_){throw fail("invalid_payload");}
    if(full.length<9||full.length>MAX_PAYLOAD_BYTES)throw fail("invalid_payload");
    return {bodyBytes:full.subarray(0,full.length-8),integrity:full.subarray(full.length-8)};
  }

  function decodeBody(bodyBytes,catalogEntries){
    const r=new BR(bodyBytes);
    if(r.get(4)!==FORMAT_VERSION)throw fail("unsupported_version");
    const numeric=r.get(1)===1,hasNotes=r.get(1)===1,hasRemoved=r.get(1)===1,hasEditedAt=r.get(1)===1;
    const planId=r.str(),date=r.str();
    if(!VALID_DATE_RE.test(date))throw fail("invalid_payload");
    const notes=hasNotes?r.str():"",notesManual=hasNotes?r.get(1)===1:false,removedIds=[];
    if(hasRemoved){
      const rc=r.u();if(rc>MAX_EXERCISES)throw fail("invalid_payload");
      for(let i=0;i<rc;i++)removedIds.push(validateId(r.str()));
    }
    const editedAt=hasEditedAt?r.u():0;
    const basisDigest=r.raw(16),count=r.u();
    if(count<1||count>MAX_EXERCISES)throw fail("exercise_count_invalid");
    const index=indexCatalog(catalogEntries),seenPos=new Set(),selectedEntries=[],decodedRows=[];

    for(let idx=0;idx<count;idx++){
      const catalogEntry=numeric?(index.byNumeric.get(r.u())||null):(index.byExercise.get(validateId(r.str()))||null);
      if(!catalogEntry)throw fail("missing_entry");
      selectedEntries.push(catalogEntry);
      const planPositionId=validateId(r.str(),"invalid_plan_position_id");
      if(seenPos.has(planPositionId))throw fail("duplicate_plan_position_id");
      seenPos.add(planPositionId);
      const sets=r.u();if(sets<1||sets>MAX_SETS)throw fail("set_structure_invalid");
      const side=SIDES[r.get(2)];if(!side)throw fail("set_structure_invalid");
      const pain=r.get(1)===1?r.get(4):null;if(pain!==null&&pain>10)throw fail("invalid_pain");
      let setPain=null;
      if(r.get(1)===1){
        setPain=[];
        for(let i=0;i<sets;i++){const p=r.get(1)===1?r.get(4):null;if(p!==null&&p>10)throw fail("invalid_pain");setPain.push(p);}
      }
      const setStates=[];
      for(let i=0;i<sets;i++){const st=SET_STATES[r.get(2)];if(!st)throw fail("invalid_set_state");setStates.push(st);}
      const samePrevToday=r.get(1)===1,previous=[];
      for(let i=0;i<sets;i++)previous.push([cleanValue(r.str()),cleanValue(r.str())]);
      const today=samePrevToday?previous.map(p=>p.slice()):[];
      if(!samePrevToday)for(let i=0;i<sets;i++)today.push([cleanValue(r.str()),cleanValue(r.str())]);
      const hasManual=r.get(1)===1,manual=[];
      for(let i=0;i<sets;i++)manual.push(hasManual?[r.get(1)===1,r.get(1)===1]:[false,false]);
      const mfCount=r.u();if(mfCount>MANUAL_FIELDS.length)throw fail("manual_fields_invalid");
      const manualFields=[];
      for(let i=0;i<mfCount;i++){const f=MANUAL_FIELDS[r.get(5)];if(!f)throw fail("manual_fields_invalid");manualFields.push(f);}
      let sideValues=null;if(r.get(1)===1)sideValues=JSON.parse(r.str());
      const ovCount=r.u(),overrides={};
      if(ovCount>0){
        const rawOv=JSON.parse(r.str());
        if(!rawOv||typeof rawOv!=="object"||Array.isArray(rawOv))throw fail("invalid_overrides");
        for(const k of Object.keys(rawOv)){if(!OVERRIDE_FIELDS.includes(k))throw fail("unknown_override");overrides[k]=rawOv[k];}
      }
      decodedRows.push({
        ...catalogEntry,...overrides,
        name:overrides.name||catalogEntry.displayName,
        id:catalogEntry.cockpitId||undefined,
        exerciseId:catalogEntry.exerciseId,
        numericId:catalogEntry.numericId,
        syncRevision:catalogEntry.syncRevision,
        planPositionId,sets,
        baseSets:catalogEntry.sets,
        extraSets:Math.max(0,sets-catalogEntry.sets),
        side,previous,today,setStates,pain,
        ...(setPain!==null?{setPain}:{}),
        manual,manualFields,
        ...(sideValues!==null?{sideValues}:{})
      });
    }
    r.end();
    return {
      plan:{format:"B",version:FORMAT_VERSION,planId,name:"Plan ohne Patientendaten",date,notes,notesManual,editedAt,removedIds,exercises:decodedRows},
      selectedEntries,basisDigest
    };
  }

  async function decodeAsync(codeOrUrl,catalogEntries){
    const {bodyBytes,integrity}=parsePayloadAndBody(codeOrUrl);
    if(!bytesEqual((await sha256Async(bodyBytes)).subarray(0,8),integrity))throw fail("integrity_failed");
    const {plan,selectedEntries,basisDigest}=decodeBody(bodyBytes,catalogEntries);
    if(!bytesEqual(await computeSelectedBasisAsync(selectedEntries),basisDigest))throw fail("basis_mismatch");
    return plan;
  }

  async function decodeWithCatalog(codeOrUrl,catalogAdapter){
    if(!catalogAdapter||typeof catalogAdapter.readLocal!=="function")throw fail("catalog_adapter_missing");
    const localEntries=await catalogAdapter.readLocal();
    let initialError;
    try{return await decodeAsync(codeOrUrl,localEntries);}
    catch(err){
      if(!["missing_entry","basis_mismatch"].includes(err.code||err.message))throw err;
      initialError=err;
    }
    if(typeof catalogAdapter.isOnline==="function"&&catalogAdapter.isOnline()!==true)throw fail("offline");
    if(typeof catalogAdapter.refresh!=="function")throw initialError;
    const refreshed=await catalogAdapter.refresh("cockpit_missing_exercise");
    if(refreshed===false)throw fail("catalog_refresh_unavailable");
    return decodeAsync(codeOrUrl,await catalogAdapter.readLocal());
  }

  function makeUrl(code,base){
    const url=new URL(base||"https://kayus24.github.io/kgg/kgg-update/index.html");
    if(url.protocol!=="http:"&&url.protocol!=="https:")throw fail("link_base_invalid");
    url.searchParams.set("cockpit",code);
    url.hash="";
    return url.toString();
  }

  const codec=Object.freeze({
    PREFIX,FORMAT_VERSION,MAX_CODE_CHARS,MAX_PAYLOAD_BYTES,MAX_EXERCISES,MAX_SETS,
    createNumericIdRegistry,computeSelectedBasisAsync,
    encodeAsync,decodeAsync,decodeWithCatalog,makeUrl,extractCode,isFormatB
  });
  window.KGGFormatBCodec=codec;

  // Bind onto KGGTherapyCockpit (Beta) without altering Format A (KGGTC1)
  let customAdapter=null;
  function defaultCatalogAdapter(){
    const getCat=()=>{
      const ns=window.KGGNativeExerciseSync;
      return ns&&typeof ns.getActiveCatalog==="function"?ns.getActiveCatalog():null;
    };
    return {
      isOnline:()=>{
        const cat=getCat();
        if(cat&&typeof cat.isOnline==="function")return cat.isOnline();
        return typeof navigator!=="undefined"?navigator.onLine!==false:true;
      },
      readLocal:async()=>{
        const cat=getCat();
        if(!cat||typeof cat.exportFormatBCatalog!=="function")throw fail("catalog_provider_unverified");
        return cat.exportFormatBCatalog();
      },
      refresh:async reason=>{
        const cat=getCat();
        if(!cat||typeof cat.refreshForCockpit!=="function")return false;
        return (await cat.refreshForCockpit(reason))===true;
      }
    };
  }

  const STORAGE_KEY="kgg_cockpit_format_b_slots_v1";
  function readStoredPlans(){
    try{
      const raw=window.localStorage&&window.localStorage.getItem(STORAGE_KEY);
      const parsed=raw?JSON.parse(raw):null;
      return parsed&&typeof parsed==="object"&&!Array.isArray(parsed)?parsed:{};
    }catch(_){return {};}
  }
  function writeStoredPlans(map){
    try{if(window.localStorage)window.localStorage.setItem(STORAGE_KEY,JSON.stringify(map));}catch(_){}
  }
  function persistPlan(plan,cockpitIdByPos){
    const all=readStoredPlans();
    const byPositionId={};
    const posByCockpitId={};
    const posByName={};
    plan.exercises.forEach((ex,idx)=>{
      const posId=ex.planPositionId||("pos_"+idx);
      const cid=cockpitIdByPos[posId]||null;
      if(cid)posByCockpitId[cid]=posId;
      if(ex._cockpitName)posByName[ex._cockpitName]=posId;
      byPositionId[posId]={
        exerciseId:ex.exerciseId,
        numericId:ex.numericId,
        syncRevision:ex.syncRevision,
        planPositionId:posId,
        name:ex.name||ex.displayName,
        sets:ex.sets,
        baseSets:ex.baseSets,
        extraSets:ex.extraSets,
        side:ex.side,
        previous:ex.previous,
        today:ex.today,
        setStates:ex.setStates,
        pain:ex.pain,
        ...(ex.setPain!==undefined?{setPain:ex.setPain}:{}),
        manual:ex.manual,
        manualFields:ex.manualFields,
        ...(ex.sideValues!==undefined?{sideValues:ex.sideValues}:{})
      };
    });
    all[plan.planId]={
      planId:plan.planId,date:plan.date,notes:plan.notes||"",notesManual:!!plan.notesManual,
      editedAt:plan.editedAt||Date.now(),removedIds:plan.removedIds||[],
      byPositionId,posByCockpitId,posByName,
      positionOrder:plan.exercises.map((ex,idx)=>ex.planPositionId||("pos_"+idx))
    };
    writeStoredPlans(all);
  }
  function deleteStoredPlan(planId){
    const all=readStoredPlans();
    if(Object.prototype.hasOwnProperty.call(all,planId)){delete all[planId];writeStoredPlans(all);}
  }
  function resolvePosIdForExercise(stored,ex){
    if(!stored||!ex)return null;
    if(ex.planPositionId&&stored.byPositionId[ex.planPositionId])return ex.planPositionId;
    if(ex.id&&stored.posByCockpitId&&stored.posByCockpitId[ex.id])return stored.posByCockpitId[ex.id];
    if(ex.name&&stored.posByName&&stored.posByName[ex.name])return stored.posByName[ex.name];
    return null;
  }

  const api=window.KGGTherapyCockpit;
  if(api){
    const origImportCodeAsync=api.importCodeAsync;
    const origGetSlot=api.getSlot;
    const origUpdateSlot=api.updateSlot;
    const origRemove=api.remove;
    api.formatB=codec;
    api.isFormatB=isFormatB;
    api.encodeFormatB=encodeAsync;
    api.decodeFormatB=decodeAsync;
    api.decodeFormatBWithCatalog=(codeOrUrl,adapter)=>decodeWithCatalog(codeOrUrl,adapter||customAdapter||defaultCatalogAdapter());
    api.makeFormatBLink=async(plan,catalogEntries,base,options)=>makeUrl(await encodeAsync(plan,catalogEntries,options),base);
    api.setFormatBCatalogAdapter=adapter=>{customAdapter=adapter||null;};

    function buildCockpitProjection(plan){
      const counts=new Map();
      plan.exercises.forEach(ex=>{
        const base=ex.name||ex.displayName;
        counts.set(base,(counts.get(base)||0)+1);
      });
      const cockpitIdByPos={};
      const cockpitExercises=plan.exercises.map((ex,idx)=>{
        const posId=ex.planPositionId||("pos_"+idx);
        const base=ex.name||ex.displayName;
        const cname=counts.get(base)>1?(base+" ("+posId+")"):base;
        ex._cockpitName=cname;
        // Projection for v082 internal slot engine only; Format B full sets (up to 16) are preserved in STORAGE_KEY
        const projSets=Math.min(8,ex.sets);
        return {
          ...ex,
          name:cname,
          sets:projSets,
          previous:ex.previous.slice(0,projSets),
          today:ex.today.slice(0,projSets),
          manual:ex.manual?ex.manual.slice(0,projSets):undefined
        };
      });
      return {cockpitPlan:{...plan,exercises:cockpitExercises},cockpitIdByPos};
    }

    function syncExtraSetDom(){
      const board=document.getElementById("kggTherapyCockpitBoard");
      if(!board)return;
      const storedAll=readStoredPlans();
      const state=api.getState();
      (state.slots||[]).forEach(slotMeta=>{
        if(!slotMeta||!storedAll[slotMeta.planId])return;
        const slot=api.getSlot(slotMeta.slot);
        if(!slot)return;
        const card=board.querySelector('.kgg-tc-card[data-tc-card="'+slotMeta.slot+'"]');
        if(!card)return;
        slot.exercises.forEach((ex,exIdx)=>{
          if(ex.sets<=8)return;
          const setsHost=card.querySelectorAll(".kgg-tc-exercise")[exIdx];
          if(!setsHost||setsHost.querySelector("[data-tc-formatb-extra]"))return;
          const extraWrap=document.createElement("div");
          extraWrap.setAttribute("data-tc-formatb-extra","1");
          extraWrap.className="kgg-tc-extra-sets";
          for(let s=8;s<ex.sets;s++){
            const row=document.createElement("div");
            row.className="kgg-tc-set-row";
            const pair=ex.today[s]||["",""];
            const lbl=document.createElement("span");
            lbl.textContent="S"+(s+1)+": ";
            const inLoad=document.createElement("input");
            inLoad.type="text";
            inLoad.inputMode="decimal";
            inLoad.value=pair[0]||"";
            inLoad.setAttribute("aria-label","Satz "+(s+1)+" "+(ex.loadUnit||"kg"));
            inLoad.setAttribute("data-tc-fb-slot",String(slotMeta.slot));
            inLoad.setAttribute("data-tc-fb-pos",String(ex.planPositionId));
            inLoad.setAttribute("data-tc-fb-set",String(s));
            inLoad.setAttribute("data-tc-fb-field","0");
            const inMetric=document.createElement("input");
            inMetric.type="text";
            inMetric.inputMode="decimal";
            inMetric.value=pair[1]||"";
            inMetric.setAttribute("aria-label","Satz "+(s+1)+" "+(ex.metricUnit||"Wdh"));
            inMetric.setAttribute("data-tc-fb-slot",String(slotMeta.slot));
            inMetric.setAttribute("data-tc-fb-pos",String(ex.planPositionId));
            inMetric.setAttribute("data-tc-fb-set",String(s));
            inMetric.setAttribute("data-tc-fb-field","1");
            row.appendChild(lbl);
            row.appendChild(inLoad);
            row.appendChild(document.createTextNode(" / "));
            row.appendChild(inMetric);
            extraWrap.appendChild(row);
          }
          setsHost.appendChild(extraWrap);
        });
      });
    }

    function importFormatBPlanIntoCockpit(plan){
      const {cockpitPlan,cockpitIdByPos}=buildCockpitProjection(plan);
      const imported=api.importPatientPlan(cockpitPlan);
      const slotSnap=origGetSlot.call(api,imported.slot);
      if(slotSnap&&Array.isArray(slotSnap.exercises)){
        slotSnap.exercises.forEach((sex,i)=>{
          const posId=plan.exercises[i]?.planPositionId||("pos_"+i);
          if(sex.id)cockpitIdByPos[posId]=sex.id;
        });
      }
      persistPlan(plan,cockpitIdByPos);
      syncExtraSetDom();
      return imported;
    }

    api.getSlot=index=>{
      const snap=origGetSlot.call(api,index);
      if(!snap)return snap;
      const stored=readStoredPlans()[snap.planId];
      if(!stored)return snap;
      return {
        ...snap,
        format:"B",
        exercises:snap.exercises.map(ex=>{
          const posId=resolvePosIdForExercise(stored,ex);
          const meta=posId?stored.byPositionId[posId]:null;
          if(!meta)return ex;
          // Preserve edits to the first 8 sets from v082 while keeping sets 9..N losslessly
          const mergedPrev=meta.previous.slice();
          const mergedToday=meta.today.slice();
          for(let s=0;s<Math.min(8,ex.sets);s++){
            if(ex.previous&&ex.previous[s])mergedPrev[s]=ex.previous[s].slice();
            if(ex.today&&ex.today[s])mergedToday[s]=ex.today[s].slice();
          }
          return {...ex,...meta,sets:meta.sets,previous:mergedPrev,today:mergedToday};
        })
      };
    };

    api.updateSlot=(index,next,reason)=>{
      const cur=api.getSlot(index);
      const storedAll=readStoredPlans();
      const stored=cur&&storedAll[cur.planId];
      if(!stored||!next||!Array.isArray(next.exercises)){
        return origUpdateSlot.call(api,index,next,reason);
      }
      // Project to v082 (<=8 sets) for v082 state, then persist full lossless Format B exercises by planPositionId
      const projExercises=next.exercises.map(ex=>{
        const projSets=Math.min(8,ex.sets||3);
        const posId=resolvePosIdForExercise(stored,ex)||ex.planPositionId;
        const meta=posId?stored.byPositionId[posId]:null;
        return {
          ...ex,
          name:meta&&stored.posByName?Object.keys(stored.posByName).find(n=>stored.posByName[n]===posId)||ex.name:ex.name,
          sets:projSets,
          previous:(ex.previous||[]).slice(0,projSets),
          today:(ex.today||[]).slice(0,projSets),
          manual:ex.manual?ex.manual.slice(0,projSets):undefined
        };
      });
      origUpdateSlot.call(api,index,{...next,exercises:projExercises},reason);
      const updatedPlan={
        planId:cur.planId,
        date:next.date||cur.date,
        notes:next.notes!=null?next.notes:cur.notes,
        notesManual:next.notesManual!=null?next.notesManual:cur.notesManual,
        editedAt:Date.now(),
        removedIds:cur.removedIds||[],
        exercises:next.exercises.map((ex,idx)=>{
          const posId=resolvePosIdForExercise(stored,ex)||ex.planPositionId||("pos_"+idx);
          const meta=stored.byPositionId[posId]||{};
          return {...meta,...ex,planPositionId:posId};
        })
      };
      persistPlan(updatedPlan,Object.fromEntries(Object.entries(stored.posByCockpitId||{}).map(([cid,pid])=>[pid,cid])));
      syncExtraSetDom();
      return api.getSlot(index);
    };

    api.remove=index=>{
      const snap=origGetSlot.call(api,index);
      if(snap)deleteStoredPlan(snap.planId);
      return origRemove.call(api,index);
    };

    api.importCodeAsync=async codeOrUrl=>{
      if(isFormatB(codeOrUrl)){
        const plan=await api.decodeFormatBWithCatalog(codeOrUrl);
        return importFormatBPlanIntoCockpit(plan);
      }
      return origImportCodeAsync.call(api,codeOrUrl);
    };

    function isValidPosId(value){return typeof value==="string"&&/^[a-zA-Z0-9_.:-]{1,100}$/.test(value);}
    function isValidPosIdList(list,expectedLen){
      if(!Array.isArray(list)||list.length!==expectedLen)return false;
      const seen=new Set();
      for(let i=0;i<list.length;i++){
        if(!isValidPosId(list[i])||seen.has(list[i]))return false;
        seen.add(list[i]);
      }
      return true;
    }
    function findStoredPlanForPosLookup(planId){
      const pid=String(planId||"");
      if(!pid)return null;
      try{
        const store=window["KGGDataStore"];
        const cur=store&&typeof store.getCurrentPlan==="function"?store.getCurrentPlan():null;
        if(cur&&String(cur.id||"")===pid&&Array.isArray(cur.exercises)&&cur.exercises.length)return cur;
      }catch(_){}
      try{
        const raw=window.localStorage&&window.localStorage.getItem("kgg_html_app_v2_state");
        const parsed=raw?JSON.parse(raw):null;
        const recent=parsed&&Array.isArray(parsed.recent)?parsed.recent:[];
        const hit=recent.find(r=>r&&String(r.id||"")===pid&&Array.isArray(r.exercises)&&r.exercises.length);
        if(hit)return hit;
      }catch(_){}
      return null;
    }

    function resolveSlotWithCatalog(slot,catalog){
      if(!slot||!Array.isArray(catalog)||!catalog.length)return null;
      const byId=new Map(catalog.map(c=>[c.exerciseId,c]));
      let storeByPosId=null;
      const storedPlan=findStoredPlanForPosLookup(slot.planId);
      if(storedPlan&&Array.isArray(storedPlan.exercises)){
        const map=new Map();
        let dup=false;
        storedPlan.exercises.forEach(se=>{
          if(se&&isValidPosId(se.planPositionId)){
            if(map.has(se.planPositionId))dup=true;
            map.set(se.planPositionId,se);
          }
        });
        if(!dup)storeByPosId=map;
      }
      const seenSlotPos=new Set();
      const resolved=[];
      for(let i=0;i<slot.exercises.length;i++){
        const ex=slot.exercises[i];
        let explicitId=ex.exerciseId||ex.bankId||ex.sourceId;
        let posId=ex.planPositionId||null;
        if(posId!==null){
          if(!isValidPosId(posId)||seenSlotPos.has(posId))return null;
          seenSlotPos.add(posId);
        }
        if(!explicitId){
          // Never fall back to array index i: only match stored plan by explicit valid unique planPositionId + name guard
          if(!posId||!storeByPosId||!storeByPosId.has(posId))return null;
          const storeEx=storeByPosId.get(posId);
          const exName=String(ex.name||ex.displayName||"").trim().toLocaleLowerCase("de-DE");
          const stName=String(storeEx.name||storeEx.displayName||"").trim().toLocaleLowerCase("de-DE");
          if(exName&&stName&&exName!==stName)return null;
          explicitId=storeEx.exerciseId||storeEx.bankId||storeEx.sourceId;
        }
        if(!explicitId)return null;
        const cat=byId.get(explicitId)||null;
        if(!cat)return null;
        resolved.push({
          ...ex,
          exerciseId:cat.exerciseId,
          numericId:cat.numericId,
          syncRevision:cat.syncRevision,
          planPositionId:posId||("pos_"+i)
        });
      }
      return {...slot,exercises:resolved};
    }

    function canFinishAsFormatB(slot){
      if(!slot)return false;
      if(slot.format==="B")return true;
      const ns=window.KGGNativeExerciseSync;
      return !!(customAdapter||(ns&&typeof ns.getActiveCatalog==="function"&&ns.getActiveCatalog()));
    }

    async function finishFormatBSlotFromUi(slotIndex){
      const slot=api.getSlot(slotIndex);
      if(!slot)return false;
      const adapter=customAdapter||defaultCatalogAdapter();
      let catalog;
      try{catalog=await adapter.readLocal();}catch(_){return false;}
      const resolved=slot.format==="B"?slot:resolveSlotWithCatalog(slot,catalog);
      if(!resolved)return false;
      const link=await api.makeFormatBLink(resolved,catalog,window.location.href,{mode:"numeric"});
      const lines=[];
      slot.exercises.forEach(ex=>{
        if(lines.length)lines.push("");
        lines.push(ex.name);
        ex.today.forEach((pair,i)=>{
          lines.push("S"+(i+1)+": "+(pair[0]||"0")+" "+(ex.loadUnit||"kg")+" / "+(pair[1]||"0")+" "+(ex.metricUnit||"Wdh"));
        });
      });
      if(slot.notes)lines.push("","Therapienotizen:",slot.notes);
      lines.push("","Neuer Cockpit-Link:",link);
      const docText=lines.join("\n");
      deleteStoredPlan(slot.planId);
      origRemove.call(api,slotIndex);
      const modal=document.getElementById("kggTherapyCockpitOutputModal");
      const output=document.getElementById("kggTherapyCockpitOutput");
      if(modal&&output){
        if(document.body&&document.body.classList)document.body.classList.add("kggTherapyCockpitOpen");
        output.value=docText;
        modal.hidden=false;
        if(typeof window.KGGCockpitSetOutputLink==="function")window.KGGCockpitSetOutputLink(link);
      }
      return true;
    }

    function restoreFormatBOnBoot(){
      const stored=readStoredPlans();
      const planIds=Object.keys(stored);
      if(!planIds.length)return;
      const wasOpen=document.body&&document.body.classList.contains("kggTherapyCockpitOpen");
      planIds.forEach(pid=>{
        const rec=stored[pid];
        if(!rec||!Array.isArray(rec.positionOrder))return;
        const alreadyLoaded=(api.getState().slots||[]).some(s=>s&&s.planId===pid);
        if(alreadyLoaded)return;
        const exercises=rec.positionOrder.map(posId=>rec.byPositionId[posId]).filter(Boolean);
        if(!exercises.length)return;
        const plan={planId:rec.planId,name:"Plan ohne Patientendaten",date:rec.date,notes:rec.notes,notesManual:rec.notesManual,editedAt:rec.editedAt,removedIds:rec.removedIds||[],exercises};
        const {cockpitPlan,cockpitIdByPos}=buildCockpitProjection(plan);
        const imported=api.importPatientPlan(cockpitPlan);
        const slotSnap=origGetSlot.call(api,imported.slot);
        if(slotSnap&&Array.isArray(slotSnap.exercises)){
          slotSnap.exercises.forEach((sex,i)=>{
            const posId=exercises[i]?.planPositionId||("pos_"+i);
            if(sex.id)cockpitIdByPos[posId]=sex.id;
          });
        }
        persistPlan(plan,cockpitIdByPos);
      });
      if(!wasOpen)api.close();
      syncExtraSetDom();
    }

    const origOpen=api.open;
    api.open=()=>{origOpen.call(api);syncExtraSetDom();};
    if(typeof window.KGGCockpitQrImport==="function"){
      const origQrImport=window.KGGCockpitQrImport;
      const posIdsByPlan=new Map();
      const origResolve=resolveSlotWithCatalog;
      resolveSlotWithCatalog=(slot,catalog)=>{
        const posList=slot&&posIdsByPlan.get(slot.planId);
        if(posList&&Array.isArray(slot.exercises)){
          const patched={...slot,exercises:slot.exercises.map((ex,i)=>ex.planPositionId?ex:{...ex,planPositionId:posList[i]||null})};
          return origResolve(patched,catalog);
        }
        return origResolve(slot,catalog);
      };
      window.KGGCockpitQrImport=(result,primaryNames)=>{
        const imported=origQrImport(result,primaryNames);
        const posIds=result&&result.json&&result.json.m&&Array.isArray(result.json.m.posIds)?result.json.m.posIds:null;
        if(imported){
          const snap=origGetSlot.call(api,imported.slot);
          if(snap){
            if(posIds&&isValidPosIdList(posIds,Array.isArray(snap.exercises)?snap.exercises.length:0)){
              posIdsByPlan.set(snap.planId,posIds.slice());
            }else{
              posIdsByPlan.delete(snap.planId);
            }
          }
        }
        return imported;
      };
    }
    document.addEventListener("click",event=>{
      if(event.target&&event.target.closest&&event.target.closest("#kggTherapyCockpitBoard [data-tc-action]")){
        setTimeout(syncExtraSetDom,0);
      }
    });
    document.addEventListener("input",event=>{
      const inp=event.target;
      if(!inp||!inp.hasAttribute||!inp.hasAttribute("data-tc-fb-pos"))return;
      const slotIndex=Number(inp.getAttribute("data-tc-fb-slot"));
      const posId=inp.getAttribute("data-tc-fb-pos");
      const setIdx=Number(inp.getAttribute("data-tc-fb-set"));
      const fieldIdx=Number(inp.getAttribute("data-tc-fb-field"));
      const snap=origGetSlot.call(api,slotIndex);
      if(!snap)return;
      const all=readStoredPlans();
      const rec=all[snap.planId];
      const meta=rec&&rec.byPositionId&&rec.byPositionId[posId];
      if(!meta||!meta.today[setIdx])return;
      meta.today[setIdx][fieldIdx]=cleanValue(inp.value);
      if(meta.setStates&&meta.setStates[setIdx]){
        meta.setStates[setIdx]=(meta.today[setIdx][0]===""&&meta.today[setIdx][1]==="")?"empty":"performed";
      }
      rec.editedAt=Date.now();
      writeStoredPlans(all);
    });
    document.addEventListener("click",event=>{
      const importBtn=event.target&&event.target.closest?event.target.closest('[data-tc-action="import-submit"]'):null;
      if(importBtn){
