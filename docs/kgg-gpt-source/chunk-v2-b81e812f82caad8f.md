<!-- KGG PATCH START kgg-v082-therapy-cockpit -->
<!-- Therapie-Cockpit fuer begleitete Plaene -->
<style id="kgg-therapy-cockpit-style">
  /* KGG Therapie-Cockpit v1: full-screen tablet view, no persistent patient data. */
  #kggTherapyCockpitRoot{display:none;position:fixed;inset:0;z-index:2147481000;box-sizing:border-box;background:#eef2f7;color:#17233a;font:15px/1.35 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}
  body.kggTherapyCockpitOpen #kggTherapyCockpitRoot{display:block;}
  body.kggTherapyCockpitOpen .app,body.kggTherapyCockpitOpen .footerActions,body.kggTherapyCockpitOpen .tabletSideMenu,body.kggTherapyCockpitOpen .tabletSideBackdrop,body.kggTherapyCockpitOpen .tabletPackageOverlay,body.kggTherapyCockpitOpen .tabletPackageShade{visibility:hidden!important;pointer-events:none!important;}
  .kgg-tc-shell{height:100%;min-height:0;display:grid;grid-template-rows:auto minmax(0,1fr) auto;overflow:hidden;background:linear-gradient(180deg,#f8fafc 0%,#eef2f7 100%);}
  .kgg-tc-header{display:flex;align-items:center;gap:12px;min-height:64px;padding:10px max(14px,env(safe-area-inset-left,0px)) 10px max(14px,env(safe-area-inset-right,0px));padding-left:max(14px,env(safe-area-inset-left,0px));padding-right:max(14px,env(safe-area-inset-right,0px));background:#fff;border-bottom:1px solid #dbe3ee;box-shadow:0 2px 9px rgba(24,42,73,.08);}
  .kgg-tc-title{min-width:0;flex:1;display:flex;align-items:center;gap:9px;}
  .kgg-tc-title strong{font-size:clamp(18px,2.2vw,25px);letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
  .kgg-tc-title small{color:#64748b;white-space:nowrap;}
  .kgg-tc-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end;}
  .kgg-tc-btn{appearance:none;border:1px solid #cbd5e1;border-radius:11px;background:#fff;color:#1e293b;min-height:44px;padding:8px 13px;font:700 14px/1 system-ui,sans-serif;cursor:pointer;touch-action:manipulation;}
  .kgg-tc-btn:hover{background:#f8fafc;}
  .kgg-tc-btn:focus-visible,.kgg-tc-field:focus-visible,.kgg-tc-card-toggle:focus-visible{outline:3px solid #8bc5ff;outline-offset:2px;}
  .kgg-tc-btn.primary{border-color:#2563eb;background:#2563eb;color:#fff;box-shadow:0 2px 6px rgba(37,99,235,.22);}
  .kgg-tc-btn.danger{border-color:#fecaca;color:#b91c1c;background:#fff7f7;}
  .kgg-tc-board{min-height:0;overflow:auto;padding:14px max(14px,env(safe-area-inset-right,0px)) 16px max(14px,env(safe-area-inset-left,0px));}
  .kgg-tc-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;align-items:stretch;min-height:100%;}
  .kgg-tc-grid.one{grid-template-columns:minmax(0,1fr);}
  .kgg-tc-grid.two{grid-template-columns:repeat(2,minmax(0,1fr));}
  .kgg-tc-card{min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden;background:#fff;border:1px solid #d8e1ec;border-top:5px solid var(--tc-color,#2563eb);border-radius:15px;box-shadow:0 3px 12px rgba(23,35,58,.08);}
  .kgg-tc-card-head{display:flex;gap:8px;align-items:flex-start;padding:12px 12px 10px;border-bottom:1px solid #e5eaf1;}
  .kgg-tc-avatar{flex:0 0 38px;width:38px;height:38px;border-radius:12px;display:grid;place-items:center;color:#fff;background:var(--tc-color,#2563eb);font-weight:800;font-size:17px;}
  .kgg-tc-card-title{min-width:0;flex:1;}
  .kgg-tc-card-title strong{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:16px;}
  .kgg-tc-card-title small{display:block;margin-top:2px;color:#64748b;font-size:12px;}
  .kgg-tc-card-tools{display:flex;gap:4px;align-items:center;}
  .kgg-tc-icon-btn{width:40px;height:40px;padding:0;border:1px solid #d9e2ec;border-radius:10px;background:#fff;color:#475569;font-size:19px;cursor:pointer;touch-action:manipulation;}
  .kgg-tc-progress{height:6px;margin:0 12px 10px;background:#e7edf4;border-radius:9px;overflow:hidden;}
  .kgg-tc-progress span{display:block;height:100%;width:0;background:var(--tc-color,#2563eb);border-radius:inherit;transition:width .16s ease;}
  .kgg-tc-card-body{min-height:0;flex:1;display:flex;flex-direction:column;}
  .kgg-tc-scroll{min-height:0;overflow:auto;padding:0 10px 12px;overscroll-behavior:contain;}
  .kgg-tc-exercise{border:1px solid #e0e7ef;border-radius:12px;margin:8px 0;background:#fbfdff;overflow:visible;}
  .kgg-tc-exercise.open{border-color:#bfd5ed;background:#fff;box-shadow:0 2px 7px rgba(30,64,95,.07);}
  .kgg-tc-card-toggle{display:flex;align-items:center;gap:9px;width:100%;min-height:58px;padding:9px 10px;border:0;background:transparent;color:inherit;text-align:left;cursor:pointer;touch-action:manipulation;}
  .kgg-tc-thumb{flex:0 0 38px;width:38px;height:38px;border-radius:9px;display:grid;place-items:center;background:#dcecff;color:#2563eb;font-weight:800;overflow:hidden;}
  .kgg-tc-thumb img{width:100%;height:100%;object-fit:cover;display:block;}
  .kgg-tc-exercise-summary{min-width:0;flex:1;}
  .kgg-tc-exercise-summary strong{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;}
  .kgg-tc-exercise-summary small{display:block;color:#64748b;font-size:11px;margin-top:2px;}
  .kgg-tc-chevron{color:#64748b;font-size:19px;line-height:1;}
  .kgg-tc-exercise-detail{padding:0 9px 10px;}
  .kgg-tc-values-head,.kgg-tc-set-row{display:grid;grid-template-columns:34px minmax(0,1fr) minmax(0,1fr);gap:7px;align-items:center;}
  .kgg-tc-values-head{padding:0 0 5px;color:#64748b;font-size:10px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;}
  .kgg-tc-values-head span:nth-child(2){color:#94a3b8;}
  .kgg-tc-values-head span:nth-child(3){color:#2563eb;}
  .kgg-tc-set-row{padding:5px 0;border-top:1px solid #edf1f5;}
  .kgg-tc-set-no{color:#64748b;font-size:12px;font-weight:700;}
  .kgg-tc-prev{min-height:40px;display:flex;align-items:center;justify-content:center;padding:4px 5px;border-radius:8px;background:#eef1f4;color:#8a96a5;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
  .kgg-tc-field{min-width:0;min-height:42px;padding:5px 6px;border:1px solid #bfdbfe;border-radius:9px;background:#fff;color:#0f172a;font:700 14px/1.1 system-ui,sans-serif;text-align:center;cursor:pointer;touch-action:manipulation;}
  .kgg-tc-field.active{border-color:#2563eb;box-shadow:0 0 0 3px rgba(37,99,235,.16);background:#eff6ff;}
  .kgg-tc-field.empty{color:#94a3b8;font-weight:600;}
  .kgg-tc-pad{grid-column:2 / 4;margin:5px 0 3px;padding:7px;border:1px solid #bfdbfe;border-radius:11px;background:#eff6ff;}
  .kgg-tc-pad-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;color:#1d4ed8;font-size:11px;font-weight:800;}
  .kgg-tc-pad-modes{display:flex;gap:5px;}
  .kgg-tc-pad-mode{min-height:30px;padding:4px 8px;border:1px solid #bfdbfe;border-radius:7px;background:#fff;color:#1d4ed8;font:700 11px/1 system-ui,sans-serif;cursor:pointer;touch-action:manipulation;}
  .kgg-tc-pad-mode.active{background:#2563eb;color:#fff;border-color:#2563eb;}
  .kgg-tc-pad-keys{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:5px;}
  .kgg-tc-key{min-height:39px;padding:5px 3px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:#17233a;font:700 15px/1 system-ui,sans-serif;cursor:pointer;touch-action:manipulation;}
  .kgg-tc-key.action{color:#1d4ed8;background:#f8fbff;}
  .kgg-tc-card-foot{display:flex;gap:7px;align-items:center;padding:9px 12px;border-top:1px solid #e5eaf1;background:#fbfdff;}
  .kgg-tc-card-foot .kgg-tc-btn{flex:1;min-width:0;}
  .kgg-tc-empty{display:grid;place-items:center;min-height:100%;padding:30px;text-align:center;color:#64748b;}
  .kgg-tc-empty-box{max-width:460px;padding:25px;border:1px dashed #b8c7d9;border-radius:16px;background:#fff;box-shadow:0 2px 8px rgba(23,35,58,.05);}
  .kgg-tc-empty-box strong{display:block;color:#334155;font-size:18px;margin-bottom:7px;}
  .kgg-tc-notice{margin:0 0 10px;padding:9px 11px;border-radius:9px;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;font-size:13px;}
  .kgg-tc-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:52px;padding:7px max(14px,env(safe-area-inset-left,0px));padding-left:max(14px,env(safe-area-inset-left,0px));padding-right:max(14px,env(safe-area-inset-right,0px));background:#fff;border-top:1px solid #dbe3ee;}
  .kgg-tc-footer small{color:#64748b;}
  .kgg-tc-entry{display:none;}
  .kgg-tc-modal{position:fixed;inset:0;z-index:2;display:grid;place-items:center;padding:16px;background:rgba(15,23,42,.45);}
  .kgg-tc-modal[hidden]{display:none;}
  .kgg-tc-sheet{width:min(650px,100%);max-height:min(88dvh,720px);overflow:auto;padding:18px;border-radius:16px;background:#fff;box-shadow:0 18px 55px rgba(15,23,42,.28);}
  .kgg-tc-sheet h2{margin:0 0 5px;font-size:20px;}
  .kgg-tc-sheet p{margin:0 0 12px;color:#64748b;}
  .kgg-tc-input,.kgg-tc-output{display:block;width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:10px;padding:10px 11px;background:#fff;color:#0f172a;font:14px/1.4 system-ui,sans-serif;}
  .kgg-tc-input{min-height:90px;resize:vertical;}
  .kgg-tc-output{min-height:190px;resize:vertical;white-space:pre-wrap;}
  .kgg-tc-modal-actions{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:12px;}
  .kgg-tc-toast{position:fixed;left:50%;bottom:max(18px,env(safe-area-inset-bottom,0px));z-index:2147482000;transform:translate(-50%,12px);opacity:0;pointer-events:none;max-width:min(560px,calc(100vw - 28px));padding:10px 14px;border-radius:10px;background:#17233a;color:#fff;font:700 13px/1.3 system-ui,sans-serif;box-shadow:0 6px 18px rgba(15,23,42,.25);transition:opacity .16s ease,transform .16s ease;}
  .kgg-tc-toast.show{opacity:1;transform:translate(-50%,0);}
  @media (min-width:760px){
    .kgg-tc-entry.kgg-tc-entry-ready{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;min-width:78px;min-height:40px;height:40px;padding:5px 8px;border:1px solid #2563eb;border-radius:9px;background:#eff6ff;color:#1d4ed8;font:800 11px/1 system-ui,sans-serif;cursor:pointer;touch-action:manipulation;white-space:nowrap;}
    .kgg-tc-entry.kgg-tc-entry-ready:hover{background:#dbeafe;}
  }
  @media (min-width:760px) and (max-width:920px){
    /* Keep the nested entry from intercepting the base-data toggle hit target. */
    .kgg-tc-entry.kgg-tc-entry-ready{transform:translateX(calc(100% + 10px));}
  }
  @media (max-width:759px){
    .kgg-tc-grid,.kgg-tc-grid.one,.kgg-tc-grid.two{grid-template-columns:minmax(0,1fr);}
    .kgg-tc-header{align-items:flex-start;flex-wrap:wrap;}
    .kgg-tc-title{flex-basis:100%;}
    .kgg-tc-actions{width:100%;justify-content:stretch;}
    .kgg-tc-actions .kgg-tc-btn{flex:1;}
  }
</style>
<script id="kgg-therapy-cockpit-script">
(function(){
  "use strict";
  var PATCH_ID="kgg-v082-therapy-cockpit";
  var PREFIX="KGGTC1:";
  var PUBLIC_BASE="https://kayus24.github.io/kgg/kgg-update/index.html";
  var MAX_SLOTS=3;
  var MAX_EXERCISES=40;
  var MAX_CODE_CHARS=30000;
  var MAX_PAYLOAD_BYTES=100000; // Bounded inflate for portable links; legacy decoding remains supported.
  var BASE62="0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  var COLORS=["#2563eb","#0f766e","#c2410c"];
  var REGISTRY_ENTRIES=[
    ["01","abd","Abduktion Maschine","abd,abduktion,abductor,abduktor,hüft abduktion",3,"Wdh","kg"],
    ["02","add","Adduktion Maschine","add,adduktion,adduktor,adductor,hüft adduktion",3,"Wdh","kg"],
    ["03","legpress","Beinpresse","beinpresse,bein presse,leg press,presse",3,"Wdh","kg"],
    ["04","bridge","Bridging","bridge,bridging,beckenheben,glute bridge",3,"Wdh","kg"],
    ["05","copenhagen","Copenhagen Plank","copenhagen,adduktoren plank",3,"Zeit","keine"],
    ["06","bike","Ergometer / Bike","fahrrad,bike,ergometer,warmup,cardio,rad",1,"Zeit","Stufe/Watt"],
    ["07","fire","Fire Hydrants","fire hydrant,hydrants,vierfüßler abduktion",3,"Wdh","kg"],
    ["08","hipthrust","Hip Thrust","hip thrust,glute thrust",3,"Wdh","kg"],
    ["09","legcurl","Kniebeuger Maschine","kniebeuger,leg curl,hamstring curl,beinbeuger",3,"Wdh","kg"],
    ["0A","kneeext","Kniestrecker Maschine","kniestrecker,knieextension,beinstrecker,leg extension,knei ext",3,"Wdh","kg"],
    ["0B","row","Rudern","rudern,seated row,kabelrudern,ruderzug",3,"Wdh","kg"],
    ["0C","lat","Latziehen","latziehen,latzug,lat pulldown,pulldown,lat",3,"Wdh","kg"],
    ["0D","pallof","Pallof Press","pallof,pallof press,anti rotation",3,"Wdh","kg"],
    ["0E","plank","Plank","plank,blank,unterarmstütz,stütz",3,"Zeit","keine"],
    ["0F","squat","Squat","squat,kniebeuge,kniebeugen",3,"Wdh","kg"],
    ["0G","rdl","Romanian Deadlift","romanian deadlift,rdl,dead lift",3,"Wdh","kg"],
    ["0H","deadlift","Wadenheben","wadenheben,calf raise",3,"Wdh","kg"],
    ["0J","shoulder","Schulterpresse","schulter presse,shoulder press",3,"Wdh","kg"]
  ];
  var byId=Object.create(null),byKey=Object.create(null);
  function normalize(value){return String(value==null?"":value).toLowerCase().replace(/[ä]/g,"ae").replace(/[ö]/g,"oe").replace(/[ü]/g,"ue").replace(/[ß]/g,"ss").replace(/[^a-z0-9]+/g," ").trim();}
  function key(value){return normalize(value).replace(/\s+/g,"");}
  REGISTRY_ENTRIES.forEach(function(row){
    var item={id:row[0],key:row[1],name:row[2],aliases:row[3].split(","),sets:row[4],metricUnit:row[5],loadUnit:row[6],canonical:true};
    byId[item.id]=item;
    [item.key,item.name].concat(item.aliases).forEach(function(alias){var k=key(alias);if(k&&!byKey[k])byKey[k]=item;});
  });
  function registryLookup(value){
    var text=String(value==null?"":value).trim();
    if(byId[text])return byId[text];
    return byKey[key(text)]||null;
  }
  function stableIdForName(name){
    var numeric=parseInt(fnv(key(name)),36)>>>0,index=numeric%3844;
    return BASE62.charAt(Math.floor(index/62))+BASE62.charAt(index%62);
  }
  function ensureDerived(name,metadata){
    var cleanName=String(name||"").trim(),existing=registryLookup(cleanName);if(existing)return existing;
    var id=stableIdForName(cleanName),occupied=byId[id];
    if(occupied&&key(occupied.name)!==key(cleanName))throw error("exercise_id_collision");
    registerCanonical(cleanName,id,metadata||{});
    return byId[id];
  }
  function registerCanonical(name,id,metadata){
    var cleanName=String(name||"").trim();
    var cleanId=String(id||"").trim();
    if(cleanId.length!==2||cleanId.split("").some(function(ch){return BASE62.indexOf(ch)<0;}))throw error("exercise_id_invalid");
    if(!cleanName||cleanName.length>80)throw error("exercise_name_invalid");
    var existing=byId[cleanId],existingName=existing&&key(existing.name);
    if(existing&&existingName!==key(cleanName))throw error("exercise_id_conflict");
    var found=registryLookup(cleanName);
    if(found&&found.id!==cleanId)throw error("exercise_id_conflict");
    var item=existing||{id:cleanId,key:key(cleanName),name:cleanName,aliases:[],sets:3,metricUnit:"Wdh",loadUnit:"kg",canonical:true};
    if(metadata&&metadata.sets)item.sets=Math.max(1,Math.min(8,Number(metadata.sets)||3));
    if(metadata&&metadata.metricUnit)item.metricUnit=String(metadata.metricUnit).slice(0,12);
    if(metadata&&metadata.loadUnit)item.loadUnit=String(metadata.loadUnit).slice(0,12);
    if(!existing){byId[cleanId]=item;byKey[item.key]=item;}
    return {id:item.id,name:item.name,canonical:true};
  }
  function error(code,message){var err=new Error(message||code);err.code=code;return err;}
  function utf8(value){
    var text=String(value==null?"":value);
    if(typeof TextEncoder!=="undefined")return new TextEncoder().encode(text);
    var encoded=unescape(encodeURIComponent(text)),out=new Uint8Array(encoded.length);
    for(var i=0;i<encoded.length;i++)out[i]=encoded.charCodeAt(i);
    return out;
  }
  function fromUtf8(bytes){
    if(typeof TextDecoder!=="undefined")return new TextDecoder().decode(bytes);
    var text="";for(var i=0;i<bytes.length;i++)text+=String.fromCharCode(bytes[i]);
    return decodeURIComponent(escape(text));
  }
  function b64Encode(bytes){
    var binary="";
    for(var i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));
    return btoa(binary).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
  }
  function b64Decode(value){
    var text=String(value||"");
    if(!/^[A-Za-z0-9_-]+$/.test(text)||text.length%4===1)throw error("invalid_base64");
    var padded=text.replace(/-/g,"+").replace(/_/g,"/");while(padded.length%4)padded+="=";
    var binary;try{binary=atob(padded);}catch(e){throw error("invalid_base64");}
    var bytes=new Uint8Array(binary.length);for(var i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return bytes;
  }
  function fnv(value){
    var bytes=utf8(value),hash=2166136261;
    for(var i=0;i<bytes.length;i++){hash^=bytes[i];hash=Math.imul(hash,16777619)>>>0;}
    return hash.toString(36);
  }
  /* Name masking is reversible non-cleartext obfuscation, not cryptographic confidentiality. */
  function obfuscateName(name){var bytes=utf8(name),masked=new Uint8Array(bytes.length);for(var i=0;i<bytes.length;i++)masked[i]=bytes[i]^0x5a;return b64Encode(masked);}
  function revealName(value){var masked=b64Decode(value),bytes=new Uint8Array(masked.length);for(var i=0;i<masked.length;i++)bytes[i]=masked[i]^0x5a;return fromUtf8(bytes);}
  function cleanName(value){var text=String(value==null?"":value).trim();if(!text||text.length>80)throw error("name_invalid");return text;}
  function cleanPlanId(value){var text=String(value==null?"":value).trim();if(text.length>80)throw error("plan_id_invalid");return text;}
  function cleanDate(value){var text=String(value||"").slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(text)?text:new Date().toISOString().slice(0,10);}
  function cleanValue(value){
    if(value==null||value==="")return "";
    var text=String(value).trim().replace(",",".");
    if(text.length>12||!/^(?:\d{1,6}(?:\.\d{0,2})?|\.\d{1,2})$/.test(text))throw error("value_out_of_range");
    return text;
  }
  function cleanUnit(value,fallback){var text=String(value||fallback||"").trim().slice(0,12);if(!text||/[^\wÄÖÜäöüß+\/-]/.test(text))return String(fallback||"").slice(0,12);return text;}
  function cleanOptionalText(value,max){var text=String(value==null?"":value).trim();return text.slice(0,max||160);}
  function cleanNotes(value){return String(value==null?"":value).replace(/\u0000/g,"").slice(0,2000);}
  var MANUAL_FIELDS=["name","nameDe","nameEn","sets","side","loadUnit","metricUnit","weightUnit","unit","measure","startLoad","startMetric","videoUrl","videoLabel","media","progressionGroupId","progressionVariants","activeProgressionId"];
  function manualCells(value,count){return Array.from({length:count},function(_,i){return [!!(value&&value[i]&&value[i][0]),!!(value&&value[i]&&value[i][1])];});}
  function germanNameField(value){return typeof value==="string"&&value.length<=200&&!/[\x00-\x1f\x7f]/.test(value)?{nameDe:value.trim()}:{};}
  function cleanEnglishName(value){var text=String(value).trim();if(text.length>200)throw error("english_name_invalid");return text;}
  function cleanVideoUrl(value){var text=cleanOptionalText(value,500);return /^(?:https?:\/\/)/i.test(text)?text:"";}
  function cleanMediaList(value){
    if(!Array.isArray(value))return [];
    return value.slice(0,4).map(function(item){
      if(!item||typeof item!=="object")return null;
      var out={};["id","type","mimeType","label","name","encryptedSize","compressedSize","originalSize"].forEach(function(field){if(item[field]!=null)out[field]=cleanOptionalText(item[field],field.indexOf("Size")>-1?24:160);});
      if(/^https?:\/\//i.test(String(item.downloadUrl||"")))out.downloadUrl=cleanOptionalText(item.downloadUrl,1000);
      return Object.keys(out).length?out:null;
    }).filter(Boolean);
  }
  function cleanProgressionVariants(value,group){
    if(!Array.isArray(value))return [];
    return value.slice(0,12).map(function(item,index){
      item=item&&typeof item==="object"?item:{};
      return {id:cleanOptionalText(item.id||item.variantId||("pv_"+index),80),groupId:cleanOptionalText(item.groupId||group,80),name:cleanOptionalText(item.name||item.title||("Progressionsstufe "+(index+1)),80),...germanNameField(item.nameDe),...(typeof item.nameEn==="string"?{nameEn:cleanEnglishName(item.nameEn)}:{}),order:index,sourceId:cleanOptionalText(item.sourceId||item.bankId||"",80),sourceName:cleanOptionalText(item.sourceName||"",80),media:cleanMediaList(item.media)};
    }).filter(function(item){return !!item.name;});
  }
  function cleanSetCount(value){var count=Number(value);if(!Number.isFinite(count))count=3;return Math.max(1,Math.min(8,Math.round(count)));}
  function valuePair(value){
    if(Array.isArray(value))return [cleanValue(value[0]),cleanValue(value[1])];
    if(value&&typeof value==="object")return [cleanValue(value.load!=null?value.load:value.l),cleanValue(value.metric!=null?value.metric:value.r)];
    return ["",""];
  }
  function valueArray(source,count,fallback){
    var list=Array.isArray(source)?source:[];
    var out=[];for(var i=0;i<count;i++)out.push(valuePair(list[i]||fallback||["","" ]));return out;
  }
  function exerciseInput(item){
    var raw=item||{},reference=raw.id||raw.exerciseId||raw.sourceId||raw.bankId||"",ref=registryLookup(reference||raw.name);
    if(!ref&&raw.name&&(!reference||String(reference).length!==2))ref=ensureDerived(raw.name,raw);
    if(!ref)throw error("unknown_exercise_id");
    var sets=cleanSetCount(raw.sets||ref.sets),prevSource=raw.previous||raw.prev||raw.lastValues||raw.cockpitPrevious||raw.scanSets;
    var fallback=[raw.startLoad||raw.load||"",raw.startMetric||raw.metric||""];
    var previous=valueArray(prevSource,sets,fallback),today=valueArray(raw.today||raw.current||raw.cockpitToday,sets,previous[0]);
    var todayProvided=Array.isArray(raw.today)||Array.isArray(raw.current)||Array.isArray(raw.cockpitToday);
    if(!todayProvided)today=previous.map(function(pair){return pair.slice();});
    var group=cleanOptionalText(raw.progressionGroupId||"",80),variants=cleanProgressionVariants(raw.progressionVariants,group),activeProgressionId=cleanOptionalText(raw.activeProgressionId||raw.progressionVariantId||"",80);
    if(variants.length){if(!activeProgressionId)activeProgressionId=variants[0].id;if(!variants.some(function(item){return item.id===activeProgressionId;}))throw error("progression_id_invalid");}
    else if(activeProgressionId)throw error("progression_id_invalid");
    var result={id:ref.id,name:cleanOptionalText(raw.name||ref.name,80)||ref.name,...germanNameField(raw.nameDe),...(typeof raw.nameEn==="string"?{nameEn:cleanEnglishName(raw.nameEn)}:{}),sets:sets,side:String(raw.side||raw.sides||"BI")==="LR"?"LR":"BI",loadUnit:cleanUnit(raw.loadUnit||raw.weightUnit,ref.loadUnit),metricUnit:cleanUnit(raw.metricUnit||raw.unit,ref.metricUnit),previous:previous,today:today,weightUnit:cleanUnit(raw.weightUnit||raw.loadUnit,ref.loadUnit),unit:cleanOptionalText(raw.unit||raw.metricUnit||ref.metricUnit,12),measure:String(raw.measure||"")==="zeit"?"zeit":"wdh",startLoad:cleanOptionalText(raw.startLoad||"",24),startMetric:cleanOptionalText(raw.startMetric||"",24),videoUrl:cleanVideoUrl(raw.videoUrl),videoLabel:cleanOptionalText(raw.videoLabel||"Video öffnen",120)||"Video öffnen",media:cleanMediaList(raw.media),progressionGroupId:group,progressionVariants:variants,activeProgressionId:activeProgressionId};
    if(Array.isArray(raw.manual))result.manual=manualCells(raw.manual,sets);
    if(Array.isArray(raw.manualFields))result.manualFields=raw.manualFields.filter(function(field){return MANUAL_FIELDS.indexOf(field)>=0;});
    // Stable bank identity is transport metadata; V1 rows do not serialize it.
    if(typeof raw.bankId==="string"&&raw.bankId.length>2&&raw.bankId.length<=80)result.bankId=raw.bankId;
    return result;
  }
  function compactExerciseExtras(ex){
    var extra={};
    if(ex.name)extra.n=cleanOptionalText(ex.name,80);
    var german=germanNameField(ex.nameDe);if(typeof german.nameDe==="string")extra.nd=german.nameDe;
    if(typeof ex.nameEn==="string")extra.ne=cleanEnglishName(ex.nameEn);
    if(ex.measure)extra.m=String(ex.measure)==="zeit"?"zeit":"wdh";
    if(ex.startLoad)extra.l=cleanOptionalText(ex.startLoad,24);
    if(ex.startMetric)extra.r=cleanOptionalText(ex.startMetric,24);
    if(ex.videoUrl)extra.v=cleanVideoUrl(ex.videoUrl);
    if(ex.videoLabel&&ex.videoLabel!=="Video öffnen")extra.vl=cleanOptionalText(ex.videoLabel,120);
    if(ex.media&&ex.media.length)extra.md=cleanMediaList(ex.media);
    if(ex.progressionGroupId||ex.progressionVariants&&ex.progressionVariants.length){extra.g=cleanOptionalText(ex.progressionGroupId,80);extra.pv=cleanProgressionVariants(ex.progressionVariants,extra.g);if(ex.activeProgressionId)extra.a=cleanOptionalText(ex.activeProgressionId,80);}
    if(ex.manual&&ex.manual.some(function(pair){return pair[0]||pair[1];}))extra.o=ex.manual;
    if(ex.manualFields&&ex.manualFields.length)extra.f=ex.manualFields;
    return Object.keys(extra).length?extra:null;
  }
  function encodePayload(input){
    var source=input||{},items=Array.isArray(source.exercises)?source.exercises:[];
    if(!items.length||items.length>MAX_EXERCISES)throw error("exercise_count_invalid");
    var ids=Object.create(null),encodedExercises=items.map(function(item){
      var ex=exerciseInput(item);if(ids[ex.id])throw error("duplicate_exercise_id");ids[ex.id]=true;
      var row={i:ex.id,s:ex.sets,q:ex.side,u:ex.loadUnit,m:ex.metricUnit,p:ex.previous,t:ex.today},extra=compactExerciseExtras(ex);if(extra)row.x=extra;return row;
    });
    if(source.notes!=null||source.notesManual||source.editedAt||source.removedIds&&source.removedIds.length){
      encodedExercises[0].x=encodedExercises[0].x||{};
      encodedExercises[0].x.c={n:obfuscateName(cleanNotes(source.notes)),m:!!source.notesManual,u:Number(source.editedAt)||0,r:Array.isArray(source.removedIds)?source.removedIds.slice(0,MAX_EXERCISES).filter(function(id){return typeof id==="string"&&id.length===2;}):[]};
    }
    var body={v:1,p:cleanPlanId(source.planId||source.id||""),n:obfuscateName(cleanName(source.name||source.patientName||"")),d:cleanDate(source.date),e:encodedExercises};
    var payload={v:body.v,p:body.p,n:body.n,d:body.d,e:body.e,h:fnv(JSON.stringify(body))};
    var bytes=utf8(JSON.stringify(payload)),plain=b64Encode(bytes),packed="";
    if(window.fflate&&typeof window.fflate.deflateSync==="function"){
      packed="z"+b64Encode(window.fflate.deflateSync(bytes,{level:6}));
    }
    var code=PREFIX+(packed&&packed.length<plain.length?packed:plain);
    if(code.length>MAX_CODE_CHARS)throw error("link_too_large");
    return code;
  }
  function validateValueList(value,count){
    if(!Array.isArray(value)||value.length!==count)throw error("set_structure_invalid");
    return value.map(function(pair){if(!Array.isArray(pair)||pair.length!==2)throw error("set_structure_invalid");return [cleanValue(pair[0]),cleanValue(pair[1])];});
  }
  function decodeCode(code){
    var text=String(code||"").trim();if(/^https?:\/\//i.test(text))text=extractCode(text)||"";
    if(text.slice(0,PREFIX.length).toUpperCase()!==PREFIX)throw error("invalid_format");
    var body=text.slice(PREFIX.length);if(!body||body.length>MAX_CODE_CHARS)throw error("invalid_format");
    var parsed;try{
      var compressed=body.charAt(0)==="z",bytes;
      if(compressed){
        if(!window.fflate||typeof window.fflate.inflateSync!=="function")throw error("invalid_payload");
        bytes=window.fflate.inflateSync(b64Decode(body.slice(1)),{out:new Uint8Array(MAX_PAYLOAD_BYTES+1)});
      }else bytes=b64Decode(body);
      if(bytes.length>MAX_PAYLOAD_BYTES)throw error("invalid_payload");
      parsed=JSON.parse(fromUtf8(bytes));
    }catch(e){throw error("invalid_payload");}
    if(!parsed||parsed.v!==1||typeof parsed.h!=="string"||!Array.isArray(parsed.e)||parsed.e.length<1||parsed.e.length>MAX_EXERCISES)throw error("invalid_payload");
    var unsigned={v:parsed.v,p:String(parsed.p||""),n:String(parsed.n||""),d:String(parsed.d||""),e:parsed.e};
    if(fnv(JSON.stringify(unsigned))!==parsed.h)throw error("integrity_failed");
    var name;try{name=cleanName(revealName(parsed.n));}catch(e){throw error("name_decode_failed");}
    var ids=Object.create(null),exercises=parsed.e.map(function(raw){
      if(!raw||typeof raw.i!=="string"||raw.i.length!==2)throw error("unknown_exercise_id");
      if(!byId[raw.i]&&raw.x&&raw.x.n&&stableIdForName(raw.x.n)===raw.i)ensureDerived(raw.x.n,{sets:raw.s,loadUnit:raw.u,metricUnit:raw.m});
      if(!byId[raw.i])throw error("unknown_exercise_id");
      if(ids[raw.i])throw error("duplicate_exercise_id");ids[raw.i]=true;
      var ref=byId[raw.i],sets=cleanSetCount(raw.s),extra=raw.x&&typeof raw.x==="object"?raw.x:{};if(sets!==Number(raw.s))throw error("set_structure_invalid");
      if(raw.q!=="BI"&&raw.q!=="LR")throw error("set_structure_invalid");
      return exerciseInput({id:raw.i,name:extra.n||ref.name,...germanNameField(extra.nd),...(typeof extra.ne==="string"?{nameEn:extra.ne}:{}),sets:sets,side:raw.q,loadUnit:raw.u,metricUnit:raw.m,weightUnit:raw.u,unit:raw.m,measure:extra.m,startLoad:extra.l,startMetric:extra.r,videoUrl:extra.v,videoLabel:extra.vl,media:extra.md,progressionGroupId:extra.g,progressionVariants:extra.pv,activeProgressionId:extra.a,previous:validateValueList(raw.p,sets),today:validateValueList(raw.t,sets),manual:extra.o,manualFields:extra.f});
    });
    var result={version:1,planId:cleanPlanId(parsed.p),name:name,date:cleanDate(parsed.d),exercises:exercises},resume=parsed.e[0].x&&parsed.e[0].x.c;
    if(resume){if(typeof resume.n!=="string"||resume.n.length>12000||!Number.isFinite(resume.u)||resume.u<0)throw error("resume_invalid");result.notes=resume.n?cleanNotes(revealName(resume.n)):"";result.notesManual=!!resume.m;result.editedAt=resume.u;result.removedIds=Array.isArray(resume.r)?resume.r.filter(function(id){return typeof id==="string"&&id.length===2;}).slice(0,MAX_EXERCISES):[];}
    return result;
  }
  /* B10 optional compact, bank-verified browser codec. V1 is unchanged/default. */
  var V2_FIELDS=["name","nameDe","nameEn","loadUnit","metricUnit","unit","weightUnit","measure","startLoad","startMetric","videoUrl","videoLabel","media","progressionGroupId","progressionVariants","activeProgressionId"];
  function v2Identity(value){return String(value==null?"":value).normalize("NFKC").trim().toLocaleLowerCase("de-DE");}
  function v2Signature(bank){return fnv(String(bank.id)+"\u0000"+v2Identity(bank.name));}
  function v2BankIndex(){
    var shared=window.KGGSharedBank;
    if(!shared||typeof shared.exportPayload!=="function")throw error("bank_provider_missing");
    var payload=shared.exportPayload(),items=payload&&payload.exercises;
    if(!Array.isArray(items)||items.length>5000)throw error("bank_provider_invalid");
    var ids=Object.create(null),names=Object.create(null),shortIds=Object.create(null);
    items.forEach(function(item){
      if(!item||typeof item!=="object")throw error("invalid_bank_entry");
      var id=String(item.id||"").trim(),name=String(item.name||"").trim();
      if(!id||id.length>80||!name||name.length>80)throw error("invalid_bank_entry");
      if(Object.prototype.hasOwnProperty.call(ids,id))throw error("duplicate_bank_id");
      var bank=localBankEntry(item),shortId=String(bank.cockpitId||""),k=v2Identity(name);
      // Only a plan with this very exercise has no V2 link then, see v2BankForExercise.
      if(!shortId){ids[id]=bank;(names[k]||(names[k]=[])).push(bank);return;}
      if(shortId.length!==2)throw error("cockpit_id_mismatch");
      if(Object.prototype.hasOwnProperty.call(shortIds,shortId))throw error("duplicate_cockpit_id");
      ids[id]=bank;shortIds[shortId]=id;
      (names[k]||(names[k]=[])).push(bank);
    });
    return {ids:ids,names:names};
  }
  function v2BankForExercise(ex,index){
    var explicit=String(ex.bankId||ex.sourceId||"").trim(),row=explicit?index.ids[explicit]:null;
    if(explicit&&!row)throw error("bank_id_not_found");
    if(!row){var candidates=index.names[v2Identity(ex.name)]||[];if(candidates.length!==1)throw error("bank_ref_missing_or_ambiguous");row=candidates[0];}
    if(v2Identity(row.name)!==v2Identity(ex.name))throw error("bank_identity_mismatch");
    if(String(row.cockpitId)!==String(ex.id))throw error("cockpit_id_mismatch");
    return row;
  }
  function v2ManualBits(manual,sets){
    var bits=0;for(var i=0;i<sets;i++)for(var j=0;j<2;j++)if(manual&&manual[i]&&manual[i][j])bits|=1<<(2*i+j);
    return bits;
  }
  function v2ManualFromBits(bits,sets){
    if(!Number.isInteger(bits)||bits<0||bits>=Math.pow(2,sets*2))throw error("manual_bits_invalid");
