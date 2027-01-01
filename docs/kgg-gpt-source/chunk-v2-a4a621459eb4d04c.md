<!-- KGG PATCH START kgg-v157-practice-accounts -->
<!-- Praxis-Konten -->
<style id="kgg-practice-style">
  .kggPracticeEntry{width:100%;margin-top:10px;min-height:44px;text-align:left}
  .kggPracticeEntry[hidden],#kggPracticeModal [hidden]{display:none!important}
  #kggPracticeModal .grid2{margin-top:10px}
  #kggPracticeModal button{min-height:46px}
  .kggPracticeFaces{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px;border:0;padding:0;margin:8px 0}
  .kggPracticeFaces label{display:block;cursor:pointer}
  .kggPracticeFaces input{position:absolute;opacity:0;pointer-events:none}
  .kggPracticeFace{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:#edf5ff;border:3px solid transparent;font-size:24px;line-height:1}
  .kggPracticeFaces input:checked+.kggPracticeFace{border-color:var(--accent);background:#dcecff}
  .kggPracticeFaces input:focus-visible+.kggPracticeFace{outline:3px solid #5ea7e8;outline-offset:2px}
  .kggPracticePerson{border:1px solid var(--line);border-radius:16px;padding:10px 12px;margin-top:8px}
  .kggPracticePerson .row b{overflow-wrap:anywhere}
  .kggPracticePerson small{display:block;color:var(--muted);font-weight:800}
  @media (min-width:760px){.kggPracticeEntry{display:none}}
  #kggPracticeModal section h2{margin-top:18px}
  .kggPracticeActions{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
  .kggPracticeActions button{flex:1 1 130px}
</style>
<div class="modal" id="kggPracticeModal" role="dialog" aria-modal="true" aria-labelledby="kggPracticeTitle"><div class="sheet">
  <h2 id="kggPracticeTitle">Praxis-Bibliothek</h2>
  <div id="kggPracticeView"></div>
  <p class="notice" id="kggPracticeMessage" role="status" hidden></p>
  <button class="mutedBtn" id="kggPracticeClose" type="button" style="width:100%;margin-top:12px">Schließen</button>
</div></div>
<script id="kgg-practice-script">
(function(){
  'use strict';
  const FACES=['🦊','🐻','🐼','🐨','🦁','🐯','🐸','🐵','🐧','🦉','🐢','🐬','🐝','🦋','🐙','🦄','🌻','🌵','🍀','⭐','⚽','🚲','🎸','🏔️'];
  const JOIN_KEY='kgg_practice_join_v1',SEEN_KEY='kgg_practice_seen_v1',PUSHED_KEY='kgg_practice_pushed_v1',OWN_DELETES_KEY='kgg_practice_own_deletes_v1';
  const INVITE=/^https:\/\/kayus24\.github\.io\/kgg\/beitritt\/#a=(\d{1,3}(?:\.\d{1,3}){3}:\d{1,5})&f=([a-f0-9]{64})&c=([a-f0-9]{32})$/;
  const ERRORS={
    unreachable:'Der Praxis-Computer ist nicht erreichbar. Bist du im Praxis-WLAN und läuft der Computer?',
    wrong_computer:'Das ist nicht der richtige Praxis-Computer. Bitte den QR-Code in der Praxis neu scannen.',
    login_failed:'Name oder Passwort stimmt nicht.',
    not_logged_in:'Bitte neu anmelden.',
    try_later:'Zu viele Versuche. Bitte in 15 Minuten noch einmal.',
    invalid_name:'Der Name muss 2 bis 40 Zeichen haben.',
    invalid_password:'Bitte gib ein Passwort ein.',
    name_taken:'Diesen Namen gibt es schon. Bitte einen anderen wählen.',
    invalid_join_code:'Dieser QR-Code ist nicht mehr gültig. Bitte den aktuellen QR-Code in der Praxis scannen.',
    too_many_requests_pending:'Gerade warten zu viele Anfragen. Bitte später noch einmal.',
    drive_not_connected:'Google Drive ist am Praxis-Computer nicht verbunden. Bitte dort neu anmelden.',
    drive_unreachable:'Google Drive ist nicht erreichbar. Hat dein Gerät Internet?',
    drive_failed:'Google Drive antwortet gerade nicht richtig. Die App versucht es wieder.',
    too_many_devices:'Dein Konto ist schon auf zu vielen Geräten. Bitte sprich mit der Praxisleitung.',
    too_large:'Die Übungsbibliothek ist größer als 8 MB.'
  };
  const bridge=window.KGGAndroidPractice;
  const available=!!(bridge&&typeof bridge.send==='function');
  const byId=id=>document.getElementById(id);
  const pending=new Map();
  let sequence=0,connection=null,account=null,mode='',running=null,lastSync='',syncProblem='',room='',offered=null;

  function make(tag,props,...children){
    const node=document.createElement(tag);
    for(const [key,value] of Object.entries(props||{})){
      if(key==='onclick')node.addEventListener('click',value);
      else if(key in node&&key!=='list')node[key]=value;
      else node.setAttribute(key,value);
    }
    node.append(...children.filter(child=>child!=null));
    return node;
  }
  function button(text,action,primary){return make('button',{type:'button',className:primary?'primary':'mutedBtn',textContent:text,onclick:action});}
  function face(index){return make('span',{className:'kggPracticeFace','aria-hidden':'true',textContent:FACES[index]||'🙂'});}
  function errorText(error){return ERRORS[error&&error.message]||'Das hat nicht geklappt. Bitte noch einmal versuchen.';}
  function say(text){const box=byId('kggPracticeMessage');box.textContent=text||'';box.hidden=!text;}
  function stored(key,fallback){try{return JSON.parse(localStorage.getItem(key))||fallback;}catch(err){return fallback;}}
  function remember(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch(err){/* Nur ein Merker: ohne ihn wird erneut geladen. */}}

  function native(header,body){
    return new Promise((resolve,reject)=>{
      const id='p'+(++sequence)+'-'+Date.now().toString(36);
      const timer=setTimeout(()=>{pending.delete(id);reject(new Error('unreachable'));},60000);
      pending.set(id,{resolve,reject,timer});
      if(bridge.send(JSON.stringify({...header,id}),body||'')!==true){clearTimeout(timer);pending.delete(id);reject(new Error('busy'));}
    });
  }
  window.addEventListener('kgg:practice-result',event=>{
    let answer;try{answer=JSON.parse(event.detail);}catch(err){return;}
    const job=pending.get(answer.id);if(!job)return;
    pending.delete(answer.id);clearTimeout(job.timer);
    if(answer.error)job.reject(new Error(answer.error));else job.resolve(answer);
  });
  async function call(method,path,body){
    const answer=await native({operation:'request',method,path},body===undefined?'':JSON.stringify(body));
    if(answer.status<200||answer.status>299){
      if(answer.body.error==='not_logged_in'){account=null;connection.signedIn=false;}
      throw new Error(answer.body.error||'failed');
    }
    return answer.body;
  }
  async function refresh(){
    connection=await native({operation:'status'});
    if(connection.signedIn){
      try{account=(await call('GET','/v1/me')).account;}
      catch(error){if(error.message!=='not_logged_in')throw error;}
    }else account=null;
  }

  async function withMessage(action){
    say('Einen Moment …');
    const controls=[...byId('kggPracticeModal').querySelectorAll('button')].filter(item=>item.id!=='kggPracticeClose');
    controls.forEach(item=>{item.disabled=true;});
    try{say(await action()||'');}
    catch(error){say(errorText(error));}
    finally{controls.forEach(item=>{item.disabled=false;});draw();}
  }
  function field(label,props){
    const input=make('input',{required:true,...props});
    return [make('div',{className:'field'},make('label',{htmlFor:props.id,textContent:label}),input),input];
  }
  function drawForm(view,isNew){
    const [nameRow,name]=field('Name',{id:'kggPracticeName',autocomplete:'username',minLength:2,maxLength:40});
    const [passRow,pass]=field('Passwort',{id:'kggPracticePass',type:'password',autocomplete:isNew?'new-password':'current-password'});
    const [againRow,again]=field('Passwort wiederholen',{id:'kggPracticeAgain',type:'password',autocomplete:'new-password'});
    const faces=make('fieldset',{className:'kggPracticeFaces'},make('legend',{className:'label',textContent:'Profilbild'}));
    if(isNew)FACES.forEach((emoji,index)=>faces.append(make('label',{},make('input',{type:'radio',name:'kggPracticeFace',value:String(index),checked:index===0,'aria-label':'Profilbild '+(index+1)}),face(index))));
    else again.required=false;
    const form=make('form',{},nameRow,isNew?faces:null,passRow,isNew?againRow:null,
      make('div',{className:'grid2'},button('Zurück',()=>{mode='';say('');draw();}),make('button',{type:'submit',className:'primary',textContent:isNew?'Konto erstellen':'Anmelden'})));
    form.addEventListener('submit',event=>{
      event.preventDefault();
      if(isNew&&pass.value!==again.value){say('Die Passwörter sind nicht gleich.');return;}
      const entered={name:name.value,password:pass.value};
      if(isNew){entered.avatar=Number(form.querySelector('input[type=radio]:checked').value);entered.joinCode=stored(JOIN_KEY,'');}
      say('Einen Moment …');
      const submit=form.querySelector('[type=submit]');submit.disabled=true;
      call('POST',isNew?'/v1/register':'/v1/login',entered).then(answer=>{
        account=answer.account;connection.signedIn=true;mode='';say('');draw();sync();
      }).catch(error=>{submit.disabled=false;say(errorText(error));});
    });
    view.append(form);
  }
  function draw(){
    const view=byId('kggPracticeView');view.replaceChildren();
    const entry=byId('kggPracticeOpen');
    const label=!account?(connection&&connection.signedIn?'Praxis-Bibliothek: gerade nicht verbunden':'Praxis-Bibliothek verbinden'):account.status==='approved'?'Praxis-Bibliothek: '+(syncProblem?'gerade nicht verbunden':'verbunden'):account.status==='pending'?'Praxis-Bibliothek: wartet auf Freigabe':'Praxis-Bibliothek: kein Zugriff';
    if(entry)entry.textContent=label;
    if(offered){
      const {invite,choice}=offered;
      view.append(make('p',{className:'notice',textContent:'Mit dem Praxis-Computer verbinden? Bestätige nur, wenn du gerade den QR-Code im Aufenthaltsraum gescannt hast.'}),
        make('div',{className:'grid2'},button('Abbrechen',()=>{close();draw();}),button('Verbinden',()=>acceptInvite(invite,choice),true)));
    }else if(!connection||!connection.configured){
      const invite=make('input',{id:'kggPracticeInvite',type:'url',autocomplete:'off'});
      view.append(make('p',{className:'notice',textContent:'Scanne den QR-Code aus dem Aufenthaltsraum mit „Plan scannen“. Dein Handy muss im Praxis-WLAN sein.'}),
        make('div',{className:'field'},make('label',{htmlFor:'kggPracticeInvite',textContent:'Oder den Link einfügen'}),invite),
        button('Verbinden',()=>{if(!acceptInvite(invite.value))say('Das ist kein gültiger Praxis-Link.');},true));
    }else if(!account&&connection.signedIn){
      view.append(make('p',{className:'notice',textContent:'Der Praxis-Computer ist gerade nicht erreichbar. Deine geladenen Übungen kannst du weiter nutzen.'}),
        button('Noch einmal versuchen',()=>withMessage(refresh),true));
    }else if(!account&&mode){drawForm(view,mode==='new');
    }else if(!account){
      view.append(make('p',{className:'notice',textContent:'Hast du schon ein Konto?'}),
        make('div',{className:'grid2'},button('Ja, anmelden',()=>{mode='login';say('');draw();}),button('Neues Konto erstellen',()=>{mode='new';say('');draw();},true)));
    }else{
      const texts={
        pending:'Dein Konto wartet auf Freigabe. Du kannst die App schon benutzen. Die gemeinsamen Übungen kommen nach der Freigabe.',
        approved:syncProblem||(lastSync?'Übungen zuletzt abgeglichen um '+lastSync+' Uhr.':'Übungen werden abgeglichen.'),
        rejected:'Deine Anfrage wurde abgelehnt. Bitte sprich mit der Praxisleitung.',
        revoked:'Dein Zugriff wurde beendet. Bitte sprich mit der Praxisleitung.'
      };
      view.append(make('div',{className:'row'},face(account.avatar),make('b',{textContent:account.name})),
        make('p',{className:'notice',textContent:texts[account.status]||''}),
        make('div',{className:'grid2'},
          button('Abmelden',()=>withMessage(async()=>{await call('POST','/v1/logout');account=null;connection.signedIn=false;return 'Du bist abgemeldet.';})),
          button(account.status==='approved'?'Jetzt abgleichen':'Status prüfen',()=>withMessage(async()=>{await sync();}),true)));
    }
    window.dispatchEvent(new CustomEvent('kgg:practice-drawn'));
  }
  function open(){
    byId('kggPracticeModal').classList.add('open');say('');draw();
    refresh().then(()=>{draw();sync();}).catch(error=>{say(errorText(error));draw();});
  }
  function close(){offered=null;byId('kggPracticeModal').classList.remove('open');}

  function isInvite(raw){return available&&INVITE.test(String(raw||'').trim());}
  // Diesen Weg kann jede Webseite auslösen. Darum wird erst nach dem Antippen verbunden.
  function offerInvite(raw,choice){
    if(!isInvite(raw))return false;
    offered={invite:raw,choice};
    byId('kggPracticeModal').classList.add('open');say('');draw();
    return true;
  }
  function acceptInvite(raw,choice){
    if(!isInvite(raw))return false;
    offered=null;
    const [,address,fingerprint,code]=INVITE.exec(String(raw).trim());
    remember(JOIN_KEY,code);
    byId('kggPracticeModal').classList.add('open');say('Einen Moment …');
    native({operation:'configure',address,fingerprint}).then(refresh).then(()=>{if(!account&&!connection.signedIn)mode=choice==='neu'?'new':choice==='alt'?'login':'';say('');draw();sync();})
      .catch(error=>{say(errorText(error));draw();});
    return true;
  }

  // Raum-ID und Zeitstempel sind kein Inhalt. Ohne sie zeigt der Vergleich nur echte Änderungen.
  function contentOf(doc){
    return JSON.stringify([doc.exerciseBank,doc.tombstones.exerciseBank.map(item=>item.id).sort()]);
  }
  async function digest(text){
    const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)));
    return Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
  }
  // Ohne Löschrecht Gelöschtes bleibt für immer nur auf diesem Gerät, auch wenn das Recht später kommt.
  // Es gilt ab dem Abgleich, bei dem dieses Gerät davon erfährt.
  function sharedDeletes(tombstones){
    if(account.admin)return ()=>true;
    const before=stored(OWN_DELETES_KEY,{}),same=before.account===account.id;
    const own=new Set(same?before.ids:[]);
    if(!same||!before.allowed||!account.mayDelete)tombstones.forEach(item=>own.add(item.id));
    remember(OWN_DELETES_KEY,{account:account.id,allowed:account.mayDelete,ids:[...own]});
    return item=>account.mayDelete&&!own.has(item.id);
  }
  function withDeletes(doc,shared){return {...doc,tombstones:{...doc.tombstones,exerciseBank:doc.tombstones.exerciseBank.filter(shared)}};}
  function inRoom(doc,room){return {...doc,roomId:room,origin:{...doc.origin,roomId:room}};}
  async function runSync(){
    const library=window.KGGNativeExerciseSync;
    try{const me=await call('GET','/v1/me');account=me.account;room=me.roomId||'';}
    // Unterwegs gilt der letzte Drive-Schlüssel noch bis zu einer Stunde.
    catch(error){if(error.message!=='unreachable'||!account||!room)throw error;}
    if(account.status!=='approved')return;
    // Übungen gehen direkt zu Google Drive. Der Praxis-Computer gibt nur den Leseschlüssel
    // und für jedes Hochladen eine Adresse aus, die nur die eigene Datei annimmt.
    const own=library.build(),list=(await native({operation:'driveList'})).documents;
    const ownFile=account.id+'.'+own.origin.deviceId,seen=stored(SEEN_KEY,{}),known={};
    const shared=sharedDeletes(own.tombstones.exerciseBank);
    let failed=0;
    for(const item of list){
      if(item.id===ownFile)continue;
      // Mit neuem Löschrecht zählt dieselbe Datei noch einmal.
      const version=item.sha256+(item.mayDelete?'+':'');
      if(seen[item.id]===version){known[item.id]=version;continue;}
      try{
        const doc=(await native({operation:'driveRead',device:item.id})).document;
        await library.mergeTransport(inRoom(doc,own.roomId),{allowUnfollowed:true});
        known[item.id]=version;
      }catch(error){
        if(['unreachable','not_logged_in','not_approved','drive_not_connected','drive_unreachable'].includes(error.message))throw error;
        failed+=1;console.warn('Praxis-Bibliothek: Übungen eines Geräts nicht übernommen:',error);
      }
    }
    remember(SEEN_KEY,known);
    const signature=await digest(account.id+room+contentOf(withDeletes(library.build(),shared)));
    const inDrive=list.some(item=>item.id===ownFile);
    let waiting=false;
    if(!inDrive||stored(PUSHED_KEY,'')!==signature){
      try{
        await native({operation:'driveWrite',device:own.origin.deviceId},JSON.stringify(inRoom(withDeletes(await library.buildTransport(),shared),room)));
        remember(PUSHED_KEY,signature);
      }catch(error){if(error.message!=='unreachable')throw error;waiting=true;}
    }
    lastSync=new Date().toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'});
    syncProblem=failed?'Einige Übungen konnten nicht übernommen werden. Die App versucht es wieder.':waiting?'Übungen aus der Praxis sind aktuell. Deine Änderungen werden geteilt, sobald du im Praxis-WLAN bist.':'';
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
  window.KGGPractice={available,open,close,isInvite,acceptInvite,offerInvite,sync,kit:{call,make,button,face,withMessage,account:()=>account}};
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
      button(person.mayDelete?'Löschen für alle: erlaubt':'Löschen für alle: gesperrt',()=>act(async()=>{
        await call('POST','/v1/admin/accounts/'+person.id+'/delete-right',{allowed:!person.mayDelete});
        return person.mayDelete?person.name+' kann Übungen nur noch auf dem eigenen Gerät löschen.':person.name+' darf Übungen jetzt für alle löschen. Früher Gelöschtes bleibt für alle anderen erhalten.';})),
      button('Neues Passwort',()=>{resetting=resetting===person.id?'':person.id;draw();}));
    else if(person.status!=='pending')actions.append(twice('delete'+person.id,'Konto löschen','Endgültig löschen?',()=>act(async()=>{
      await call('DELETE','/v1/admin/accounts/'+person.id);return person.name+' wurde gelöscht.';})));
    const box=make('div',{className:'kggPracticePerson'},
      make('div',{className:'row'},face(person.avatar),make('div',{},make('b',{textContent:person.name}),
        make('small',{textContent:STATUS[person.status]+' · seit '+new Date(person.createdAt).toLocaleDateString('de-DE')}))),actions);
    if(resetting===person.id){
      const input=make('input',{id:'kggPracticeReset',type:'text',required:true,autocomplete:'off'});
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
