(function(root,factory){
  if(typeof module==="object"&&module.exports){
    const crypto=require("node:crypto");
    const fflate=require("../vendor/fflate-0.8.3.js");
    module.exports=factory(fflate,bytes=>new Uint8Array(crypto.createHash("sha256").update(bytes).digest()));
  }else{
    root.KGGFormatBCodec=factory(root.fflate,null);
  }
})(typeof globalThis!=="undefined"?globalThis:this,function(fflateLib,nodeSha256){
  "use strict";

  const PREFIX="KGGB1:z";
  const FORMAT_VERSION=1;
  const MAX_CODE_CHARS=30000;
  const MAX_PAYLOAD_BYTES=100000;
  const MAX_EXERCISES=40;
  const MAX_SETS=16;
  const VALID_ID_RE=/^[a-zA-Z0-9_.:-]{1,100}$/;
  const VALID_DATE_RE=/^\d{4}-\d{2}-\d{2}$/;
  const VALID_VALUE_RE=/^(?:\d{1,6}(?:\.\d{1,2})?|\.\d{1,2})$/;
  const SIDES=["BI","LR","L","R"];
  const SET_STATES=["empty","performed","skipped","confirmed"];
  const OVERRIDE_FIELDS=[
    "name","nameDe","nameEn","loadUnit","metricUnit","unit","weightUnit",
    "measure","startLoad","startMetric","videoUrl","videoLabel","media",
    "progressionGroupId","progressionVariants","activeProgressionId","extraSets"
  ];
  const MANUAL_FIELDS=[...OVERRIDE_FIELDS,"sets","side"];

  function fail(code,message){
    const err=new Error(message||code);
    err.code=code;
    return err;
  }

  function utf8Encode(str){
    if(typeof TextEncoder!=="undefined")return new TextEncoder().encode(String(str));
    if(typeof Buffer!=="undefined")return new Uint8Array(Buffer.from(String(str),"utf8"));
    throw fail("utf8_unavailable");
  }

  function utf8Decode(bytes){
    if(typeof TextDecoder!=="undefined")return new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    if(typeof Buffer!=="undefined")return Buffer.from(bytes).toString("utf8");
    throw fail("utf8_unavailable");
  }

  function b64UrlEncode(bytes){
    if(typeof Buffer!=="undefined"){
      return Buffer.from(bytes).toString("base64").replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
    }
    let bin="";
    for(let i=0;i<bytes.length;i+=0x8000)bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));
    return btoa(bin).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
  }

  function b64UrlDecode(text){
    const s=String(text||"");
    if(!/^[A-Za-z0-9_-]+$/.test(s)||s.length%4===1)throw fail("invalid_base64");
    let padded=s.replace(/-/g,"+").replace(/_/g,"/");
    while(padded.length%4)padded+="=";
    if(typeof Buffer!=="undefined")return new Uint8Array(Buffer.from(padded,"base64"));
    let bin;
    try{bin=atob(padded);}catch(_){throw fail("invalid_base64");}
    const out=new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);
    return out;
  }

  function sha256Sync(bytes){
    if(nodeSha256)return nodeSha256(bytes);
    throw fail("sha256_sync_unavailable");
  }

  async function sha256Async(bytes){
    if(nodeSha256)return nodeSha256(bytes);
    if(typeof crypto!=="undefined"&&crypto.subtle){
      return new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
    }
    throw fail("sha256_unavailable");
  }

  function bytesEqual(a,b){
    if(!a||!b||a.length!==b.length)return false;
    let diff=0;
    for(let i=0;i<a.length;i++)diff|=a[i]^b[i];
    return diff===0;
  }

  function canonicalize(value){
    if(Array.isArray(value))return value.map(canonicalize);
    if(value&&typeof value==="object"){
      const out={};
      for(const k of Object.keys(value).sort()){
        if(value[k]!==undefined)out[k]=canonicalize(value[k]);
      }
      return out;
    }
    return value;
  }

  // Bit-level bounded writer/reader
  class BW{
    constructor(){this.bytes=[];this.acc=0;this.bits=0;}
    put(val,width){
      for(let i=width-1;i>=0;i--){
        this.acc=(this.acc<<1)|((val>>>i)&1);
        this.bits++;
        if(this.bits===8){this.bytes.push(this.acc&0xff);this.acc=0;this.bits=0;}
      }
    }
    u(n){
      if(!Number.isSafeInteger(n)||n<0)throw fail("invalid_uint");
      let v=n;
      while(v>=0x80){this.put((v&0x7f)|0x80,8);v=Math.floor(v/128);}
      this.put(v&0x7f,8);
    }
    str(s){
      const b=utf8Encode(s);
      this.u(b.length);
      this.raw(b);
    }
    raw(bytes){
      for(let i=0;i<bytes.length;i++)this.put(bytes[i],8);
    }
    finish(){
      if(this.bits>0)this.put(0,8-this.bits);
      return new Uint8Array(this.bytes);
    }
  }

  class BR{
    constructor(buf){this.buf=buf;this.pos=0;this.acc=0;this.bits=0;}
    get(width){
      let val=0;
      for(let i=0;i<width;i++){
        if(this.bits===0){
          if(this.pos>=this.buf.length)throw fail("unexpected_eof");
          this.acc=this.buf[this.pos++];
          this.bits=8;
        }
        val=(val<<1)|((this.acc>>>(--this.bits))&1);
      }
      return val>>>0;
    }
    u(){
      let res=0,shift=1;
      for(let i=0;i<8;i++){
        const b=this.get(8);
        res+=(b&0x7f)*shift;
        if(!(b&0x80)){
          if(!Number.isSafeInteger(res))throw fail("uint_overflow");
          return res;
        }
        shift*=128;
      }
      throw fail("uint_overflow");
    }
    raw(len){
      if(!Number.isSafeInteger(len)||len<0||len>MAX_PAYLOAD_BYTES)throw fail("invalid_length");
      const out=new Uint8Array(len);
      for(let i=0;i<len;i++)out[i]=this.get(8);
      return out;
    }
    str(){
      const len=this.u();
      return utf8Decode(this.raw(len));
    }
    end(){
      if(this.bits>0){
        const rem=this.get(this.bits);
        if(rem!==0)throw fail("trailing_bits");
      }
      if(this.pos!==this.buf.length)throw fail("trailing_bytes");
    }
  }

  function validateId(value,code="invalid_id"){
    const s=String(value??"").trim();
    if(!VALID_ID_RE.test(s))throw fail(code);
    return s;
  }

  function validateRevision(rev){
    if(!rev||typeof rev!=="object"||!Number.isSafeInteger(rev.counter)||rev.counter<0){
      throw fail("invalid_revision");
    }
    return {counter:rev.counter,deviceId:validateId(rev.deviceId,"invalid_revision")};
  }

  function cleanValue(value){
    if(value===null||value===undefined||value==="")return "";
    if(typeof value==="number"){
      if(!Number.isFinite(value)||value<0)throw fail("value_out_of_range");
      const s=String(value);
      if(!VALID_VALUE_RE.test(s))throw fail("value_out_of_range");
      return s;
    }
    const text=String(value).trim().replace(",",".");
    if(text==="")return "";
    if(text.length>12||!VALID_VALUE_RE.test(text))throw fail("value_out_of_range");
    return text;
  }

  function cleanPain(value){
    if(value===null||value===undefined||value==="")return null;
    if(typeof value==="boolean")throw fail("invalid_pain");
    const n=Number(value);
    if(!Number.isInteger(n)||n<0||n>10)throw fail("invalid_pain");
    return n;
  }

  function cleanSetState(value,pair){
    if(value===undefined||value===null){
      return (pair[0]===""&&pair[1]==="")?"empty":"performed";
    }
    if(!SET_STATES.includes(value))throw fail("invalid_set_state");
    return value;
  }

  // Persistent collision-free numeric ID registry with tombstone protection
  function createNumericIdRegistry(snapshot){
    const byExercise=new Map();
    const byNumeric=new Map();
    const tombstones=new Map();
    let nextId=1;

    function reserveNumeric(num,exId){
      if(!Number.isSafeInteger(num)||num<1)throw fail("invalid_numeric_id");
      const existing=byNumeric.get(num);
      if(existing!==undefined&&existing!==exId)throw fail("numeric_id_collision");
      for(const [tId,tNum] of tombstones){
        if(tNum===num&&tId!==exId)throw fail("numeric_id_collision");
      }
      byNumeric.set(num,exId);
      if(num>=nextId)nextId=num+1;
    }

    if(snapshot&&typeof snapshot==="object"){
      if(snapshot.tombstones&&typeof snapshot.tombstones==="object"){
        for(const [k,v] of Object.entries(snapshot.tombstones)){
          const exId=validateId(k);
          if(!Number.isSafeInteger(v)||v<1)throw fail("invalid_numeric_id");
          tombstones.set(exId,v);
          if(v>=nextId)nextId=v+1;
        }
      }
      if(snapshot.entries&&typeof snapshot.entries==="object"){
        for(const [k,v] of Object.entries(snapshot.entries)){
          const exId=validateId(k);
          if(tombstones.has(exId))throw fail("exercise_id_tombstoned");
          reserveNumeric(v,exId);
          byExercise.set(exId,v);
        }
      }
      if(Number.isSafeInteger(snapshot.nextId)&&snapshot.nextId>nextId){
        nextId=snapshot.nextId;
      }
    }

    function assign(exerciseId,preferredNumericId){
      const exId=validateId(exerciseId);
      if(tombstones.has(exId))throw fail("exercise_id_tombstoned");
      const existing=byExercise.get(exId);
      if(existing!==undefined){
        if(preferredNumericId!==undefined&&preferredNumericId!==null&&preferredNumericId!==existing){
          throw fail("numeric_id_conflict");
        }
        return existing;
      }
      let num;
      if(preferredNumericId!==undefined&&preferredNumericId!==null){
        num=preferredNumericId;
        reserveNumeric(num,exId);
      }else{
        while(byNumeric.has(num=nextId)||[...tombstones.values()].includes(num))nextId++;
        reserveNumeric(num,exId);
      }
      byExercise.set(exId,num);
      return num;
    }

    function tombstone(exerciseId){
      const exId=validateId(exerciseId);
      if(tombstones.has(exId))return tombstones.get(exId);
      const num=byExercise.get(exId);
      if(num===undefined)throw fail("missing_entry");
      byExercise.delete(exId);
      byNumeric.delete(num);
      tombstones.set(exId,num);
      return num;
    }

    function migrate(entries){
      if(!Array.isArray(entries))throw fail("invalid_catalog");
      const seen=new Set();
      for(const item of entries){
        const exId=validateId(item?.exerciseId||item?.id);
        if(seen.has(exId))throw fail("duplicate_catalog_id");
        seen.add(exId);
        if(item.deleted===true){
          if(byExercise.has(exId))tombstone(exId);
          else if(item.numericId!==undefined&&!tombstones.has(exId)){
            if(!Number.isSafeInteger(item.numericId)||item.numericId<1)throw fail("invalid_numeric_id");
            for(const [k,v] of byExercise)if(v===item.numericId&&k!==exId)throw fail("numeric_id_collision");
            tombstones.set(exId,item.numericId);
            if(item.numericId>=nextId)nextId=item.numericId+1;
          }
          continue;
        }
        if(item.numericId!==undefined&&item.numericId!==null)assign(exId,item.numericId);
      }
      for(const item of entries){
        if(item.deleted===true)continue;
        const exId=validateId(item?.exerciseId||item?.id);
        if(!byExercise.has(exId))assign(exId);
      }
      return exportState();
    }

    function resolveByExerciseId(exerciseId){
      const exId=validateId(exerciseId);
      if(tombstones.has(exId))throw fail("exercise_id_tombstoned");
      const num=byExercise.get(exId);
      if(num===undefined)throw fail("missing_entry");
      return num;
    }

    function resolveByNumericId(num){
      if(!Number.isSafeInteger(num)||num<1)throw fail("invalid_numeric_id");
      const exId=byNumeric.get(num);
      if(exId===undefined)throw fail("missing_entry");
      return exId;
    }

    function exportState(){
      return {
        entries:Object.fromEntries([...byExercise.entries()].sort((a,b)=>a[0].localeCompare(b[0]))),
        tombstones:Object.fromEntries([...tombstones.entries()].sort((a,b)=>a[0].localeCompare(b[0]))),
        nextId
      };
    }

    return Object.freeze({assign,tombstone,migrate,resolveByExerciseId,resolveByNumericId,exportState});
  }

  function normalizeCatalogEntry(item){
    if(!item||typeof item!=="object")throw fail("invalid_catalog_entry");
    if(item.deleted===true)throw fail("entry_deleted");
    const exerciseId=validateId(item.exerciseId||item.id);
    const displayName=String(item.displayName||item.name||"").trim();
    if(!displayName||displayName.length>180)throw fail("invalid_catalog_entry");
    const syncRevision=validateRevision(item.syncRevision||item.revision);
    const numericId=item.numericId!==undefined&&item.numericId!==null?item.numericId:null;
    if(numericId!==null&&(!Number.isSafeInteger(numericId)||numericId<1))throw fail("invalid_numeric_id");
    const sets=Number(item.sets??3);
    if(!Number.isInteger(sets)||sets<1||sets>MAX_SETS)throw fail("invalid_catalog_entry");
    return {
      exerciseId,
      numericId,
      syncRevision,
      displayName,
      sets,
      unit:String(item.unit||item.metricUnit||"Wdh").trim().slice(0,24),
      loadUnit:String(item.loadUnit||item.weightUnit||"kg").trim().slice(0,24),
      metricUnit:String(item.metricUnit||item.unit||"Wdh").trim().slice(0,24),
      measure:item.measure==="zeit"?"zeit":"wdh",
      side:SIDES.includes(item.side)?item.side:"BI",
      mediaHash:item.mediaHash??null,
      mediaSize:Number(item.mediaSize||0),
      authorId:item.authorId?validateId(item.authorId):null,
      progressionGroupId:String(item.progressionGroupId||""),
      progressionVariants:Array.isArray(item.progressionVariants)?item.progressionVariants:[],
      activeProgressionId:String(item.activeProgressionId||"")
    };
  }

  function indexCatalog(catalogEntries){
    if(!Array.isArray(catalogEntries))throw fail("invalid_catalog");
    const byExercise=new Map();
    const byNumeric=new Map();
    for(const raw of catalogEntries){
      if(raw&&raw.deleted===true)continue;
      const entry=normalizeCatalogEntry(raw);
      if(byExercise.has(entry.exerciseId))throw fail("duplicate_catalog_id");
      byExercise.set(entry.exerciseId,entry);
      if(entry.numericId!==null){
        if(byNumeric.has(entry.numericId))throw fail("numeric_id_collision");
        byNumeric.set(entry.numericId,entry);
      }
    }
    return {byExercise,byNumeric};
  }

  function basisProjection(entry){
    return canonicalize({
      exerciseId:entry.exerciseId,
      numericId:entry.numericId,
      syncRevision:entry.syncRevision,
      displayName:entry.displayName,
      sets:entry.sets,
      unit:entry.unit,
      loadUnit:entry.loadUnit,
      metricUnit:entry.metricUnit,
      measure:entry.measure,
      side:entry.side,
      mediaHash:entry.mediaHash,
      mediaSize:entry.mediaSize,
      authorId:entry.authorId,
      progressionGroupId:entry.progressionGroupId,
      progressionVariants:entry.progressionVariants,
      activeProgressionId:entry.activeProgressionId
    });
  }

  function computeSelectedBasisSync(selectedEntries){
    const canonical=canonicalize(["KGG-FormatB-selected-v1",selectedEntries.map(basisProjection)]);
    return sha256Sync(utf8Encode(JSON.stringify(canonical))).subarray(0,16);
  }

  async function computeSelectedBasisAsync(selectedEntries){
    const canonical=canonicalize(["KGG-FormatB-selected-v1",selectedEntries.map(basisProjection)]);
    const digest=await sha256Async(utf8Encode(JSON.stringify(canonical)));
    return digest.subarray(0,16);
  }

  function extractOverrides(ex,catalogEntry){
    const diff={};
    for(const field of OVERRIDE_FIELDS){
      if(ex[field]!==undefined){
        const a=JSON.stringify(canonicalize(ex[field]));
        const b=JSON.stringify(canonicalize(catalogEntry[field]));
        if(a!==b)diff[field]=ex[field];
      }
    }
    return diff;
  }

  function normalizeExerciseForEncode(ex,index,posIndex,mode){
    if(!ex||typeof ex!=="object")throw fail("invalid_exercise");
    let catalogEntry=null;
    if(ex.exerciseId||ex.bankId||ex.sourceId){
      const id=validateId(ex.exerciseId||ex.bankId||ex.sourceId);
      catalogEntry=index.byExercise.get(id)||null;
    }else if(Number.isSafeInteger(ex.numericId)){
      catalogEntry=index.byNumeric.get(ex.numericId)||null;
    }
    if(!catalogEntry)throw fail("missing_entry");
    if(mode==="numeric"&&catalogEntry.numericId===null)throw fail("missing_numeric_id");

    const planPositionId=validateId(ex.planPositionId||("pos_"+posIndex),"invalid_plan_position_id");
    const sets=Number(ex.sets??catalogEntry.sets);
    if(!Number.isInteger(sets)||sets<1||sets>MAX_SETS)throw fail("sets_invalid");
    const side=SIDES.includes(ex.side)?ex.side:catalogEntry.side;

    const prevRaw=Array.isArray(ex.previous)?ex.previous:Array.from({length:sets},()=>["",""]);
    const todayRaw=Array.isArray(ex.today)?ex.today:Array.from({length:sets},()=>["",""]);
    if(prevRaw.length!==sets||todayRaw.length!==sets)throw fail("set_structure_invalid");

    const previous=prevRaw.map(p=>{
      if(!Array.isArray(p)||p.length!==2)throw fail("values_invalid");
      return [cleanValue(p[0]),cleanValue(p[1])];
    });
    const today=todayRaw.map(p=>{
      if(!Array.isArray(p)||p.length!==2)throw fail("values_invalid");
      return [cleanValue(p[0]),cleanValue(p[1])];
    });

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

    const overrides=extractOverrides(ex,catalogEntry);

    return {
      catalogEntry,
      planPositionId,
      sets,
      side,
      previous,
      today,
      setStates,
      pain,
      setPain,
      manual,
      manualFields,
      sideValues,
      overrides
    };
  }

  function encodeCore(plan,catalogEntries,options,basisDigest){
    if(!fflateLib||typeof fflateLib.deflateSync!=="function")throw fail("compression_unavailable");
    const opts=options||{};
    const mode=opts.mode==="string"?"string":"numeric";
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
    if(notes.length>0||notesManual){
      w.str(notes);
      w.put(notesManual?1:0,1);
    }
    if(removedIds.length>0){
      w.u(removedIds.length);
      for(const r of removedIds)w.str(r);
    }
    if(editedAt>0)w.u(Math.round(editedAt));

    w.raw(basisDigest);
    w.u(rows.length);

    for(const r of rows){
      if(mode==="numeric")w.u(r.catalogEntry.numericId);
      else w.str(r.catalogEntry.exerciseId);
      w.str(r.planPositionId);
      w.u(r.sets);
      w.put(SIDES.indexOf(r.side),2);

      // Pain: 1 bit present + 4 bits (0..10)
      if(r.pain===null){
        w.put(0,1);
      }else{
        w.put(1,1);
        w.put(r.pain,4);
      }

      // Per-set pain
      if(r.setPain===null){
        w.put(0,1);
      }else{
        w.put(1,1);
        for(let i=0;i<r.sets;i++){
          if(r.setPain[i]===null)w.put(0,1);
          else{w.put(1,1);w.put(r.setPain[i],4);}
        }
      }

      // Set states (2 bits per set)
      for(let i=0;i<r.sets;i++)w.put(SET_STATES.indexOf(r.setStates[i]),2);

      // Values: previous & today
      const samePrevToday=JSON.stringify(r.previous)===JSON.stringify(r.today);
      w.put(samePrevToday?1:0,1);
      for(let i=0;i<r.sets;i++){
        w.str(r.previous[i][0]);
        w.str(r.previous[i][1]);
      }
      if(!samePrevToday){
        for(let i=0;i<r.sets;i++){
          w.str(r.today[i][0]);
          w.str(r.today[i][1]);
        }
      }

      // Manual bits
      const hasManual=r.manual.some(p=>p[0]||p[1]);
      w.put(hasManual?1:0,1);
      if(hasManual){
        for(let i=0;i<r.sets;i++){w.put(r.manual[i][0]?1:0,1);w.put(r.manual[i][1]?1:0,1);}
      }

      // Manual fields
      w.u(r.manualFields.length);
      for(const f of r.manualFields)w.put(MANUAL_FIELDS.indexOf(f),5);

      // Side values (LR split)
      const hasSideValues=Boolean(r.sideValues&&(r.sideValues.L||r.sideValues.R));
      w.put(hasSideValues?1:0,1);
      if(hasSideValues)w.str(JSON.stringify(r.sideValues));

      // Overrides
      const overrideKeys=Object.keys(r.overrides);
      w.u(overrideKeys.length);
      if(overrideKeys.length>0)w.str(JSON.stringify(r.overrides));
    }

    return w.finish();
  }

  function finalizeEncoded(bodyBytes,integrityDigest8){
    const full=new Uint8Array(bodyBytes.length+8);
    full.set(bodyBytes,0);
    full.set(integrityDigest8,bodyBytes.length);
    if(full.length>MAX_PAYLOAD_BYTES)throw fail("link_too_large");
    const compressed=fflateLib.deflateSync(full,{level:6});
    const code=PREFIX+b64UrlEncode(compressed);
    if(code.length>MAX_CODE_CHARS)throw fail("link_too_large");
    return code;
  }

  function encode(plan,catalogEntries,options){
    const index=indexCatalog(catalogEntries);
    const mode=(options&&options.mode)==="string"?"string":"numeric";
    const items=plan?.exercises;
    if(!Array.isArray(items)||items.length<1||items.length>MAX_EXERCISES)throw fail("exercise_count_invalid");
    const selectedEntries=items.map((ex,i)=>normalizeExerciseForEncode(ex,index,i,mode).catalogEntry);
    const basisDigest=computeSelectedBasisSync(selectedEntries);
    const bodyBytes=encodeCore(plan,catalogEntries,options,basisDigest);
    const integrity=sha256Sync(bodyBytes).subarray(0,8);
    return finalizeEncoded(bodyBytes,integrity);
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
    return finalizeEncoded(bodyBytes,integrity);
  }

  function extractCode(input){
    const text=String(input||"").trim();
    if(text.startsWith(PREFIX))return text;
    if(/^https?:\/\//i.test(text)){
      try{
        const u=new URL(text);
        const c=u.searchParams.get("cockpit")||u.searchParams.get("kggtc");
        if(c&&c.startsWith(PREFIX))return c;
        const h=String(u.hash||"").replace(/^#/,"");
        if(h.startsWith(PREFIX))return h;
      }catch(_){}
    }
    throw fail("invalid_format");
  }

  function parsePayloadAndBody(codeOrUrl){
    if(!fflateLib||typeof fflateLib.inflateSync!=="function")throw fail("compression_unavailable");
    const code=extractCode(codeOrUrl);
    if(code.length>MAX_CODE_CHARS)throw fail("invalid_format");
    const compressed=b64UrlDecode(code.slice(PREFIX.length));
    let full;
    try{
      full=fflateLib.inflateSync(compressed,{out:new Uint8Array(MAX_PAYLOAD_BYTES+1)});
    }catch(_){
      throw fail("invalid_payload");
    }
    if(full.length<9||full.length>MAX_PAYLOAD_BYTES)throw fail("invalid_payload");
    const bodyBytes=full.subarray(0,full.length-8);
    const integrity=full.subarray(full.length-8);
    return {bodyBytes,integrity};
  }

  function decodeBody(bodyBytes,catalogEntries){
    const r=new BR(bodyBytes);
    const version=r.get(4);
    if(version!==FORMAT_VERSION)throw fail("unsupported_version");
    const numeric=r.get(1)===1;
    const hasNotes=r.get(1)===1;
    const hasRemoved=r.get(1)===1;
    const hasEditedAt=r.get(1)===1;

    const planId=r.str();
    const date=r.str();
    if(!VALID_DATE_RE.test(date))throw fail("invalid_payload");
    const notes=hasNotes?r.str():"";
    const notesManual=hasNotes?r.get(1)===1:false;
    const removedIds=[];
    if(hasRemoved){
      const rc=r.u();
      if(rc>MAX_EXERCISES)throw fail("invalid_payload");
      for(let i=0;i<rc;i++)removedIds.push(validateId(r.str()));
    }
    const editedAt=hasEditedAt?r.u():0;

    const basisDigest=r.raw(16);
    const count=r.u();
    if(count<1||count>MAX_EXERCISES)throw fail("exercise_count_invalid");

    const index=indexCatalog(catalogEntries);
    const seenPos=new Set();
    const selectedEntries=[];
    const decodedRows=[];

    for(let idx=0;idx<count;idx++){
      let catalogEntry=null;
      if(numeric){
        const numId=r.u();
        catalogEntry=index.byNumeric.get(numId)||null;
      }else{
        const exId=validateId(r.str());
        catalogEntry=index.byExercise.get(exId)||null;
      }
      if(!catalogEntry)throw fail("missing_entry");
      selectedEntries.push(catalogEntry);

      const planPositionId=validateId(r.str(),"invalid_plan_position_id");
      if(seenPos.has(planPositionId))throw fail("duplicate_plan_position_id");
      seenPos.add(planPositionId);

      const sets=r.u();
      if(sets<1||sets>MAX_SETS)throw fail("set_structure_invalid");
      const side=SIDES[r.get(2)];
      if(!side)throw fail("set_structure_invalid");

      const pain=r.get(1)===1?r.get(4):null;
      if(pain!==null&&pain>10)throw fail("invalid_pain");

      let setPain=null;
      if(r.get(1)===1){
        setPain=[];
        for(let i=0;i<sets;i++){
          const p=r.get(1)===1?r.get(4):null;
          if(p!==null&&p>10)throw fail("invalid_pain");
          setPain.push(p);
        }
      }

      const setStates=[];
      for(let i=0;i<sets;i++){
        const st=SET_STATES[r.get(2)];
        if(!st)throw fail("invalid_set_state");
        setStates.push(st);
      }

      const samePrevToday=r.get(1)===1;
      const previous=[];
      for(let i=0;i<sets;i++)previous.push([cleanValue(r.str()),cleanValue(r.str())]);
      const today=samePrevToday?previous.map(p=>p.slice()):[];
      if(!samePrevToday){
        for(let i=0;i<sets;i++)today.push([cleanValue(r.str()),cleanValue(r.str())]);
      }

      const hasManual=r.get(1)===1;
      const manual=[];
      for(let i=0;i<sets;i++){
        manual.push(hasManual?[r.get(1)===1,r.get(1)===1]:[false,false]);
      }

      const mfCount=r.u();
      if(mfCount>MANUAL_FIELDS.length)throw fail("manual_fields_invalid");
      const manualFields=[];
      for(let i=0;i<mfCount;i++){
        const f=MANUAL_FIELDS[r.get(5)];
        if(!f)throw fail("manual_fields_invalid");
        manualFields.push(f);
      }

      let sideValues=null;
      if(r.get(1)===1){
        sideValues=JSON.parse(r.str());
      }

      const ovCount=r.u();
      let overrides={};
      if(ovCount>0){
        const rawOv=JSON.parse(r.str());
        if(!rawOv||typeof rawOv!=="object"||Array.isArray(rawOv))throw fail("invalid_overrides");
        for(const k of Object.keys(rawOv)){
          if(!OVERRIDE_FIELDS.includes(k))throw fail("unknown_override");
          overrides[k]=rawOv[k];
        }
      }

      const exercise={
        ...catalogEntry,
        ...overrides,
        exerciseId:catalogEntry.exerciseId,
        numericId:catalogEntry.numericId,
        syncRevision:catalogEntry.syncRevision,
        planPositionId,
        sets,
        baseSets:catalogEntry.sets,
        extraSets:Math.max(0,sets-catalogEntry.sets),
        side,
        previous,
        today,
        setStates,
        pain,
        ...(setPain!==null?{setPain}:{}),
        manual,
        manualFields,
        ...(sideValues!==null?{sideValues}:{})
      };
      decodedRows.push(exercise);
    }

    r.end();
    return {
      plan:{
        format:"B",
        version:FORMAT_VERSION,
        planId,
        name:"Plan ohne Patientendaten",
        date,
        notes,
        notesManual,
        editedAt,
        removedIds,
        exercises:decodedRows
      },
      selectedEntries,
      basisDigest
    };
  }

  function decode(codeOrUrl,catalogEntries){
    const {bodyBytes,integrity}=parsePayloadAndBody(codeOrUrl);
    if(!bytesEqual(sha256Sync(bodyBytes).subarray(0,8),integrity))throw fail("integrity_failed");
    const {plan,selectedEntries,basisDigest}=decodeBody(bodyBytes,catalogEntries);
    if(!bytesEqual(computeSelectedBasisSync(selectedEntries),basisDigest))throw fail("basis_mismatch");
    return plan;
  }

  async function decodeAsync(codeOrUrl,catalogEntries){
    const {bodyBytes,integrity}=parsePayloadAndBody(codeOrUrl);
    const calcInt=(await sha256Async(bodyBytes)).subarray(0,8);
    if(!bytesEqual(calcInt,integrity))throw fail("integrity_failed");
    const {plan,selectedEntries,basisDigest}=decodeBody(bodyBytes,catalogEntries);
    const calcBasis=await computeSelectedBasisAsync(selectedEntries);
    if(!bytesEqual(calcBasis,basisDigest))throw fail("basis_mismatch");
    return plan;
  }

  // Authorized single-shot Drive refresh adapter (no planId/patient/values leaked to refresh)
  async function decodeWithCatalog(codeOrUrl,catalogAdapter){
    if(!catalogAdapter||typeof catalogAdapter.readLocal!=="function"){
      throw fail("catalog_adapter_missing");
    }
    const localEntries=await catalogAdapter.readLocal();
    let initialError;
    try{
      return await decodeAsync(codeOrUrl,localEntries);
    }catch(err){
      if(!["missing_entry","basis_mismatch"].includes(err.code||err.message))throw err;
      initialError=err;
    }
    if(typeof catalogAdapter.isOnline==="function"&&catalogAdapter.isOnline()!==true){
      throw fail("offline");
    }
    if(typeof catalogAdapter.refresh!=="function")throw initialError;
    const refreshed=await catalogAdapter.refresh("cockpit_missing_exercise");
    if(refreshed===false)throw fail("catalog_refresh_unavailable");
    const nextEntries=await catalogAdapter.readLocal();
    return decodeAsync(codeOrUrl,nextEntries);
  }

  function makeUrl(code,base){
    const url=new URL(base||"https://kayus24.github.io/kgg/kgg-update/index.html");
    if(url.protocol!=="http:"&&url.protocol!=="https:")throw fail("link_base_invalid");
    url.searchParams.set("cockpit",code);
    url.hash="";
    return url.toString();
  }

  return Object.freeze({
    PREFIX,
    FORMAT_VERSION,
    MAX_CODE_CHARS,
    MAX_PAYLOAD_BYTES,
    MAX_EXERCISES,
    MAX_SETS,
    createNumericIdRegistry,
    computeSelectedBasisSync,
    computeSelectedBasisAsync,
    encode,
    encodeAsync,
    decode,
    decodeAsync,
    decodeWithCatalog,
    makeUrl,
    extractCode
  });
});
