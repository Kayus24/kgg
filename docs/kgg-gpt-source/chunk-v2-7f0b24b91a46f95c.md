      list[idx]={...list[idx],...entry,autoDownload:autoDownloadDefault?true:list[idx].autoDownload!==false,pairedAt:list[idx].pairedAt||now,lastSeenAt:now};
    }else{
      list.push(entry);
    }
    config.followedTherapists=list;
    if(entry.roomId&&!config.syncRoomId)config.syncRoomId=entry.roomId;
    if(!config.therapistId)config.therapistId=syncPairDeviceId();
    writeNativeSyncFollowConfig(config);
    return idx>=0?list[idx]:entry;
  }
  function syncAutoDownloadAllowed(origin,options){
    if(options&&options.allowUnfollowed)return true;
    if(!origin)return true;
    if(syncOriginIsSelf(origin))return false;
    const entry=syncFollowEntryForOrigin(origin);
    return !!entry&&entry.autoDownload!==false;
  }
  function mergeNativeSyncMeshDocument(doc,options){
    const peers=Array.isArray(doc.peers)?doc.peers:[];
    const peerStateBefore=JSON.stringify(normalizeNativeSyncFollowConfig(nativeSyncFollowConfig()||{}));
    const total={bank:{added:0,updated:0,total:0},packages:{added:0,updated:0,total:0},tombstones:{removed:0,added:0,total:0},mesh:{seen:peers.length,merged:0,skipped:0}};
    peers.forEach(peer=>{
      if(!peer||peer.kind!=='kgg_cross_data_safe_sync'){total.mesh.skipped+=1;return;}
      upsertSyncPeerFromOrigin(peer.origin,false);
      if(!syncAutoDownloadAllowed(peer.origin,options)){total.mesh.skipped+=1;return;}
      const result=mergeNativeExerciseBankSyncDocument(peer,{...(options||{}),fromMesh:true});
      if(result&&result.bank){total.bank.added+=result.bank.added||0;total.bank.updated+=result.bank.updated||0;total.bank.total+=result.bank.total||0;}
      if(result&&result.packages){total.packages.added+=result.packages.added||0;total.packages.updated+=result.packages.updated||0;total.packages.total+=result.packages.total||0;}
      if(result&&result.tombstones){total.tombstones.removed+=result.tombstones.removed||0;total.tombstones.added+=result.tombstones.added||0;total.tombstones.total+=result.tombstones.total||0;}
      total.mesh.merged+=1;
    });
    if(peerStateBefore!==JSON.stringify(normalizeNativeSyncFollowConfig(nativeSyncFollowConfig()||{})))renderSyncPeerList();
    return total;
  }
  function mergeNativeExerciseBankSyncDocument(raw,options){
    const doc=assertCrossDataSafeSyncDocument(typeof raw==='string'?JSON.parse(raw):(raw||{}));
    validateNativeLibraryDocument(doc,options||{});
    if(doc.kind==='kgg_cross_data_safe_sync_mesh')return mergeNativeSyncMeshDocument(doc,options||{});
    if(!syncAutoDownloadAllowed(doc.origin,options||{}))return {bank:{added:0,updated:0,total:0},packages:{added:0,updated:0,total:0},tombstones:{removed:0,total:0},skipped:true};
    upsertSyncPeerFromOrigin(doc.origin,!!(options&&options.allowUnfollowed));
    const tombstoneResult=applyNativeSyncExerciseTombstones(doc.tombstones&&doc.tombstones.exerciseBank);
    const exercises=Array.isArray(doc.exerciseBank)?doc.exerciseBank:(Array.isArray(doc.exercises)?doc.exercises:[]);
    const filteredExercises=exercises.filter(ex=>!deletedBankIds.has(String(ex&&ex.id||'')));
    let bankResult={added:0,updated:0,total:0};
    const previousApplying=nativeExerciseSyncApplying;nativeExerciseSyncApplying=true;
    try{if(filteredExercises.length)bankResult=mergeSharedExerciseBank({exercises:filteredExercises},options);}finally{nativeExerciseSyncApplying=previousApplying;}
    const packageResult=options&&options.transport?{added:0,updated:0,total:0}:mergeNativeSyncPackages(doc.packages);
    if(packageResult.added||packageResult.updated){save(); render();}
    return {bank:bankResult,packages:packageResult,tombstones:tombstoneResult};
  }
  function nativeSyncAssertKeys(value,allowed,label){if(!value||typeof value!=='object'||Array.isArray(value))throw new Error(label+' ist ungueltig.');if(Object.keys(value).some(key=>!allowed.includes(key)))throw new Error(label+' enthaelt nicht erlaubte Felder.');}
  function validateNativeLibraryDocument(doc,options){
    const opts=options||{},strict=!!opts.transport;
    if(!doc||typeof doc!=='object')throw new Error('Sync-Dokument fehlt.');
    if(doc.kind==='kgg_cross_data_safe_sync_mesh'){
      if(!Array.isArray(doc.peers)||doc.peers.length>80)throw new Error('Sync-Peerliste ungueltig.');
      if(strict&&String(doc.roomId||'')!==syncPairRoomId())throw new Error('Sync-Raum stimmt nicht ueberein.');
      doc.peers.forEach(peer=>validateNativeLibraryDocument(peer,opts));return doc;
    }
    if(doc.kind!=='kgg_cross_data_safe_sync'||(doc.version!==undefined&&doc.version!==2))throw new Error('Sync-Datenformat ungueltig.');
    if(strict){
      if(new TextEncoder().encode(JSON.stringify(doc)).length>8000000)throw new Error('Bibliotheksdatei ist groesser als 8 MB.');
      nativeSyncAssertKeys(doc,['kind','version','appVersion','exportedAt','roomId','schema','scopes','privacy','origin','exerciseBank','packages','tombstones','mediaBlobs'],'Sync-Dokument');
      if(doc.version!==2||doc.schema!=='exercise-bank-packages-v2'||!Array.isArray(doc.packages)||doc.packages.length||!Array.isArray(doc.scopes)||doc.scopes.some(scope=>scope!=='exerciseBank'))throw new Error('Nur die Uebungsbibliothek darf automatisch uebertragen werden.');
      nativeSyncAssertKeys(doc.privacy,['patients','secrets','debugPayloads','rawData'],'Sync-Datenschutz');
      if(['patients','secrets','debugPayloads','rawData'].some(key=>doc.privacy[key]!==false))throw new Error('Sync-Datenschutz ungueltig.');
      nativeSyncAssertKeys(doc.origin,['deviceId','therapistId','displayName','roomId'],'Sync-Absender');
      if(!doc.origin.deviceId||doc.roomId!==syncPairRoomId()||doc.origin.roomId!==doc.roomId)throw new Error('Sync-Raum oder Absender stimmt nicht ueberein.');
    }else if(doc.roomId&&String(doc.roomId)!==syncPairRoomId()&&!(opts.allowUnfollowed))throw new Error('Sync-Raum stimmt nicht ueberein.');
    const exercises=doc.exerciseBank||doc.exercises;
    if(!Array.isArray(exercises)||exercises.length>2000)throw new Error('Sync-Bibliothek ungueltig.');
    const ids=new Set();
    const fieldKeys=['name','nameDe','nameEn','sets','unit','weightUnit','loadUnit','metricUnit','measure','side','videoUrl','videoLabel','media'];
    const checkFields=value=>{if(value.nameDe!==undefined&&(typeof value.nameDe!=='string'||value.nameDe.length>200||/[\x00-\x1f\x7f]/.test(value.nameDe)))throw new Error('Deutscher Name ungueltig.');for(const key of ['name','nameDe','nameEn','unit','weightUnit','loadUnit','metricUnit','measure','side','videoUrl','videoLabel'])if(value[key]!==undefined&&(typeof value[key]!=='string'||value[key].length>2000))throw new Error('Bibliotheksfeld ungueltig.');if(value.sets!==undefined&&(!Number.isInteger(value.sets)||value.sets<1||value.sets>6))throw new Error('Satzanzahl ungueltig.');};
    const checkMedia=value=>{if(value===undefined)return;if(!Array.isArray(value)||value.length>32)throw new Error('Bildliste ungueltig.');value.forEach(media=>{nativeSyncAssertKeys(media,['id','type','mime','width','height'],'Bildreferenz');if(typeof media.id!=='string'||!media.id||!['image/jpeg','image/png','image/webp'].includes(media.mime)||media.type!=='image')throw new Error('Bildreferenz ungueltig.');if(!opts.prepared)throw new Error('Bildbytes muessen vor dem Import vollstaendig geprueft werden.');});};
    exercises.forEach(ex=>{
      nativeSyncAssertKeys(ex,['id',...fieldKeys,'aliases','progressionGroupId','progressionMainId','progressionVariants','shared','createdAt','updatedAt','syncRevision'],'Bibliotheksuebung');
      if(typeof ex.id!=='string'||!ex.id||ex.id.length>96||ids.has(ex.id)||typeof ex.name!=='string'||!ex.name.trim()||ex.name.length>300)throw new Error('Uebungs-ID oder Name ungueltig.');ids.add(ex.id);
      checkFields(ex);
      if(ex.nameEn!==undefined&&typeof ex.nameEn!=='string')throw new Error('Englischer Name ungueltig.');
      if(ex.syncRevision!==undefined){nativeSyncAssertKeys(ex.syncRevision,['counter','deviceId'],'Bibliotheksrevision');if(!Number.isSafeInteger(ex.syncRevision.counter)||ex.syncRevision.counter<0||typeof ex.syncRevision.deviceId!=='string')throw new Error('Bibliotheksrevision ungueltig.');}
      checkMedia(ex.media);
      if(ex.progressionVariants!==undefined){if(!Array.isArray(ex.progressionVariants)||ex.progressionVariants.length>32)throw new Error('Variantenliste ungueltig.');const stages=new Set();ex.progressionVariants.forEach(stage=>{nativeSyncAssertKeys(stage,['id','groupId',...fieldKeys,'order','sourceId'],'Progressionsstufe');if(typeof stage.id!=='string'||!stage.id||stages.has(stage.id)||typeof stage.name!=='string'||!stage.name.trim())throw new Error('Progressionsstufe ungueltig.');stages.add(stage.id);checkFields(stage);checkMedia(stage.media);});}
    });
    if(doc.tombstones!==undefined){nativeSyncAssertKeys(doc.tombstones,['exerciseBank'],'Loeschliste');if(!Array.isArray(doc.tombstones.exerciseBank)||doc.tombstones.exerciseBank.length>10000)throw new Error('Loeschliste ungueltig.');doc.tombstones.exerciseBank.forEach(item=>{nativeSyncAssertKeys(item,['id','deleted','updatedAt'],'Loeschung');if(typeof item.id!=='string'||!item.id||item.deleted!==true)throw new Error('Loeschung ungueltig.');});}
    return doc;
  }
  function nativeSyncAllMedia(doc){const list=[];(doc.exerciseBank||[]).forEach(ex=>{(ex.media||[]).forEach(media=>list.push(media));(ex.progressionVariants||[]).forEach(stage=>(stage.media||[]).forEach(media=>list.push(media)));});return list;}
  async function nativeSyncDigest(bytes){if(!crypto.subtle)throw new Error('Bildpruefung ist nicht verfuegbar.');const digest=await crypto.subtle.digest('SHA-256',bytes);return [...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,'0')).join('');}
  function nativeSyncEncodeBytes(bytes){let text='';for(let i=0;i<bytes.length;i+=0x8000)text+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));return btoa(text);}
  async function buildNativeExerciseBankSyncTransportDocument(){
    const doc=buildNativeExerciseBankSyncDocument(),blobs=new Map();
    for(const ref of nativeSyncAllMedia(doc)){
      if(blobs.has(ref.id))continue;
      const source=bank.flatMap(ex=>[...(ex.media||[]),...(ex.progressionVariants||[]).flatMap(stage=>stage.media||[])]).find(media=>media.id===ref.id);
      const record=await getEncryptedMediaBlob(ref.id);if(!record||!record.blob)throw new Error('Ein Bibliotheksbild fehlt lokal.');
      const plain=await patientDecryptMedia(source,record.blob),bytes=new Uint8Array(await plain.arrayBuffer());
      if(!bytes.length||bytes.length>2000000)throw new Error('Bibliotheksbild ist zu gross.');
      blobs.set(ref.id,{id:ref.id,mime:ref.mime,sha256:await nativeSyncDigest(bytes),base64:nativeSyncEncodeBytes(bytes)});
    }
    doc.mediaBlobs=[...blobs.values()];
    if(new TextEncoder().encode(JSON.stringify(doc)).length>8000000)throw new Error('Bibliotheksdatei ist groesser als 8 MB.');
    validateNativeLibraryDocument(doc,{transport:true,prepared:true});return doc;
  }
  async function prepareNativeLibraryImport(raw,options){
    const text=typeof raw==='string'?raw:JSON.stringify(raw);if(typeof text!=='string')throw new Error('Sync-Datei fehlt.');const bytesLength=new TextEncoder().encode(text).length;if(bytesLength>32000000)throw new Error('Sync-Peerliste ist groesser als 32 MB.');
    const doc=assertCrossDataSafeSyncDocument(JSON.parse(text)),opts={...(options||{}),transport:true,prepared:true};if(doc.kind!=='kgg_cross_data_safe_sync_mesh'&&bytesLength>8000000)throw new Error('Bibliotheksdatei ist groesser als 8 MB.');validateNativeLibraryDocument(doc,opts);
    const docs=doc.kind==='kgg_cross_data_safe_sync_mesh'?doc.peers:[doc],media=new Map(),prepared=[];
    for(const peer of docs){
      if(!syncAutoDownloadAllowed(peer.origin,opts))continue;
      const wire=new Map();if(peer.mediaBlobs!==undefined&&!Array.isArray(peer.mediaBlobs))throw new Error('Bildbytes ungueltig.');
      for(const item of peer.mediaBlobs||[]){nativeSyncAssertKeys(item,['id','mime','sha256','base64'],'Bildbytes');if(typeof item.id!=='string'||wire.has(item.id)||!['image/jpeg','image/png','image/webp'].includes(item.mime)||typeof item.base64!=='string'||item.base64.length>2666670||!item.base64.length||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(item.base64)||typeof item.sha256!=='string'||!/^[a-f0-9]{64}$/.test(item.sha256))throw new Error('Bildbytes ungueltig.');const bytes=(()=>{const binary=atob(item.base64),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return bytes;})();if(!bytes.length||bytes.length>2000000||await nativeSyncDigest(bytes)!==item.sha256)throw new Error('Bildhash stimmt nicht ueberein.');wire.set(item.id,{item,bytes});}
      for(const ref of nativeSyncAllMedia(peer)){
        const blob=wire.get(ref.id);if(!blob||blob.item.mime!==ref.mime)throw new Error('Bildbytes fehlen oder stimmen nicht ueberein.');
        const known=media.get(ref.id);if(known&&known.syncSha256!==blob.item.sha256)throw new Error('Bild-ID hat widerspruechliche Bytes.');if(known)continue;
        const local=await getEncryptedMediaBlob(ref.id);
        if(local){
          const current=bank.flatMap(ex=>[...(ex.media||[]),...(ex.progressionVariants||[]).flatMap(stage=>stage.media||[])]).find(item=>item.id===ref.id&&item.crypto)||local.manifest;
          if(!local.blob||!current||current.mime!==ref.mime)throw new Error('Vorhandene Bild-ID kann nicht geprueft werden.');
          let existingBytes;
          try{existingBytes=new Uint8Array(await (await patientDecryptMedia(current,local.blob)).arrayBuffer());}catch(err){throw new Error('Vorhandene Bild-ID kann nicht entschluesselt werden.');}
          const existingHash=await nativeSyncDigest(existingBytes);
          if(existingHash!==blob.item.sha256)throw new Error('Vorhandene Bild-ID hat andere Bytes.');
          // Preserve the exact ciphertext/key pair, including original plan references.
          // A cached syncSha256 is only a hint and never substitutes byte verification.
          media.set(ref.id,{...current,syncSha256:existingHash});continue;
        }
        const encrypted=await encryptMediaBlob(new Blob([blob.bytes],{type:ref.mime}));
        const manifest=ensureMediaShape({...ref,crypto:{alg:'AES-GCM',iv:encrypted.iv,key:encrypted.key},encryptedSize:encrypted.encryptedSize,compressedSize:blob.bytes.length,storage:'indexeddb-local',status:'local-encrypted'});manifest.syncSha256=blob.item.sha256;media.set(ref.id,manifest);prepared.push({id:ref.id,blob:encrypted.blob,manifest,createdAt:manifest.createdAt});
      }
    }
    // The import may still fail during the bank merge. Keep track only of blobs
    // that were absent locally before this import, so existing media is never removed.
    const newMediaIds=prepared.map(item=>item.id);
    try{for(const record of prepared)await putEncryptedMediaBlob(record);}
    catch(err){
      const cleaned=await cleanupUnreferencedImportMedia(newMediaIds);
      if(!cleaned)throw new Error('Importmedien konnten nicht zurueckgesetzt werden.');
      throw err;
    }
    return {doc,options:{...opts,media},newMediaIds};
  }
  async function cleanupUnreferencedImportMedia(ids){
    let success=true;
    for(const id of ids){
      if(!isMediaReferencedElsewhere(id,null)&&!(await deleteEncryptedMediaBlob(id)))success=false;
    }
    return success;
  }
  async function mergeNativeExerciseBankSyncTransportDocument(raw,options){
    // Check local storage access before asynchronous media preparation; no
    // imported media must be written when the storage snapshot is unreadable.
    localStorage.getItem(customBankKey);
    localStorage.getItem(deletedBankKey);
    // A native-backed import cannot use a potentially stale Web fallback
    // if reading the actual native peer configuration fails.
    nativeSyncFollowConfigForImportSnapshot();
    const prepared=await prepareNativeLibraryImport(raw,options);
    // An edit may have been confirmed while prepare awaited IndexedDB/crypto.
    // Snapshot the CURRENT state immediately before the synchronous merge.
    let previousBank,previousDeleted,previousStored,previousDeletedStored,previousFollowConfig;
    try{
      previousBank=bank.map(ex=>JSON.parse(JSON.stringify(ex)));
      previousDeleted=new Set(deletedBankIds);
      previousStored=localStorage.getItem(customBankKey);
      previousDeletedStored=localStorage.getItem(deletedBankKey);
      previousFollowConfig=JSON.parse(JSON.stringify(nativeSyncFollowConfigForImportSnapshot()));
    }catch(err){
      const cleaned=await cleanupUnreferencedImportMedia(prepared.newMediaIds);
      if(!cleaned)throw new Error('Importmedien konnten nicht zurueckgesetzt werden.');
      throw err;
    }
    // Keep the internal merge/rollback synchronous under this guard. Media
    // cleanup can await IDB; user edits during that wait must receive revisions
    // and queue their own sync work. No await may cross the finally below.
    const previousApplying=nativeExerciseSyncApplying;
    nativeExerciseSyncApplying=true;
    let mergeError=null,storesRestored=true;
    try{return mergeNativeExerciseBankSyncDocument(prepared.doc,prepared.options);}
    catch(err){
      mergeError=err;
      bank.splice(0,bank.length,...previousBank);
      deletedBankIds=previousDeleted;
      rememberNativeLibraryState();
      for(const [key,value] of [[customBankKey,previousStored],[deletedBankKey,previousDeletedStored]]){
        try{if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);}
        catch(restoreError){storesRestored=false;}
      }
      // Peer discovery is part of the same import transaction. Undo only
      // changes made by a failed merge; successful discovery remains intact.
      try{
        const now=normalizeNativeSyncFollowConfig(nativeSyncFollowConfig());
        if(JSON.stringify(now)!==JSON.stringify(previousFollowConfig)&&!writeNativeSyncFollowConfig(previousFollowConfig))storesRestored=false;
      }catch(restoreError){storesRestored=false;}
    }
    finally{nativeExerciseSyncApplying=previousApplying;}
    const cleaned=await cleanupUnreferencedImportMedia(prepared.newMediaIds);
    render();
    if(!storesRestored||!cleaned)throw new Error('Lokaler Bibliotheks-Rollback unvollstaendig.');
    throw mergeError;
  }
  async function resolveNativeSyncValue(value){return value&&typeof value.then==='function'?await value:value;}
  function normalizeNativeLocalLibraryRead(raw){
    const bridge=window.KGGNativeSync||{},status=typeof bridge.status==='function'?bridge.status()||{}:{};
    if((bridge.platform!=='android'&&status.platform!=='android')||status.driveConfigured||status.transport==='saf-document'||(status.transport&&status.transport!=='local'))return raw;
    const rawText=typeof raw==='string'?raw:JSON.stringify(raw);if(typeof rawText==='string'&&new TextEncoder().encode(rawText).length>32000000)throw new Error('Sync-Peerliste ist groesser als 32 MB.');
    const doc=assertCrossDataSafeSyncDocument(typeof raw==='string'?JSON.parse(raw):raw);
    if(!doc||typeof doc!=='object')return doc;
    const project=peer=>{
      if(!peer||peer.kind!=='kgg_cross_data_safe_sync'||!Array.isArray(peer.scopes)||peer.scopes.length!==2||!peer.scopes.includes('exerciseBank')||!peer.scopes.includes('packages'))return peer;
      if(new TextEncoder().encode(JSON.stringify(peer)).length>8000000)throw new Error('Bibliotheksdatei ist groesser als 8 MB.');
      nativeSyncAssertKeys(peer,['kind','version','appVersion','exportedAt','roomId','schema','scopes','privacy','origin','exerciseBank','packages','tombstones'],'Lokale v2-Datei');
      if(peer.version!==2||peer.schema!=='exercise-bank-packages-v2'||peer.roomId!==syncPairRoomId())throw new Error('Lokale v2-Datei hat einen ungueltigen Raum oder ein ungueltiges Format.');
      nativeSyncAssertKeys(peer.privacy,['patients','secrets','debugPayloads','rawData'],'Lokaler v2-Datenschutz');if(['patients','secrets','debugPayloads','rawData'].some(key=>peer.privacy[key]!==false))throw new Error('Lokaler v2-Datenschutz ungueltig.');
      if(!Array.isArray(peer.exerciseBank)||!Array.isArray(peer.packages))throw new Error('Lokale v2-Bibliothek ungueltig.');
      peer.exerciseBank.forEach(ex=>nativeSyncAssertKeys(ex,['id','name','nameDe','nameEn','aliases','sets','unit','weightUnit','shared','createdAt','updatedAt'],'Lokale v2-Uebung'));
      peer.packages.forEach(pkg=>{nativeSyncAssertKeys(pkg,['id','name','exercises','createdAt','updatedAt','source'],'Lokales v2-Paket');if(typeof pkg.name!=='string'||!Array.isArray(pkg.exercises)||pkg.exercises.some(value=>typeof value!=='string'))throw new Error('Lokales v2-Paket ungueltig.');});
      nativeSyncAssertKeys(peer.tombstones,['exerciseBank'],'Lokale v2-Loeschliste');if(!Array.isArray(peer.tombstones.exerciseBank))throw new Error('Lokale v2-Loeschliste ungueltig.');
      if(!peer.origin){if(peer.exportedAt!==''||peer.exerciseBank.length||peer.packages.length||peer.tombstones.exerciseBank.length)throw new Error('Anonymer lokaler v2-Absender ungueltig.');return null;}
      const projected={...peer,scopes:['exerciseBank'],packages:[]};validateNativeLibraryDocument(projected,{transport:true,prepared:true});return projected;
    };
    if(doc.kind==='kgg_cross_data_safe_sync_mesh'){
      nativeSyncAssertKeys(doc,['kind','version','roomId','generatedAt','peers','followConfig'],'Lokale v2-Peerliste');if(doc.version!==1||doc.roomId!==syncPairRoomId()||!Array.isArray(doc.peers)||doc.peers.length>80)throw new Error('Lokale v2-Peerliste ungueltig.');
      if(doc.followConfig!==undefined){nativeSyncAssertKeys(doc.followConfig,['therapistId','syncRoomId','followedTherapists'],'Lokale v2-Folgekonfiguration');if(!Array.isArray(doc.followConfig.followedTherapists))throw new Error('Lokale v2-Folgekonfiguration ungueltig.');doc.followConfig.followedTherapists.forEach(entry=>nativeSyncAssertKeys(entry,['therapistId','deviceId','displayName','roomId','scopes','autoDownload','pairedAt','lastSeenAt'],'Lokaler v2-Partner'));}
      return {kind:doc.kind,version:1,roomId:doc.roomId,peers:doc.peers.map(project).filter(Boolean)};
    }
    const single=project(doc);return single||{kind:'kgg_cross_data_safe_sync_mesh',version:1,roomId:syncPairRoomId(),peers:[]};
  }
  function scheduleNativeExerciseSync(delay){clearTimeout(nativeExerciseSyncTimer);nativeExerciseSyncTimer=setTimeout(()=>{nativeExerciseSyncTimer=null;runNativeExerciseBankSync();},delay);}
  function nativeSyncSafeFailureText(err){const message=String(err&&err.message||'');if(/32 MB|mesh_too_large/.test(message))return 'Abgleich ausstehend: gemeinsame Dateiliste groesser als 32 MB. Partnerauswahl verkleinern.';if(/8 MB|payload_too_large|document_too_large/.test(message))return 'Abgleich ausstehend: eine Bibliotheksdatei ist groesser als 8 MB.';if(/Bild.*gross/.test(message))return 'Abgleich ausstehend: ein Bibliotheksbild ist groesser als 2 MB.';if(/Bild.*fehl|Bildhash|Bildbytes|Bild-ID/.test(message))return 'Abgleich ausstehend: Bibliotheksbild fehlt oder ist beschaedigt. Bild und Dateizugriff pruefen.';return 'Abgleich ausstehend. Automatische Wiederholung; Verbindung und Dateizugriff pruefen.';}
  // Keep a Cockpit SAF read separate from the ordinary sync run, but serialize
  // both against the same provider so a pending normal push waits for the read.
  let nativeCockpitRefreshRunning=null;
  async function runNativeExerciseBankSync(){
    if(nativeCockpitRefreshRunning)await nativeCockpitRefreshRunning;
    if(nativeExerciseSyncRunning)return nativeExerciseSyncRunning;
    if(!nativeExerciseSyncAvailable()){setNativeExerciseSyncStatus('Automatischer Drive-Abgleich braucht die eingerichtete Android-Verbindung.',nativeExerciseSyncDirty);return false;}
    clearTimeout(nativeExerciseSyncTimer);nativeExerciseSyncTimer=null;
    if(!nativeExerciseSyncPullRequested&&!nativeExerciseSyncDirty)return true;
    nativeExerciseSyncRunning=(async()=>{
      // Publish the in-flight promise before a synchronous local-storage failure
      // can finish the run and clear it; retries must never retain a settled run.
      await Promise.resolve();
      let result=null;const wantedPull=nativeExerciseSyncPullRequested;nativeExerciseSyncPullRequested=false;
      try{
        if(nativeExerciseSyncPersistenceDirty){if(persistDeletedBankIds()===false||persistCustomBank()===false)throw new Error('Lokale Bibliothek konnte nicht gespeichert werden.');nativeExerciseSyncPersistenceDirty=false;}
        if(wantedPull){result=await mergeNativeExerciseBankSyncTransportDocument(normalizeNativeLocalLibraryRead(await resolveNativeSyncValue(window.KGGNativeSync.read())));if(result&&((result.bank&&(result.bank.added||result.bank.updated))||(result.tombstones&&(result.tombstones.added||result.tombstones.removed))))nativeExerciseSyncDirty=true;}
        if(nativeExerciseSyncDirty){nativeExerciseSyncDirty=false;const doc=await buildNativeExerciseBankSyncTransportDocument();if(!(await resolveNativeSyncValue(window.KGGNativeSync.write(doc)))){nativeExerciseSyncDirty=true;throw new Error('Schreiben wurde nicht angenommen.');}}
        nativeExerciseSyncRetry=0;const status=typeof window.KGGNativeSync.status==='function'?window.KGGNativeSync.status()||{}:{};
        setNativeExerciseSyncStatus(status.transport==='saf-document'&&status.driveConfigured?'Bibliothek vom Speicheranbieter angenommen.':'Bibliothek lokal abgeglichen. Drive-Datei bei Bedarf einmal einrichten.',nativeExerciseSyncDirty);
        return result||true;
      }catch(err){nativeExerciseSyncPullRequested=nativeExerciseSyncPullRequested||wantedPull;nativeExerciseSyncDirty=true;nativeExerciseSyncRetry=Math.min(nativeExerciseSyncRetry+1,6);setNativeExerciseSyncStatus(nativeSyncSafeFailureText(err),true);scheduleNativeExerciseSync(Math.min(30000,1000*Math.pow(2,nativeExerciseSyncRetry-1)));return false;}
      finally{nativeExerciseSyncRunning=null;if((nativeExerciseSyncDirty||nativeExerciseSyncPullRequested)&&!nativeExerciseSyncTimer)scheduleNativeExerciseSync(350);}
    })();return nativeExerciseSyncRunning;
  }
  // Cockpit-only fallback: read the already configured SAF library once, without
  // calling the ordinary sync scheduler (which can flush pending Drive writes).
  async function refreshCockpitExerciseBankFromDrive(){
    const bridge=window.KGGNativeSync;
    if(!nativeExerciseSyncAvailable()||nativeExerciseSyncRunning||nativeCockpitRefreshRunning||typeof bridge.status!=='function')return false;
    try{
      const status=bridge.status()||{};
      if(status.transport!=='saf-document'||status.driveConfigured!==true)return false;
    }catch(err){return false;}
    const task=(async()=>{
      // Claim this provider read before any asynchronous operation can yield.
      await Promise.resolve();
      try{
        const remote=await resolveNativeSyncValue(bridge.read());
        // Reuse validated import, followed-peer authorization and local rollback.
        // An unmatched exercise remains unmatched in the calling decoder.
        await mergeNativeExerciseBankSyncTransportDocument(normalizeNativeLocalLibraryRead(remote));
        return true;
      }catch(err){return false;}
    })();
    nativeCockpitRefreshRunning=task;
    try{return await task;}
    finally{if(nativeCockpitRefreshRunning===task)nativeCockpitRefreshRunning=null;}
  }
  async function pullNativeExerciseBankSync(reason){nativeExerciseSyncPullRequested=true;return runNativeExerciseBankSync();}
  async function pushNativeExerciseBankSync(reason){nativeExerciseSyncDirty=true;return runNativeExerciseBankSync();}
  function queueNativeExerciseBankSync(reason){if(nativeExerciseSyncApplying)return;nativeExerciseSyncDirty=true;try{localStorage.setItem(nativeExerciseSyncPendingKey,'1');}catch(err){}scheduleNativeExerciseSync(350);}
  function initNativeExerciseBankSync(){
    if(nativeExerciseSyncInitialized)return;nativeExerciseSyncInitialized=true;rememberNativeLibraryState();
    const activate=()=>{nativeExerciseSyncPullRequested=true;nativeExerciseSyncDirty=true;scheduleNativeExerciseSync(350);};
    const refresh=()=>{if(document.visibilityState==='hidden')return;nativeExerciseSyncPullRequested=true;scheduleNativeExerciseSync(350);};
    if(nativeExerciseSyncAvailable())activate();
    window.addEventListener('kgg:native-sync-ready',activate);window.addEventListener('kgg:native-sync-resume',refresh);window.addEventListener('pageshow',refresh);window.addEventListener('online',refresh);document.addEventListener('visibilitychange',refresh);
    const poll=()=>{if(document.visibilityState!=='hidden'&&nativeExerciseSyncAvailable())refresh();nativeExerciseSyncPollTimer=setTimeout(poll,15000);};nativeExerciseSyncPollTimer=setTimeout(poll,15000);
  }
  window.KGGNativeExerciseSync={build:buildNativeExerciseBankSyncDocument,buildTransport:buildNativeExerciseBankSyncTransportDocument,merge:mergeNativeExerciseBankSyncDocument,mergeTransport:mergeNativeExerciseBankSyncTransportDocument,pull:pullNativeExerciseBankSync,refreshForCockpit:refreshCockpitExerciseBankFromDrive,push:pushNativeExerciseBankSync};
  const syncPairDeviceIdKey='kgg_sync_pair_device_id_v1';
  const syncPairFallbackConfigKey='kgg_sync_pair_follow_config_v1';
  const syncPairRoomIdKey='kgg_sync_room_id_v1';
  const nativeSyncQrMaxLength=2400;
  let lastSyncPairCode='';
  let nativeSyncLastStatus='';
  function safeBase64JsonEncode(value){
    const json=JSON.stringify(value||{});
    const bytes=new TextEncoder().encode(json);
    let binary='';
    for(let i=0;i<bytes.length;i+=0x8000){
      binary+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));
    }
    return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  }
  function kggConfigTransferBytesToBase64Url(bytes){
    let binary='';
    for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));
    return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  }
  function kggConfigTransferBase64UrlToBytes(value){
    const body=String(value||'').replace(/-/g,'+').replace(/_/g,'/');
    const padded=body+'='.repeat((4-body.length%4)%4);
    const binary=atob(padded);
    const bytes=new Uint8Array(binary.length);
    for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
    return bytes;
  }
  function kggConfigTransferRandomBytes(length){
    const bytes=new Uint8Array(length);
    if(window.crypto&&crypto.getRandomValues)crypto.getRandomValues(bytes);
    else for(let i=0;i<bytes.length;i++)bytes[i]=Math.floor(Math.random()*256);
    return bytes;
  }
  function kggConfigTransferPassCode(){
    const bytes=kggConfigTransferRandomBytes(4);
    const value=((bytes[0]<<24)>>>0)+(bytes[1]<<16)+(bytes[2]<<8)+bytes[3];
    return String(100000+(value%900000));
  }
  function buildKggConfigTransferPlain(){
    loadAdminSecrets();
    return {
      kind:'kgg_config_transfer_v2',
      version:2,
      appVersion:VERSION,
      createdAt:new Date().toISOString(),
      expiresAt:new Date(Date.now()+10*60*1000).toISOString(),
      secrets:{
        geminiKeys:(adminSecrets.geminiKeys||[]).map(cleanSecret).filter(Boolean).slice(0,4),
        mediaDropzoneEndpoint:cleanSecret(adminSecrets.mediaDropzoneEndpoint),
        mediaDropzoneUploadToken:cleanSecret(adminSecrets.mediaDropzoneUploadToken)
      }
    };
  }
  function kggConfigTransferHasCodes(plain){
    const secrets=plain&&plain.secrets||{};
    return !!((Array.isArray(secrets.geminiKeys)&&secrets.geminiKeys.length)||secrets.mediaDropzoneEndpoint||secrets.mediaDropzoneUploadToken);
  }
  async function kggConfigTransferKey(passCode,saltBytes){
    const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(String(passCode||'')),{name:'PBKDF2'},false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',salt:saltBytes,iterations:140000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  }
  async function encryptKggConfigTransferPlain(plain,passCode){
    if(!(window.crypto&&crypto.subtle&&window.TextEncoder))return {payloadCode:'KGGCFG1:'+safeBase64JsonEncode(plain),encrypted:false};
    const salt=kggConfigTransferRandomBytes(16);
    const iv=kggConfigTransferRandomBytes(12);
    const key=await kggConfigTransferKey(passCode,salt);
    const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify(plain)));
