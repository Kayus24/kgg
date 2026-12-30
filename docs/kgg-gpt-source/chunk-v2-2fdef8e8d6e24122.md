  }

  // Raum-ID und Zeitstempel sind kein Inhalt. Ohne sie zeigt der Vergleich nur echte Änderungen.
  function contentOf(doc){
    return JSON.stringify([doc.exerciseBank,doc.tombstones.exerciseBank.map(item=>item.id).sort()]);
  }
  async function digest(text){
    const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)));
    return Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
  }
  function inRoom(doc,room){return {...doc,roomId:room,origin:{...doc.origin,roomId:room}};}
  async function runSync(){
    const library=window.KGGNativeExerciseSync;
    try{const me=await call('GET','/v1/me');account=me.account;room=me.roomId||'';}
    // Unterwegs gilt der letzte Drive-Schlüssel noch bis zu einer Stunde.
    catch(error){if(error.message!=='unreachable'||!account||!room)throw error;}
    if(account.status!=='approved')return;
    // Übungen gehen direkt zu Google Drive, der Praxis-Computer gibt nur den Schlüssel aus.
    const own=library.build(),list=(await native({operation:'driveList'})).documents;
    const seen=stored(SEEN_KEY,{}),known={};
    let failed=0;
    for(const item of list){
      if(item.id===own.origin.deviceId)continue;
      if(seen[item.id]===item.sha256){known[item.id]=item.sha256;continue;}
      try{
        const doc=(await native({operation:'driveRead',device:item.id})).document;
        await library.mergeTransport(inRoom(doc,own.roomId),{allowUnfollowed:true});
        known[item.id]=item.sha256;
      }catch(error){
        if(['unreachable','not_logged_in','not_approved','drive_not_connected','drive_unreachable'].includes(error.message))throw error;
        failed+=1;console.warn('Praxis-Bibliothek: Übungen eines Geräts nicht übernommen:',error);
      }
    }
    remember(SEEN_KEY,known);
    const signature=await digest(account.id+room+contentOf(library.build()));
    const inDrive=list.some(item=>item.id===own.origin.deviceId);
    if(!inDrive||stored(PUSHED_KEY,'')!==signature){
      await native({operation:'driveWrite',device:own.origin.deviceId},JSON.stringify(inRoom(await library.buildTransport(),room)));
      remember(PUSHED_KEY,signature);
    }
    lastSync=new Date().toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'});
    syncProblem=failed?'Einige Übungen konnten nicht übernommen werden. Die App versucht es wieder.':'';
  }
  function sync(){
    if(!available||!connection||!connection.signedIn)return Promise.resolve();
    if(!running)running=runSync().catch(error=>{syncProblem=errorText(error);}).finally(()=>{
      running=null;
      // Eine offene Eingabe darf der Hintergrund-Abgleich nicht löschen.
      const active=document.activeElement;
      if(!mode&&!(active&&active.closest&&active.closest('#kggPracticeModal input')))draw();
    });
    return running;
  }

  function install(){
    const modal=byId('kggPracticeModal');
    byId('kggPracticeClose').addEventListener('click',close);
    modal.addEventListener('click',event=>{if(event.target===modal)close();});
    if(!available)return;
    const entry=button('Praxis-Bibliothek verbinden',open);
    entry.id='kggPracticeOpen';entry.classList.add('kggPracticeEntry');
    byId('createPanel').after(entry);
    const menuItem=byId('tabletMenuPackagesBtn');
    if(menuItem)menuItem.after(make('button',{type:'button',id:'kggPracticeMenuOpen',className:'tabletSideMenuAction tabletMenuNavAction',onclick:()=>{const shut=byId('tabletMenuClose');if(shut)shut.click();open();}},
      make('span',{className:'tabletMenuActionIcon','aria-hidden':'true',textContent:'🏥'}),make('span',{textContent:'Praxis-Bibliothek'})));
    refresh().then(()=>{draw();sync();}).catch(()=>draw());
    window.addEventListener('kgg:native-sync-resume',sync);
    setInterval(()=>{if(document.visibilityState!=='hidden')sync();},60000);
  }
  window.KGGPractice={available,open,close,isInvite,acceptInvite,sync,kit:{call,make,button,face,withMessage,account:()=>account}};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});else install();
})();
</script>
<!-- KGG_ADMIN_ONLY_START -->
<script id="kgg-practice-team-script">
(function(){
  'use strict';
  const {call,make,button,face,withMessage,account}=window.KGGPractice.kit;
  const STATUS={pending:'Wartet auf Freigabe',approved:'Freigegeben',rejected:'Abgelehnt',revoked:'Zugriff beendet'};
  const ORDER=['pending','approved','revoked','rejected'];
  let people=null,confirming='',resetting='',links=null;
  const section=make('section',{id:'kggPracticeTeam',hidden:true});
  document.getElementById('kggPracticeMessage').before(section);

  async function load(){people=(await call('GET','/v1/admin/accounts')).accounts.filter(person=>!person.admin);}
  function act(work){return withMessage(async()=>{const text=await work();confirming='';resetting='';await load();return text;});}
  function setStatus(person,status,text){return act(async()=>{await call('POST','/v1/admin/accounts/'+person.id+'/status',{status});return person.name+text;});}
  function twice(key,first,second,action){
    return button(confirming===key?second:first,()=>{if(confirming===key)action();else{confirming=key;draw();}});
  }
  function card(person){
    const actions=make('div',{className:'kggPracticeActions'});
    if(person.status!=='approved')actions.append(button('Freigeben',()=>setStatus(person,'approved',' ist freigegeben.'),true));
    if(person.status==='pending')actions.append(button('Ablehnen',()=>setStatus(person,'rejected',' wurde abgelehnt.')));
    if(person.status==='approved')actions.append(
      twice('revoke'+person.id,'Zugriff beenden','Wirklich beenden?',()=>setStatus(person,'revoked',' hat keinen Zugriff mehr.')),
      button('Neues Passwort',()=>{resetting=resetting===person.id?'':person.id;draw();}));
    else if(person.status!=='pending')actions.append(twice('delete'+person.id,'Konto löschen','Endgültig löschen?',()=>act(async()=>{
      await call('DELETE','/v1/admin/accounts/'+person.id);return person.name+' wurde gelöscht.';})));
    const box=make('div',{className:'kggPracticePerson'},
      make('div',{className:'row'},face(person.avatar),make('div',{},make('b',{textContent:person.name}),
        make('small',{textContent:STATUS[person.status]+' · seit '+new Date(person.createdAt).toLocaleDateString('de-DE')}))),actions);
    if(resetting===person.id){
      const input=make('input',{id:'kggPracticeReset',type:'text',minLength:8,required:true,autocomplete:'off'});
      const form=make('form',{},make('div',{className:'field'},make('label',{htmlFor:'kggPracticeReset',textContent:'Neues Passwort für '+person.name}),input),
        make('button',{type:'submit',className:'primary',textContent:'Passwort speichern'}));
      form.addEventListener('submit',event=>{event.preventDefault();const password=input.value;act(async()=>{
        await call('POST','/v1/admin/accounts/'+person.id+'/password',{password});return 'Neues Passwort gespeichert. Sag es '+person.name+' persönlich.';});});
      box.append(form);
    }
    return box;
  }
  function draw(){
    const me=account();
    section.hidden=!(me&&me.admin);
    if(section.hidden){people=null;links=null;return;}
    section.replaceChildren(make('h2',{textContent:'Team'}));
    if(!people){
      section.append(button('Team laden',()=>withMessage(load)));
      return;
    }
    if(!people.length)section.append(make('p',{className:'notice',textContent:'Noch keine Anfragen.'}));
    [...people].sort((a,b)=>ORDER.indexOf(a.status)-ORDER.indexOf(b.status)||a.name.localeCompare(b.name,'de')).forEach(person=>section.append(card(person)));
    const qr=make('div',{className:'kggPracticeActions'},
      button(links?'QR-Code ausblenden':'Praxis-QR anzeigen',()=>{if(links){links=null;draw();}else withMessage(async()=>{links=(await call('GET','/v1/admin/join')).links;});}),
      twice('rotate','QR-Code ersetzen','Alten QR-Code ungültig machen?',()=>act(async()=>{links=(await call('POST','/v1/admin/join/rotate',{})).links;return 'Neuer QR-Code erstellt. Bitte neu ausdrucken.';})));
    section.append(qr);
    (links||[]).forEach(link=>{
      const image=make('img',{alt:'Praxis-QR-Code'});
      const code=window.qrcode(0,'M');code.addData(link);code.make();
      image.src=code.createDataURL(8,32);
      section.append(make('div',{className:'qrBox'},image));
    });
  }
  let loading=false;
  window.addEventListener('kgg:practice-drawn',()=>{
    draw();
    const me=account();
    if(me&&me.admin&&!people&&!loading&&document.getElementById('kggPracticeModal').classList.contains('open')){
      loading=true;load().then(draw).catch(()=>{}).finally(()=>{loading=false;});
    }
  });
})();
</script>
<!-- KGG_ADMIN_ONLY_END -->
<!-- KGG PATCH END kgg-v157-practice-accounts -->
