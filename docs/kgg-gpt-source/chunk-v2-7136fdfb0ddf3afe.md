    var lines=[];slot.exercises.forEach(function(ex){if(lines.length)lines.push("");lines.push(ex.name);ex.today.forEach(function(pair,index){lines.push("S"+(index+1)+": "+valuesLabel(pair,ex));});});if(slot.notes)lines.push("","Therapienotizen:",slot.notes);lines.push("","Neuer Cockpit-Link:",link);return lines.join("\n");
  }
  function showOutput(results){
    var modal=document.getElementById("kggTherapyCockpitOutputModal"),output=document.getElementById("kggTherapyCockpitOutput");if(!modal||!output)return;if(!slotCount())setCockpitOpen(true);var allUpdated=results.length>0&&results.every(function(result){return result.hook==="updated";}),title=modal.querySelector("h2"),hint=modal.querySelector("p");if(title)title.textContent=allUpdated?"Dokumentation bereit":"Dokumentationstext bereit";if(hint)hint.textContent=allUpdated?"Die verknüpften Planquellen wurden mit der vorhandenen Aktion aktualisiert.":"Link und Text sind bereit. Mindestens eine Planquelle wurde nicht übernommen; bitte den Status im Text prüfen.";var labels={updated:"Planquelle aktualisiert",plan_mismatch:"Planquelle nicht übernommen: Plan stimmt nicht überein",exercise_mismatch:"Planquelle nicht übernommen: keine Übung zugeordnet",hook_unavailable:"Planquelle nicht übernommen: Aktualisierung nicht verfügbar",hook_failed:"Planquelle nicht übernommen: Aktualisierung fehlgeschlagen","nicht übernommen":"Planquelle nicht übernommen"};var failures=results.filter(function(result){return result.hook!=="updated";}).map(function(result){return labels[result.hook]||"Planquelle nicht übernommen";});if(hint&&failures.length)hint.textContent="Achtung: "+failures.join(" · ")+". Cockpit-Daten und Link bleiben erhalten.";output.value=results.map(function(result){return result.text;}).join("\n\n--------------------\n\n");modal.hidden=false;if(typeof window.KGGCockpitSetOutputLink==="function")window.KGGCockpitSetOutputLink(results.length===1?results[0].link:"");
  }
  function makeFinishLink(payload){
    try{return {link:makeLink(encodeV2(payload)),compact:true};}
    catch(err){
      // Never guess a cross-device identity. Keep the historical V1 escape
      // route only when a verified V2 bank reference is unavailable.
      if(!err||["bank_provider_missing","bank_provider_invalid","bank_ref_missing_or_ambiguous","bank_id_not_found","bank_identity_mismatch","cockpit_id_mismatch","duplicate_bank_id","duplicate_cockpit_id","exercise_id_collision"].indexOf(err.code)<0)throw err;
      return {link:makeLink(payload),compact:false};
    }
  }
  function finishSlot(index,skipRender){
    var slot=slots[index];if(!slot)return null;var output,hook="nicht übernommen";try{output=makeFinishLink(payloadFromSlot(slot,true));hook=dispatchPlanHook(slot);}catch(e){notice="Abschluss fehlgeschlagen ("+(e.code||"invalid_payload")+").";if(!skipRender)render();return null;}
    var text=documentationFor(slot,output.link);
    // Keep the portable link as the FINAL line of the documentation contract.
    if(!output.compact)text=text.replace("\n\nNeuer Cockpit-Link:\n","\n\nHinweis: Standard-Link V1; eindeutige Bankreferenz für den kompakten geräteübergreifenden Link fehlt.\n\nNeuer Cockpit-Link:\n");
    var result={slot:index,link:output.link,compact:output.compact,text:text,hook:hook};rememberSlot(normalizeSlot(payloadFromSlot(slot,true)));slot.lastCompletion=result;slots[index]=null;if(activeInput&&activeInput.slot===index)activeInput=null;if(!slotCount()){currentView="normal";setCockpitOpen(false);}if(!skipRender)render();return result;
  }
  function setCockpitOpen(open){if(document.body&&document.body.classList)document.body.classList.toggle("kggTherapyCockpitOpen",!!open);}
  function finishAll(){var results=[];for(var i=0;i<MAX_SLOTS;i++){var result=finishSlot(i,true);if(result)results.push(result);}currentView="normal";setCockpitOpen(false);render();if(results.length)showOutput(results);}
  function removeSlot(index){if(index<0||index>=MAX_SLOTS||!slots[index])return;slots[index]=null;if(activeInput&&activeInput.slot===index)activeInput=null;notice="";if(!slotCount()){currentView="normal";setCockpitOpen(false);}render();}
  function updateSlot(index,next,reason){
    if(index<0||index>=MAX_SLOTS||!slots[index])throw error("slot_not_found");
    var current=slots[index],source=next||{},name=String(source.name==null?current.name:source.name).trim()||"Plan ohne Patientendaten",exercises=Array.isArray(source.exercises)?source.exercises.map(exerciseInput):[];
    if(exercises.length>MAX_EXERCISES)throw error("exercise_count_invalid");
    var candidate={planId:source.planId==null?current.planId:cleanPlanId(source.planId),name:name,date:cleanDate(source.date==null?current.date:source.date),notes:source.notes==null?current.notes:cleanNotes(source.notes),notesManual:current.notesManual||source.notes!=null&&cleanNotes(source.notes)!==current.notes,editedAt:Math.max(Date.now(),Number(current.editedAt||0)+1),removedIds:(current.removedIds||[]).slice(),exercises:exercises};
    if(candidate.planId!==current.planId)throw error("plan_id_mismatch");
    current.exercises.forEach(function(old){if(!exercises.some(function(ex){return ex.id===old.id;})&&candidate.removedIds.indexOf(old.id)<0)candidate.removedIds.push(old.id);});
    exercises.forEach(function(ex){
      candidate.removedIds=candidate.removedIds.filter(function(id){return id!==ex.id;});
      var old=current.exercises.find(function(item){return item.id===ex.id;}),cells=manualCells(old&&old.manual,ex.sets),fields=(old&&old.manualFields||[]).slice();
      ex.today.forEach(function(pair,set){pair.forEach(function(value,field){if(!old||value!==(old.today[set]&&old.today[set][field]||""))cells[set][field]=true;});});
      MANUAL_FIELDS.forEach(function(field){if((!old||JSON.stringify(ex[field])!==JSON.stringify(old[field]))&&fields.indexOf(field)<0)fields.push(field);});
      ex.manual=cells;ex.manualFields=fields;
    });
    if(exercises.length)encodePayload(candidate);
    var normalized=normalizeSlot(candidate);normalized.sourceContentKey=current.sourceContentKey||current.contentKey;normalized.openExercise=Number.isInteger(source.openExercise)&&source.openExercise>=0&&source.openExercise<exercises.length?source.openExercise:null;normalized.contentKey=contentKey(candidate);slots[index]=normalized;rememberSlot(normalized);notice="";render();return slotSnapshot(normalized);
  }
  function syncSlotToPlan(index){if(index<0||index>=MAX_SLOTS||!slots[index])return "slot_not_found";return dispatchPlanHook(slots[index]);}
  function importDecodedPlan(decoded,compact){
    // Validate and merge an entire candidate before changing slots or storage.
    var index=matchingSlot(decoded.planId),incoming=normalizeSlot(decoded),saved=index>=0?slots[index]:readRemembered(decoded.planId);
    if(saved){var newer=saved.editedAt>=incoming.editedAt?saved:incoming,older=newer===saved?incoming:saved;incoming=mergePatientSlot(normalizeSlot(payloadFromSlot(newer,false)),older,true);}
    if(incoming.exercises.length){
      var candidate=payloadFromSlot(incoming,false);
      if(compact)encodeV2(candidate);else encodePayload(candidate);
    }
    if(index<0)index=firstFreeSlot();if(index<0)throw error("slots_full");slots[index]=incoming;rememberSlot(incoming);notice="";currentView="cockpit";setCockpitOpen(true);render();return {slot:index,state:getState()};
  }
  function importCode(value){
    var code=extractCode(value)||String(value||"").trim();
    return importDecodedPlan(decodeCode(code),false);
  }
  var v2ImportRunning=false;
  async function importCodeAsync(value){
    var code=extractCode(value)||String(value||"").trim();
    if(!isV2(code))return importCode(code);
    if(v2ImportRunning)throw error("import_busy");
    v2ImportRunning=true;
    try{
      var decoded;
      try{decoded=decodeV2(code);}
      catch(err){
        if(!err||["bank_id_not_found","bank_identity_mismatch","cockpit_id_mismatch"].indexOf(err.code)<0)throw err;
        var nativeSync=window.KGGNativeExerciseSync,refresh=nativeSync&&nativeSync.refreshForCockpit;
        if(typeof refresh!=="function"||await refresh.call(nativeSync,"cockpit_missing_exercise")!==true)throw error("bank_refresh_unavailable");
        // A refreshed bank is read locally. Never accept a guessed remote match.
        decoded=decodeV2(code);
      }
      return importDecodedPlan(decoded,true);
    }finally{v2ImportRunning=false;}
  }
  function openView(){currentView="cockpit";setCockpitOpen(true);render();}
  function closeView(){currentView="normal";activeInput=null;setCockpitOpen(false);render();}
  function clearIncomingParam(){try{var url=new URL(window.location.href),changed=false;["cockpit","kggtc"].forEach(function(name){if(url.searchParams.has(name)){url.searchParams.delete(name);changed=true;}});if(changed&&window.history&&history.replaceState)history.replaceState({},document.title,url.pathname+(url.search?url.search:"")+url.hash);}catch(e){}}
  function notify(message){var toast=document.getElementById("kggTherapyCockpitToast");if(!toast)return;toast.textContent=message;toast.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(function(){toast.classList.remove("show");},3200);}
  function installDom(){
    if(!document.body)return;
    if(!document.getElementById("kggTherapyCockpitButton")){
      var base=document.getElementById("baseToggle"),button=document.createElement(base?"span":"button");if(!base)button.type="button";button.id="kggTherapyCockpitButton";button.className="kgg-tc-entry";button.textContent="Cockpit";button.setAttribute("aria-label","Therapie-Cockpit öffnen");if(base){button.setAttribute("role","button");button.setAttribute("tabindex","0");base.appendChild(button);}else{var scanHub=document.getElementById("scanHub"),topbar=document.querySelector(".topbar"),vision=document.getElementById("visionBtn");if(scanHub)scanHub.appendChild(button);else if(topbar)topbar.insertBefore(button,vision||null);}
    }
    if(!document.getElementById("kggTherapyCockpitRoot")){
      var container=document.createElement("div");container.id="kggTherapyCockpitRoot";container.innerHTML='<div class="kgg-tc-shell"><header class="kgg-tc-header"><div class="kgg-tc-title"><strong>Therapie-Cockpit</strong><small>begleitete Trainingspläne</small></div><div class="kgg-tc-actions"><button type="button" class="kgg-tc-btn" data-tc-action="normal">Therapeuten-App</button><button type="button" class="kgg-tc-btn primary" data-tc-action="import-open">+ Cockpit-Link</button></div></header><main class="kgg-tc-board" id="kggTherapyCockpitBoard"></main><footer class="kgg-tc-footer"><small id="kggTherapyCockpitStatus">RAM-Sitzung · maximal 3 Slots</small><button type="button" class="kgg-tc-btn primary" data-tc-action="finish-all">Alle Pläne speichern</button></footer></div><div class="kgg-tc-modal" id="kggTherapyCockpitImportModal" hidden><div class="kgg-tc-sheet" role="dialog" aria-modal="true" aria-labelledby="kggTherapyCockpitImportTitle"><h2 id="kggTherapyCockpitImportTitle">Cockpit-Link laden</h2><p>Den vollständigen Link aus dem offiziellen Dokumentationsprogramm einfügen.</p><textarea class="kgg-tc-input" id="kggTherapyCockpitImportInput" spellcheck="false" autocomplete="off"></textarea><div class="kgg-tc-modal-actions"><button type="button" class="kgg-tc-btn" data-tc-action="import-cancel">Abbrechen</button><button type="button" class="kgg-tc-btn primary" data-tc-action="import-submit">Slot laden</button></div></div></div><div class="kgg-tc-modal" id="kggTherapyCockpitOutputModal" hidden><div class="kgg-tc-sheet" role="dialog" aria-modal="true" aria-labelledby="kggTherapyCockpitOutputTitle"><h2 id="kggTherapyCockpitOutputTitle">Dokumentation bereit</h2><p>Link und Text können jetzt in die Dokumentation kopiert werden.</p><textarea class="kgg-tc-output" id="kggTherapyCockpitOutput" readonly></textarea><div class="kgg-tc-modal-actions"><button type="button" class="kgg-tc-btn" data-tc-action="output-close">Schließen</button><button type="button" class="kgg-tc-btn primary" data-tc-action="output-copy">Text kopieren</button></div></div></div>';
      document.body.appendChild(container);
    }
    if(!document.getElementById("kggTherapyCockpitToast")){var toast=document.createElement("div");toast.id="kggTherapyCockpitToast";toast.className="kgg-tc-toast";toast.setAttribute("role","status");document.body.appendChild(toast);}
    root=document.getElementById("kggTherapyCockpitRoot");board=document.getElementById("kggTherapyCockpitBoard");
    var rootButton=document.getElementById("kggTherapyCockpitButton");if(rootButton){var directPlanClick=function(event){var handler=window.KGGTherapyCockpitDirectPlanClick;return typeof handler==="function"&&handler(event)===true;};rootButton.addEventListener("click",function(event){event.stopPropagation();if(directPlanClick(event))return;openView();});rootButton.addEventListener("keydown",function(event){if(event.key==="Enter"||event.key===" "){event.preventDefault();event.stopPropagation();if(directPlanClick(event))return;openView();}});}
    root.addEventListener("click",handleClick);
    root.addEventListener("input",function(event){var input=event.target;if(!input||!input.hasAttribute("data-tc-notes"))return;var slot=slots[Number(input.getAttribute("data-tc-notes"))];if(slot){slot.notes=cleanNotes(input.value);slot.notesManual=true;markEdited(slot);}});
    document.addEventListener("pointerdown",handleOutsidePointer,true);
    render();
    var incoming=extractCode(window.location.href);if(incoming){Promise.resolve().then(function(){return importCodeAsync(incoming);}).then(function(){clearIncomingParam();}).catch(function(e){notice="Cockpit-Link nicht geladen ("+(e.code||"invalid_format")+").";render();notify("Cockpit-Link konnte nicht geladen werden.");});}
  }
  function handleOutsidePointer(event){
    if(!activeInput||!document.body.classList.contains("kggTherapyCockpitOpen"))return;
    var target=event.target;if(target&&target.closest&& (target.closest("[data-tc-pad]")||target.closest('[data-tc-action="input"]')))return;
    activeInput=null;render();
    if(target&&root&&root.contains(target)){event.stopPropagation();event.preventDefault();}
  }
  function numberAttribute(target,name){var value=Number(target&&target.getAttribute(name));return Number.isInteger(value)?value:-1;}
  function handleClick(event){
    var target=event.target&&event.target.closest?event.target.closest("[data-tc-action]"):null;if(!target||!root.contains(target))return;var action=target.getAttribute("data-tc-action"),slot=numberAttribute(target,"data-tc-slot"),exercise=numberAttribute(target,"data-tc-ex"),set=numberAttribute(target,"data-tc-set"),field=target.getAttribute("data-tc-field");
    if(action==="normal"){closeView();return;}
    if(action==="use-previous"){var previousExercise=slots[slot]&&slots[slot].exercises[exercise];if(previousExercise&&previousExercise.previous[set]){previousExercise.today[set]=previousExercise.previous[set].slice();markCell(slots[slot],previousExercise,set,0);markCell(slots[slot],previousExercise,set,1);activeInput=null;render();}return;}
    if(action==="import-open"){document.getElementById("kggTherapyCockpitImportModal").hidden=false;setTimeout(function(){var input=document.getElementById("kggTherapyCockpitImportInput");if(input)input.focus();},0);return;}
    if(action==="import-cancel"){document.getElementById("kggTherapyCockpitImportModal").hidden=true;return;}
    if(action==="import-submit"){var input=document.getElementById("kggTherapyCockpitImportInput"),value=input&&input.value||"";Promise.resolve().then(function(){return importCodeAsync(value);}).then(function(){document.getElementById("kggTherapyCockpitImportModal").hidden=true;if(input)input.value="";}).catch(function(e){notify("Link nicht geladen: "+(e.code||"invalid_format"));});return;}
    if(action==="output-close"){document.getElementById("kggTherapyCockpitOutputModal").hidden=true;if(!slotCount())closeView();return;}
    if(action==="output-copy"){var output=document.getElementById("kggTherapyCockpitOutput");if(output&&navigator.clipboard)navigator.clipboard.writeText(output.value).then(function(){notify("Dokumentation kopiert.");}).catch(function(){notify("Kopieren im Browser nicht verfügbar.");});return;}
    if(action==="finish-all"){finishAll();return;}
    if(action==="toggle"){if(slots[slot]){slots[slot].openExercise=slots[slot].openExercise===exercise?null:exercise;activeInput=null;render();}return;}
    if(action==="input"){setActiveInput(slot,exercise,set,field);return;}
    if(action==="mode"){setActiveInput(slot,exercise,set,field);return;}
    if(action==="key"){applyKey(slot,exercise,set,field,target.getAttribute("data-tc-key"));return;}
    if(action==="remove"){removeSlot(slot);return;}
    if(action==="finish"){var result=finishSlot(slot);if(result)showOutput([result]);return;}
  }
  function getState(){return {version:1,view:currentView,slotCount:slotCount(),slots:slots.map(function(slot,index){return slot?{slot:index,name:slot.name,planId:slot.planId,contentKey:slot.contentKey,exerciseCount:slot.exercises.length,progress:slotProgress(slot),openExercise:slot.openExercise}:null;})};}
  installBankRegistryHooks();
  var api={patchId:PATCH_ID,prefix:PREFIX,registry:{entries:function(){return Object.keys(byId).map(function(id){var item=byId[id];return {id:item.id,key:item.key,name:item.name,canonical:!!item.canonical};});},lookup:function(value){var item=registryLookup(value);return item?{id:item.id,name:item.name}:null;},register:registerCanonical,derive:ensureDerived},encode:encodePayload,decode:decodeCode,encodeV2:encodeV2,decodeV2:decodeV2,isV2:isV2,makeLink:makeLink,fromPlan:buildFromPlan,contentKey:contentKey,importPatientPlan:importPatientPlan,getResumePlan:function(planId){return slotSnapshot(readRemembered(String(planId||"")));},importCode:importCode,importCodeAsync:importCodeAsync,getState:getState,getSlot:function(index){return slotSnapshot(slots[Number(index)]);},updateSlot:updateSlot,syncSlot:syncSlotToPlan,maxSlots:MAX_SLOTS,open:openView,close:closeView,finish:function(index){return finishSlot(Number(index));},remove:removeSlot};
  window.KGGTherapyCockpit=api;window.KGG_PATCHES=window.KGG_PATCHES||{};window.KGG_PATCHES[PATCH_ID]={installed:true,version:1};
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",installDom,{once:true});else installDom();
})();
</script>
<!-- KGG PATCH END kgg-v082-therapy-cockpit -->
