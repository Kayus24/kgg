      pdfSetFont(doc,9.6,'normal');
      pdfText(doc,pdfShort(meta.join('  |  '),118),x+5,y+18.3);
      pdfSetFont(doc,8.2,'normal');
      pdfText(doc,'Trainingstage 1 bis 6 - bitte Werte nach jedem Training notieren.',x+5,y+27.2);
      y+=cardH+layout.gap;
    };
    startPage();
    if(!exercises.length){
      pdfSetFont(doc,14,'bold');
      pdfText(doc,'Keine Uebungen im Plan.',layout.margin+5,y+12);
    }else{
      exercises.forEach(drawCard);
    }
    pdfResetInk(doc);
    pdfSetFont(doc,6.5,'normal');
    pdfText(doc,PDF_RUNTIME_FINGERPRINT,layout.margin,layout.pageH-3.2);
  }

  function pdfBytesFromBinaryString(pdf){
    const bytes=new Uint8Array(pdf.length);
    for(let i=0;i<pdf.length;i++)bytes[i]=pdf.charCodeAt(i)&255;
    return bytes;
  }
  function pdfBlobFromDoc(doc){
    if(!doc)return null;
    if(typeof doc.output==='function'){
      try{
        const blob=doc.output('blob');
        if(blob instanceof Blob)return blob;
      }catch(e){}
      try{
        const buffer=doc.output('arraybuffer');
        if(buffer)return new Blob([buffer],{type:'application/pdf'});
      }catch(e){}
      try{
        const text=doc.output();
        if(typeof text==='string')return new Blob([pdfBytesFromBinaryString(text)],{type:'application/pdf'});
      }catch(e){}
    }
    if(typeof doc._buildPdf==='function'){
      try{return new Blob([pdfBytesFromBinaryString(doc._buildPdf())],{type:'application/pdf'});}catch(e){}
    }
    return null;
  }
  function downloadPdfBlob(blob,filename){
    if(!blob)return;
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;
    a.download=filename||'kgg_trainingsplan.pdf';
    document.body.appendChild(a);
    a.click();
    setTimeout(()=>{URL.revokeObjectURL(url);a.remove();},1000);
  }
  function pdfBlobToBase64(blob){
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(String(reader.result||'').split(',')[1]||'');
      reader.onerror=()=>reject(reader.error||new Error('PDF konnte nicht gelesen werden.'));
      reader.readAsDataURL(blob);
    });
  }
  function nativePdfBridge(){
    return window.KGGNativePdf&&window.KGGNativePdf.available?window.KGGNativePdf:null;
  }
  async function sendPdfToNative(action){
    if(!currentPdfPreview||!currentPdfPreview.blob)return false;
    const bridge=nativePdfBridge();
    if(!bridge)return false;
    try{
      const base64=await pdfBlobToBase64(currentPdfPreview.blob);
      if(action==='download'&&typeof bridge.download==='function')return !!bridge.download(currentPdfPreview.filename,base64);
      if(action==='print'&&typeof bridge.print==='function')return !!bridge.print(currentPdfPreview.filename,base64);
      if(typeof bridge.open==='function')return !!bridge.open(currentPdfPreview.filename,base64);
    }catch(err){console.warn('Native PDF-Aktion fehlgeschlagen:',err);}
    return false;
  }
  let currentPdfPreview=null;
  let pdfPreviewFallbackTimer=null;
  function setPdfPreviewFallbackVisible(isVisible){
    const fallback=$('pdfPreviewFallback');
    if(fallback)fallback.classList.toggle('hidden',!isVisible);
  }
  function shouldUsePdfMobileBridge(){
    return !!(window.matchMedia && (window.matchMedia('(pointer: coarse)').matches || window.matchMedia('(max-width: 700px)').matches));
  }
  function setPdfMobileBridgeVisible(isVisible){
    const bridge=$('pdfPreviewMobileBridge');
    const modal=$('pdfPreviewModal');
    if(bridge)bridge.classList.toggle('hidden',!isVisible);
    if(modal)modal.classList.toggle('pdfPreviewModalMobile',isVisible);
  }
  function openPdfPreview(result){
    if(!result||!result.blob)return;
    if(currentPdfPreview&&currentPdfPreview.url)URL.revokeObjectURL(currentPdfPreview.url);
    if(pdfPreviewFallbackTimer)clearTimeout(pdfPreviewFallbackTimer);
    const url=URL.createObjectURL(result.blob);
    currentPdfPreview={url,blob:result.blob,filename:result.filename||'kgg_trainingsplan.pdf'};
    const frame=$('pdfPreviewFrame');
    const useMobileBridge=shouldUsePdfMobileBridge();
    setPdfPreviewFallbackVisible(false);
    setPdfMobileBridgeVisible(useMobileBridge);
    if(frame){frame.src=useMobileBridge?'about:blank':url;frame.onerror=()=>setPdfPreviewFallbackVisible(true);}
    const notice=$('pdfPreviewNotice');
    if(notice)notice.textContent=useMobileBridge?'PDF bereit. Öffnen oder herunterladen.':'PDF bereit. Drucken oder herunterladen.';
    $('pdfPreviewModal').classList.add('open');
    if(!useMobileBridge){
      pdfPreviewFallbackTimer=setTimeout(()=>{
        if(currentPdfPreview)setPdfPreviewFallbackVisible(true);
      },1200);
    }
  }
  function closePdfPreview(){
    if(pdfPreviewFallbackTimer)clearTimeout(pdfPreviewFallbackTimer);
    pdfPreviewFallbackTimer=null;
    $('pdfPreviewModal').classList.remove('open');
    const frame=$('pdfPreviewFrame');
    if(frame)frame.src='about:blank';
    setPdfPreviewFallbackVisible(false);
    setPdfMobileBridgeVisible(false);
    if(currentPdfPreview&&currentPdfPreview.url)URL.revokeObjectURL(currentPdfPreview.url);
    currentPdfPreview=null;
  }
  async function printCurrentPdfPreview(){
    if(await sendPdfToNative('print'))return;
    if(shouldUsePdfMobileBridge()){
      openCurrentPdfPreviewTab();
      return;
    }
    const frame=$('pdfPreviewFrame');
    try{
      if(frame&&frame.contentWindow){frame.contentWindow.focus();frame.contentWindow.print();return;}
    }catch(e){}
    if(currentPdfPreview&&currentPdfPreview.url){
      const win=window.open(currentPdfPreview.url,'_blank');
      if(win)setTimeout(()=>{try{win.focus();win.print();}catch(e){}},600);
    }
  }
  async function downloadCurrentPdfPreview(){
    if(await sendPdfToNative('download'))return;
    if(currentPdfPreview)downloadPdfBlob(currentPdfPreview.blob,currentPdfPreview.filename);
  }
  function openPdfUrlCrossBrowser(url){
    if(!url)return false;
    try{
      const win=window.open('','_blank');
      if(win){
        try{win.opener=null;}catch(e){}
        win.location.href=url;
        return true;
      }
    }catch(e){}
    try{
      const a=document.createElement('a');
      a.href=url;
      a.target='_blank';
      a.rel='noopener';
      document.body.appendChild(a);
      a.click();
      setTimeout(()=>a.remove(),1000);
      return true;
    }catch(e){}
    return false;
  }
  async function openCurrentPdfPreviewTab(){
    if(!currentPdfPreview||!currentPdfPreview.url)return;
    if(await sendPdfToNative('open'))return;
    if(!openPdfUrlCrossBrowser(currentPdfPreview.url)){
      downloadPdfBlob(currentPdfPreview.blob,currentPdfPreview.filename);
    }
  }

  async function buildPdfFromCurrentPlan(){
    savePendingToBank('ui_make_pdf');
    const plan=getCurrentPlanForOutput('ui_make_pdf');
    const snapshot=buildKggPdfSnapshot(plan,state.largePdfMode?{layout:'large-single-row'}:null);
    await attachKggPdfExerciseThumbnails(snapshot,plan);
    window.KGGLatestPdfSnapshot=snapshot;
    let JsPdfCtor=null;
    try{JsPdfCtor=await ensureJsPdfForPdfTest();}catch(e){console.warn('KGG jsPDF Testloader:',e);}
    if(!JsPdfCtor){
      alert('jsPDF-Testeinbindung konnte nicht geladen werden. PDF wird lokal im Browser erzeugt, sobald jsPDF verfuegbar ist. Der aktuelle Plan-Snapshot wurde nur intern vorbereitet.');
      console.info('KGG PDF Snapshot Adapter:',snapshot);
      return snapshot;
    }
    const pdfMode=state.largePdfMode?'grossdruck':'standard';
    const doc=new JsPdfCtor({orientation:state.largePdfMode?'portrait':'landscape',unit:'mm',format:'a4'});
    const patientName=snapshot.patient&&snapshot.patient.displayName||snapshot.patient&&snapshot.patient.name||'patient';
    const safeName=String(patientName).replace(/[^a-z0-9äöüß_-]+/ig,'_').replace(/^_+|_+$/g,'')||'patient';
    const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\..+$/,'').replace('T','_');
    try{doc.setProperties({title:'KGG Trainingsplan '+safeName,subject:PDF_RUNTIME_FINGERPRINT+' '+pdfMode,creator:VERSION});}catch(e){}
    drawKggPdfLayoutV1(doc,snapshot);
    const filename='kgg_trainingsplan_'+safeName+'_'+VERSION+'_'+pdfMode+'_'+stamp+'.pdf';
    const blob=pdfBlobFromDoc(doc);
    if(!blob)doc.save(filename);
    return {snapshot,blob,filename,pdfMode};
  }

  function encodePatientPayload(payload){return (window.KGGQrCore&&typeof window.KGGQrCore.encodePayload==='function')?window.KGGQrCore.encodePayload(payload):btoa(unescape(encodeURIComponent(JSON.stringify(payload))));}
  function isShareablePatientBaseUrl(url){
    const raw=String(url||'').trim();
    if(!raw)return false;
    if(/^(content|file|blob|data|about):/i.test(raw))return false;
    if(!/^https?:\/\//i.test(raw))return false;
    try{const parsed=new URL(raw); const host=parsed.hostname.toLowerCase(); if(host==='localhost'||host==='127.0.0.1'||host==='0.0.0.0'||host.endsWith('.local'))return false;}catch(e){return false;}
    return true;
  }
  function makeUrlWithPayload(baseUrl,payload){
    const base=String(baseUrl||'').split('#')[0].split('?')[0];
    const publicPayload=payload&&Array.isArray(payload.e)?payload:buildKggH3PayloadFromInternalPayload(payload);
    return base+'?plan='+encodeURIComponent(encodeKggH3Payload(publicPayload));
  }
  function buildExerciseMediaManifestForPatient(ex){
    return ensureExerciseMediaList(ex).filter(item=>item.type==='image').map(item=>({
      id:item.id,
      type:'image',
      mime:item.mime,
      name:item.name,
      width:item.width,
      height:item.height,
      bytes:item.encryptedSize||0,
      encrypted:true,
      status:item.downloadUrl?'ready':'upload-pending',
      downloadUrl:item.downloadUrl||'',
      expiresInSeconds:item.ttlSeconds||MEDIA_UPLOAD_TTL_SECONDS,
      retrySeconds:item.retrySeconds||MEDIA_RETRY_SECONDS,
      crypto:item.crypto||null
    }));
  }
  function buildExerciseMediaRefsForPatient(ex){
    const ids=ensureExerciseMediaList(ex).filter(item=>item.type==='image'&&item.id).map(item=>item.id);
    return ids.length?ids:'';
  }
  window.KGGTicket015PatientMedia={manifest:buildExerciseMediaManifestForPatient,refs:buildExerciseMediaRefsForPatient};
  function compactMediaBundleForQr(bundle){
    if(!bundle||!bundle.downloadUrl||!bundle.crypto)return null;
    return {
      u:bundle.downloadUrl,
      k:bundle.crypto.key,
      i:bundle.crypto.iv,
      c:Number(bundle.count)||0,
      t:Number(bundle.expiresInSeconds)||MEDIA_UPLOAD_TTL_SECONDS,
      r:Number(bundle.retrySeconds)||MEDIA_RETRY_SECONDS
    };
  }
  function buildPatientExercisePayload(ex){
    const copy={...ex};
    const media=buildExerciseMediaManifestForPatient(ex);
    if(media.length)copy.media=media; else delete copy.media;
    return copy;
  }
  function buildPlanMediaMeta(rawExercises,ttlSeconds){
    const items=mediaItemsFromExercises(rawExercises||[]).map(entry=>entry.media);
    const count=items.length;
    const bundle=compactMediaBundleForQr(lastPatientMediaBundleManifest);
    const ready=bundle?count:items.filter(item=>item.downloadUrl&&item.status==='ready').length;
    const meta={expected:count>0,count,ready,ttlSeconds:Number(ttlSeconds)||currentMediaShareTtlSeconds(),retrySeconds:MEDIA_RETRY_SECONDS,status:count?(ready===count?'ready':'upload-pending'):'none'};
    if(bundle)meta.b=bundle;
    return meta;
  }
  function encodeKggJsonBase64Url(value){
    return btoa(unescape(encodeURIComponent(JSON.stringify(value||{})))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  }
  function decodeKggJsonBase64Url(value){
    const encoded=String(value||'').replace(/-/g,'+').replace(/_/g,'/');
    const padded=encoded+'='.repeat((4-encoded.length%4)%4);
    return JSON.parse(decodeURIComponent(escape(atob(padded))));
  }
  function patientExerciseDisplayName(ex){
    const de=ex&&ex.nameDe;return typeof de==='string'&&de.trim()&&de.length<=200&&!/[\u0000-\u001f\u007f]/.test(de)?de.trim():ex&&ex.name||'Übung';
  }
  function patientPrimaryNames(payload){
    const input=payload&&payload.m&&payload.m.exercisePrimaryNames,map=Object.create(null);
    if(!payload||!payload.m||!Object.prototype.hasOwnProperty.call(payload.m,'exercisePrimaryNames'))return null;
    const norm=value=>String(value||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9äöüß]+/g,' ').replace(/\s+/g,' ').trim();
    const fail=()=>{const error=new Error('Mehrdeutige oder ungültige Übungsnamen. Import/Export unverändert.');error.kggPrimaryMetadataError=true;throw error;};
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length>400)fail();
    const keys=new Map();for(const key of Object.keys(input)){const value=input[key];if(typeof value!=='string'||!value.trim()||value.length>200||!key.trim()||key.length>200||/[\u0000-\u001f\u007f]/.test(key+value)||!norm(key)||!norm(value))fail();const n=norm(key);if(keys.has(n)&&keys.get(n)!==key)fail();keys.set(n,key);map[key]=value;}
    const display=new Set(),primary=new Set();for(const row of Array.isArray(payload.e)?payload.e:[]){if(!Array.isArray(row))fail();const label=row[0],d=norm(label),p=norm(Object.prototype.hasOwnProperty.call(map,label)?map[label]:label);if(!d||!p||display.has(d)||primary.has(p))fail();display.add(d);primary.add(p);
      if(typeof bank!=='undefined'&&Array.isArray(bank)&&typeof compact==='function'){
        const name=Object.prototype.hasOwnProperty.call(map,label)?map[label]:label,key=compact(name),exact=bank.filter(ex=>compact(ex.name)===key);
        if(exact.length>1||(!exact.length&&bank.filter(ex=>typeof ex.nameDe==='string'&&compact(ex.nameDe)===key).length>1))fail();
      }
    }
    return map;
  }
  function buildPatientPrimaryNames(exercises,rows){
    const map=Object.create(null),add=item=>{if(!item||typeof item.name!=='string')return;const label=patientExerciseDisplayName(item);if(label===item.name)return;if(Object.prototype.hasOwnProperty.call(map,label)&&map[label]!==item.name){const error=new Error('Mehrdeutige deutsche Übungsnamen. Bitte Namen eindeutig pflegen.');error.kggPrimaryMetadataError=true;throw error;}map[label]=item.name;};
    (exercises||[]).forEach(ex=>{add(ex);(Array.isArray(ex&&ex.progressionVariants)?ex.progressionVariants:[]).forEach(add)});
    if(Object.keys(map).length)patientPrimaryNames({e:rows,m:{exercisePrimaryNames:map}});return map;
  }
  function compactKggH2Exercise(ex){
    const media=lastPatientMediaBundleManifest?buildExerciseMediaRefsForPatient(ex):buildExerciseMediaManifestForPatient(ex);
    const loadUnit=ex&&ex.weightUnit||ex&&ex.loadUnit||'kg';
    const metricUnit=ex&&ex.unit||ex&&ex.metricUnit||'Wdh';
    const row=[
      patientExerciseDisplayName(ex),
      normalizeSetCount(ex&&ex.sets),
      normalizeSideMode(ex&&ex.side||ex&&ex.laterality||'BI'),
      loadUnit,
      metricUnit,
      ex&&ex.startLoad||ex&&ex.load||ex&&ex.weight||'',
      ex&&ex.startMetric||ex&&ex.metric||ex&&ex.reps||'',
      media&&media.length?media:'',
      ex&&ex.videoUrl||'',
      ex&&ex.videoLabel||'Video öffnen',
      ex&&ex.painMode||'exercise'
    ];
    const progression=window.KGGTicket015Admin,gallery=window.KGGTicket015AdminGallery;
    if(progression&&typeof progression.wireVariants==='function'){
      const originalWire=progression.wireVariants(ex);
      const wire=originalWire?{...originalWire,v:originalWire.v.map(stage=>{const item=(Array.isArray(ex&&ex.progressionVariants)?ex.progressionVariants:[]).find(value=>value.id===stage.i);return{...stage,n:item?patientExerciseDisplayName(item):stage.n};})}:null;
      if(wire&&Array.isArray(wire.v)&&wire.v.length){
        const requested=String(ex&& (ex.progressionMainId||ex.progressionMainVariantId)||'');
        const active=wire.v.some(item=>item.i===requested)?requested:gallery&&typeof gallery.mainIdFor==='function'?gallery.mainIdFor(ex):'';
        if(active&&wire.v.some(item=>item.i===active))wire.a=active;
        row[11]=wire;
      }
    }
    return row;
  }
  function buildPatientEnglishNames(exercises){
    const labels=Object.create(null);
    const add=item=>{
      if(!item||typeof item.name!=='string'||typeof item.nameEn!=='string')return;
      const canonical=patientExerciseDisplayName(item),label=item.nameEn.trim();
      if(!canonical.trim()||!label||label.length>200)return;
      if(Object.prototype.hasOwnProperty.call(labels,canonical)&&labels[canonical]!==label){
        const error=new Error('Widerspruechliche englische Bezeichnungen fuer '+canonical+'. Bitte in der Uebung dieselbe englische Bezeichnung verwenden.');
        error.kggEnglishNameConflict=true;throw error;
      }
      labels[canonical]=label;
    };
    (exercises||[]).forEach(ex=>{add(ex);(Array.isArray(ex&&ex.progressionVariants)?ex.progressionVariants:[]).forEach(add)});
    return labels;
  }
  function buildKggH2PayloadFromPlan(plan,exercises,patient,mediaMeta){
    const sourcePlan=plan||{};
    const sourcePatient=patient||{};
    const englishNames=buildPatientEnglishNames(exercises),rows=(exercises||[]).map(compactKggH2Exercise),primaryNames=buildPatientPrimaryNames(exercises,rows);
    return {
      v:2,
      i:String(sourcePlan.id||sourcePlan.planId||'plan_'+Date.now()),
      t:String(sourcePlan.title||'KGG Trainingsplan'),
      d:Number(sourcePlan.days)||6,
      extendDays:true,
      stepDays:6,
      e:rows,
      patient:{
        name:sourcePatient.name||sourcePatient.displayName||'',
        date:sourcePatient.date||sourcePatient.startDate||'',
        therapist:sourcePatient.therapist||'',
        notes:sourcePatient.notes||''
      },
      m:{
        source:'kgg-therapist-app',
        schema:'KGGH2',
        ...(Object.keys(englishNames).length?{exerciseNamesEn:englishNames}:{}),
        ...(Object.keys(primaryNames).length?{exercisePrimaryNames:primaryNames}:{}),
        createdAt:new Date().toISOString(),
        media:mediaMeta||{expected:false,count:0,ready:0,status:'none'}
      }
    };
  }
  function buildKggH2PayloadFromInternalPayload(payload){
    const p=payload||{};
    const meta=p.meta||{};
    const plan={id:meta.planId||p.id||'',title:meta.title||'KGG Trainingsplan',days:meta.days||6};
    return buildKggH2PayloadFromPlan(plan,Array.isArray(p.plan)?p.plan:[],p.patient||{},meta.media||null);
  }
  function buildKggH3PayloadFromPlan(plan,exercises,patient,mediaMeta){
    const payload=buildKggH2PayloadFromPlan(plan,exercises,patient,mediaMeta);
    const rawPos=(exercises||[]).map(ex=>ex&&ex.planPositionId);
    const seen=new Set();
    const validPos=rawPos.length>0&&rawPos.every(id=>{
      if(typeof id!=='string'||!/^[a-zA-Z0-9_.:-]{1,100}$/.test(id)||seen.has(id))return false;
      seen.add(id);
      return true;
    });
    payload.m={...(payload.m||{}),schema:'KGGH3',...(validPos?{posIds:rawPos}:{})};
    return payload;
  }
  function buildKggH3PayloadFromInternalPayload(payload){
    const p=payload||{};
    const meta=p.meta||{};
    const plan={id:meta.planId||p.id||'',title:meta.title||'KGG Trainingsplan',days:meta.days||6};
    return buildKggH3PayloadFromPlan(plan,Array.isArray(p.plan)?p.plan:[],p.patient||{},meta.media||null);
  }
  function encodeKggH3Payload(publicPayload){
    if(!window.KGGPlanFormat||typeof window.KGGPlanFormat.encodeKggH3!=='function')throw new Error('Lokaler KGGH3-Encoder fehlt.');
    return window.KGGPlanFormat.encodeKggH3(publicPayload);
  }
  function decodeKggPlanCode(code){
    if(!window.KGGPlanFormat||typeof window.KGGPlanFormat.decodeCode!=='function')throw new Error('Lokaler KGGH2/KGGH3-Decoder fehlt.');
    return window.KGGPlanFormat.decodeCode(code).raw;
  }
  function makeKggH2ShareUrl(baseUrl,publicPayload){
    const base=String(baseUrl||'').split('#')[0].split('?')[0];
    return base+'?plan='+encodeURIComponent('KGGH2:'+encodeKggJsonBase64Url(publicPayload));
  }
  function makeKggH3ShareUrl(baseUrl,publicPayload){
    const base=String(baseUrl||'').split('#')[0].split('?')[0];
    return base+'?plan='+encodeURIComponent(encodeKggH3Payload(publicPayload));
  }
  function patientRootAppUrl(){
    const base=String(patientBaseUrl||'').split('#')[0].split('?')[0];
    return isShareablePatientBaseUrl(base)?base:'';
  }
  function expandKggH2Exercise(item){
    const e=Array.isArray(item)?item:[];
    const progressionSelection=e[7]&&typeof e[7]==='object'&&!Array.isArray(e[7])&&e[7].k==='kgg015'?e[7]:null;
    const media=progressionSelection?[]:(Array.isArray(e[7])?e[7]:(e[7]?[e[7]]:[]));
    const loadUnit=e[3]||'kg';
    const metricUnit=e[4]||'Wdh';
    return {
      name:e[0]||'Übung',
      sets:Number(e[1])||3,
      side:normalizeSideMode(e[2]||'BI'),
      weightUnit:loadUnit,
      loadUnit,
