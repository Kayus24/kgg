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
  const JOIN_KEY='kgg_practice_join_v1',SEEN_KEY='kgg_practice_seen_v1',PUSHED_KEY='kgg_practice_pushed_v1';
  const INVITE=/^https:\/\/kayus24\.github\.io\/kgg\/beitritt\/#a=(\d{1,3}(?:\.\d{1,3}){3}:\d{1,5})&f=([a-f0-9]{64})&c=([a-f0-9]{32})$/;
  const ERRORS={
    unreachable:'Der Praxis-Computer ist nicht erreichbar. Bist du im Praxis-WLAN und läuft der Computer?',
    wrong_computer:'Das ist nicht der richtige Praxis-Computer. Bitte den QR-Code in der Praxis neu scannen.',
    login_failed:'Name oder Passwort stimmt nicht.',
    not_logged_in:'Bitte neu anmelden.',
    try_later:'Zu viele Versuche. Bitte in 15 Minuten noch einmal.',
    invalid_name:'Der Name muss 2 bis 40 Zeichen haben.',
    invalid_password:'Das Passwort braucht mindestens 8 Zeichen.',
    name_taken:'Diesen Namen gibt es schon. Bitte einen anderen wählen.',
    invalid_join_code:'Dieser QR-Code ist nicht mehr gültig. Bitte den aktuellen QR-Code in der Praxis scannen.',
    too_many_requests_pending:'Gerade warten zu viele Anfragen. Bitte später noch einmal.',
    drive_not_connected:'Google Drive ist am Praxis-Computer nicht verbunden. Bitte dort neu anmelden.',
    drive_unreachable:'Google Drive ist nicht erreichbar. Hat dein Gerät Internet?',
    drive_failed:'Google Drive antwortet gerade nicht richtig. Die App versucht es wieder.',
    too_large:'Die Übungsbibliothek ist größer als 8 MB.'
  };
  const bridge=window.KGGAndroidPractice;
  const available=!!(bridge&&typeof bridge.send==='function');
  const byId=id=>document.getElementById(id);
  const pending=new Map();
  let sequence=0,connection=null,account=null,mode='',running=null,lastSync='',syncProblem='',room='';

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
    const [passRow,pass]=field(isNew?'Passwort (mindestens 8 Zeichen)':'Passwort',{id:'kggPracticePass',type:'password',autocomplete:isNew?'new-password':'current-password'});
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
    if(!connection||!connection.configured){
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
  function close(){byId('kggPracticeModal').classList.remove('open');}

  function isInvite(raw){return available&&INVITE.test(String(raw||'').trim());}
  function acceptInvite(raw){
    if(!isInvite(raw))return false;
    const [,address,fingerprint,code]=INVITE.exec(String(raw).trim());
    remember(JOIN_KEY,code);
    byId('kggPracticeModal').classList.add('open');say('Einen Moment …');
    native({operation:'configure',address,fingerprint}).then(refresh).then(()=>{say('');draw();sync();})
      .catch(error=>{say(errorText(error));draw();});
    return true;
