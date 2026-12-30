# KGG Patient Source Chunk 011

- Source file: `patient-day-history.js`
- Characters: 1-17824
- Full source SHA-256: `e73d245fc5c52c7437426860a89bd21a752319b8b06382ec31472560e3358196`

```
(()=>{
  const VERSION='v6_continuous_days_history';
  const STYLE='kggPatientDayHistoryStyle';
  const LANG='kggPatientLang';
  const MULTI_KEY='kggPatientMultiPlansV1';
  const $=id=>document.getElementById(id);
  const en=()=>localStorage.getItem(LANG)==='en';
  const T=(de,enText)=>en()?enText:de;
  const safe=f=>{try{return f()}catch(e){return null}};
  const today=()=>safe(()=>next())||1;
  let switching=false;
  let historyLimit=30;

  function readMulti(){try{return JSON.parse(localStorage.getItem(MULTI_KEY)||'null')}catch(e){return null}}
  function multiPlans(){const s=readMulti();return s&&Array.isArray(s.plans)?s.plans:[]}
  function currentPlanIndex(){const s=readMulti();return Math.max(0,Math.min(Number(s&&s.active)||0,multiPlans().length-1))}
  function currentPlanRecord(){const arr=multiPlans();if(arr.length)return arr[currentPlanIndex()]||{};return safe(()=>p)||{}}
  function activePlanName(){const rec=currentPlanRecord();return rec&&(rec.t||rec.title||rec.name)||''}
  function activePlanDesc(){const rec=currentPlanRecord();return rec&&(rec.desc||rec.description||rec.info||rec.note||rec.patientInfo||rec.patientNote||rec.subtitle)||''}

  function ensureStyle(){
    const old=$(STYLE);if(old)old.remove();
    const s=document.createElement('style');s.id=STYLE;s.textContent=`
      #kggActionFab{left:14px!important;bottom:calc(14px + env(safe-area-inset-bottom))!important}
      #days{display:none!important}
      #kggDayHub{border:0;border-radius:0;background:transparent;padding:0;margin:6px 0 10px;box-shadow:none}
      #kggHistoryToggle,#kggOtherPlanBtn{width:100%;min-height:42px;margin:0 0 8px;border-radius:999px;border:1px solid #cbd5e1;background:#fff;color:#111827;font-size:14px;font-weight:950;touch-action:manipulation;box-shadow:0 4px 12px rgba(15,23,42,.04)}
      #kggOtherPlanBtn{display:flex;align-items:center;justify-content:center;gap:8px;border-color:#93c5fd;background:linear-gradient(90deg,#eff6ff,#fff);color:#1d4ed8;box-shadow:0 7px 18px rgba(37,99,235,.10)}
      #kggHistoryToggle:active,#kggOtherPlanBtn:active{transform:scale(.985);background:#f8fafc}
      .kggCurrentDay{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:8px;border:1px solid #dbe3ef;border-radius:15px;background:#fff;padding:9px 10px;min-height:46px}
      .kggCurrentDayBig{font-size:16px;font-weight:950;letter-spacing:-.02em}.kggCurrentDayMeta{font-size:12px;color:#64748b;font-weight:850;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:44vw}.kggCurrentDayBadge{border-radius:999px;border:1px solid #cbd5e1;background:#f8fafc;color:#334155;padding:5px 8px;font-size:12px;font-weight:950;white-space:nowrap}
      #plan.kggSwitchOut #list{animation:kggPlanOut .14s ease both}#plan.kggSwitchIn #list{animation:kggPlanIn .24s cubic-bezier(.16,.84,.44,1) both}
      @keyframes kggPlanOut{from{opacity:1;transform:translateX(0)}to{opacity:.35;transform:translateX(-18px)}}@keyframes kggPlanIn{from{opacity:.25;transform:translateX(22px)}to{opacity:1;transform:translateX(0)}}
      #kggHistoryBackdrop{position:fixed;inset:0;z-index:2550;background:rgba(15,23,42,.06);backdrop-filter:blur(1px);animation:kggFadeIn .14s ease both}#kggHistoryBackdrop[hidden]{display:none!important}
      #kggHistoryList{position:fixed;z-index:2551;left:max(10px,calc(50vw - 380px));top:118px;width:min(430px,calc(100vw - 24px));max-height:calc(100dvh - 150px);overflow:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;display:grid;gap:7px;padding:8px;background:rgba(255,255,255,.96);border:1px solid #dbe3ef;border-radius:18px;box-shadow:0 20px 64px rgba(15,23,42,.20);animation:kggFloatHistIn .18s cubic-bezier(.16,.84,.44,1) both}#kggHistoryList[hidden]{display:none!important}
      .kggDayCard{width:100%;text-align:left;border:1px solid #dbe3ef;border-radius:14px;background:#fff;padding:8px 9px;display:block;touch-action:manipulation}.kggDayCard:active{transform:scale(.99);background:#eff6ff}.kggDayCard.done{border-color:#bbf7d0;background:#f0fdf4}.kggDayHead{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:5px}.kggDayHead b{font-size:14px}.kggDayPill{border-radius:999px;border:1px solid #cbd5e1;background:#f8fafc;padding:4px 7px;font-size:11px;font-weight:950;color:#334155}.kggDayCard.done .kggDayPill{background:#dcfce7;border-color:#86efac;color:#166534}.kggDayExerciseList{display:grid;gap:3px;margin-top:3px}.kggDayExercise{font-size:11px;color:#334155;line-height:1.22;background:rgba(248,250,252,.78);border:1px solid #e2e8f0;border-radius:9px;padding:5px 7px}.kggDayExercise b{font-size:11px}.kggEmptyHist{font-size:12px;color:#64748b;padding:12px;text-align:center}
      #kggPlanDialogBackdrop{position:fixed;inset:0;z-index:2700;background:rgba(15,23,42,.18);animation:kggFadeIn .14s ease both}#kggPlanDialogBackdrop[hidden]{display:none!important}
      #kggPlanDialog{position:fixed;z-index:2701;left:max(12px,calc(50vw - 220px));top:112px;width:min(440px,calc(100vw - 24px));max-height:calc(100dvh - 140px);overflow:auto;background:#fff;border:1px solid #dbe3ef;border-radius:20px;box-shadow:0 24px 70px rgba(15,23,42,.24);padding:12px;animation:kggPlanDialogIn .18s cubic-bezier(.16,.84,.44,1) both}#kggPlanDialog[hidden]{display:none!important}
      .kggPlanDialogHead{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}.kggPlanDialogHead b{font-size:16px}.kggPlanClose{border:1px solid #cbd5e1;border-radius:999px;background:#fff;font-weight:950;min-width:36px;min-height:36px}.kggPlanOption{width:100%;text-align:left;border:1px solid #dbe3ef;background:#fff;border-radius:15px;padding:10px;margin:0 0 8px;display:block}.kggPlanOption.active{border-color:#2563eb;background:#eff6ff}.kggPlanOption b{font-size:15px}.kggPlanOption small{display:block;margin-top:4px;color:#64748b;font-weight:800;line-height:1.3}.kggPlanOption .pill{float:right;border:1px solid #bfdbfe;border-radius:999px;padding:3px 7px;font-size:11px;color:#1d4ed8;font-weight:950;background:#dbeafe}
      @keyframes kggFloatHistIn{from{opacity:0;transform:translateY(-8px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}@keyframes kggPlanDialogIn{from{opacity:0;transform:translateY(10px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}@keyframes kggFadeIn{from{opacity:0}to{opacity:1}}
      @media(max-width:430px){#kggActionFab{left:12px!important;bottom:12px!important}.kggCurrentDayBig{font-size:15px}.kggCurrentDayMeta{max-width:38vw}#kggHistoryList{left:10px;right:10px;top:100px;width:auto;max-height:calc(100dvh - 126px);border-radius:16px}#kggPlanDialog{left:10px;right:10px;top:96px;width:auto;max-height:calc(100dvh - 118px);border-radius:18px}.kggDayCard{padding:7px 8px}.kggDayExercise{font-size:10.8px}}
      @media(prefers-reduced-motion:reduce){#plan.kggSwitchOut #list,#plan.kggSwitchIn #list,#kggPlanDialog{animation:none!important}}
    `;document.head.appendChild(s)
  }

  function ensureBackdrop(){if($('kggHistoryBackdrop'))return;const bd=document.createElement('div');bd.id='kggHistoryBackdrop';bd.hidden=true;bd.onclick=closeHistory;document.body.appendChild(bd)}
  function ensurePlanDialog(){if(!$('kggPlanDialogBackdrop')){const bd=document.createElement('div');bd.id='kggPlanDialogBackdrop';bd.hidden=true;bd.onclick=closePlanDialog;document.body.appendChild(bd)}if(!$('kggPlanDialog')){const dlg=document.createElement('div');dlg.id='kggPlanDialog';dlg.hidden=true;dlg.onclick=e=>e.stopPropagation();document.body.appendChild(dlg)}}
  function valAt(ei,s,side,key,day){return String(safe(()=>v[k(ei,s,side,key,day)])||'').trim()}
  function painAt(ei,s,day){return Number(safe(()=>v[k(ei,s,'P','pain',day)])||0)}
  function dayDone(day){return Array.isArray(done)&&done.includes(day)}
  function unitLabel(x){const raw=String(x||''),i18n=window.KGGPatientI18n;if(i18n&&typeof i18n.unitLabel==='function')return i18n.unitLabel(raw);return en()?raw.replace(/\bWdh\b/g,'reps').replace(/\bSek\.?\b/g,'sec'):raw.replace(/\breps\b/g,'Wdh').replace(/\bsec\.?\b/g,'Sek.')}
  function exerciseName(ex){const i18n=window.KGGPatientI18n;return i18n&&typeof i18n.exerciseName==='function'?i18n.exerciseName(ex.n):ex.n}
  function activeUnit(x){const s=String(x??'').trim();return !!s&&!/^(keine|none|-)$/i.test(s)}
  function exSummary(day,ei,ex){const sets=Number(ex.sets)||3,sides=ex.side==='LR'?['L','R']:['B'],hasA=activeUnit(ex.u),hasB=activeUnit(ex.m);let doneSets=0,parts=[],painMax=0;const fmt=(a,b)=>hasA&&hasB?(a||'?')+' '+unitLabel(ex.u)+' × '+(b||'?')+' '+unitLabel(ex.m):hasA?(a||'?')+' '+unitLabel(ex.u):hasB?(b||'?')+' '+unitLabel(ex.m):'';for(let s=1;s<=sets;s++){let any=false;sides.forEach(side=>{const a=valAt(ei,s,side,'a',day),b=valAt(ei,s,side,'b',day),hasValue=(hasA&&!!a)||(hasB&&!!b);if(hasValue){any=true;parts.push((side==='B'?'':side+': ')+fmt(a,b));}});if(any)doneSets++;const pv=painAt(ei,s,day);if(pv>painMax)painMax=pv;}const globalPain=painAt(ei,0,day);if(globalPain>painMax)painMax=globalPain;if(!doneSets&&!painMax)return '';const first=parts.slice(0,1).join(' · ');return `<div class="kggDayExercise"><b>${esc(exerciseName(ex))}</b><br>${doneSets}/${sets} ${T('Sätze','sets')}${first?' · '+esc(first):''}${painMax?' · '+T('Schmerz','pain')+' '+painMax+'/10':''}</div>`}
  function dayHasData(day){if(dayDone(day))return true;const plan=safe(()=>p);if(!plan)return false;return (plan.ex||[]).some((ex,ei)=>!!exSummary(day,ei,ex))}
  function dayCards(day){const arr=(safe(()=>p.ex)||[]).map((ex,ei)=>exSummary(day,ei,ex)).filter(Boolean);return arr.length?arr.join(''):`<div class="kggDayExercise">${T('Noch keine Werte eingetragen.','No values entered yet.')}</div>`}
  function isToday(){return Number(d)===today()}
  function planDesc(pl){return pl&&(pl.desc||pl.description||pl.info||pl.note||pl.patientInfo||pl.patientNote||pl.subtitle)||''}
  function updateHeader(){const title=activePlanName();const desc=activePlanDesc();const h=document.querySelector('h1');if(h&&title)h.textContent=title;let sub=$('kggPlanDescription');if(desc){if(!sub){sub=document.createElement('div');sub.id='kggPlanDescription';sub.style.cssText='margin:4px 0 10px;color:#64748b;font-size:14px;font-weight:800;line-height:1.35';if(h&&h.parentNode)h.parentNode.insertBefore(sub,h.nextSibling)}sub.textContent=desc}else if(sub)sub.remove()}
  function ensureHub(){const days=$('days'); if(!days||!days.parentNode||!safe(()=>p))return;ensureBackdrop();ensurePlanDialog();updateHeader();let hub=$('kggDayHub');if(!hub){hub=document.createElement('div');hub.id='kggDayHub';days.parentNode.insertBefore(hub,days)}const cur=Number(d)||1,total=Math.max(cur,today()),arr=multiPlans();const back=!isToday();const mainLabel=back?T('Zum heutigen Training zurückkehren','Return to today’s training'):T('Frühere Trainings anzeigen','Show previous trainings');const wasOpen=$('kggHistoryList')&&!$('kggHistoryList').hidden;hub.innerHTML=`
      <button id="kggHistoryToggle" type="button">${wasOpen?T('Frühere Trainings ausblenden','Hide previous trainings'):mainLabel}</button>
      ${arr.length>1?`<button id="kggOtherPlanBtn" type="button">↔ ${T('Anderer Übungsplan','Other exercise plan')}</button>`:''}
      <div id="kggHistoryList" hidden></div>
      <div class="kggCurrentDay" id="kggCurrentDayBox">
        <div class="kggCurrentDayBig">${T('Tag','Day')} ${cur}</div>
        <div class="kggCurrentDayMeta">${arr.length>1?esc(activePlanName()):''}</div>
        <div class="kggCurrentDayBadge">${dayDone(cur)?T('fertig','finished'):T('offen','open')}</div>
      </div>`;$('kggHistoryToggle').onclick=()=> back?openDay(today()):toggleHistory(total,cur);const btn=$('kggOtherPlanBtn');if(btn)btn.onclick=()=>openPlanDialog();if(wasOpen&&!back){renderHistory(total,cur);openHistoryVisual()}}
  function openHistoryVisual(){const list=$('kggHistoryList'),bd=$('kggHistoryBackdrop');if(list){list.hidden=false;list.onclick=e=>e.stopPropagation()}if(bd)bd.hidden=false;const btn=$('kggHistoryToggle');if(btn)btn.textContent=T('Frühere Trainings ausblenden','Hide previous trainings')}
  function closeHistory(){const list=$('kggHistoryList'),bd=$('kggHistoryBackdrop');if(list)list.hidden=true;if(bd)bd.hidden=true;historyLimit=30;const btn=$('kggHistoryToggle');if(btn)btn.textContent=T('Frühere Trainings anzeigen','Show previous trainings')}
  function toggleHistory(total,cur){const list=$('kggHistoryList');if(!list)return;if(!list.hidden){closeHistory();return}renderHistory(total,cur);openHistoryVisual()}
  function renderHistory(total,cur){const list=$('kggHistoryList');if(!list)return;const upper=Math.max(1,Number(cur)||1),start=Math.max(1,upper-historyLimit),days=[];for(let day=start;day<upper;day++)days.push(day);if(!days.length){list.innerHTML=`<div class="kggEmptyHist">${T('Noch keine früheren Trainings vorhanden.','No previous trainings yet.')}</div>`;return}const more=start>1?`<button type="button" id="kggHistoryMore" class="kggDayCard"><div class="kggDayHead"><b>${T('Ältere Trainings anzeigen','Show older trainings')}</b><span class="kggDayPill">+30</span></div></button>`:'';list.innerHTML=more+days.map(day=>`<button type="button" class="kggDayCard ${dayDone(day)?'done':''}" data-day="${day}"><div class="kggDayHead"><b>${T('Tag','Day')} ${day}</b><span class="kggDayPill">${T('öffnen','open')}</span></div><div class="kggDayExerciseList">${dayCards(day)}</div></button>`).join('');list.querySelectorAll('.kggDayCard[data-day]').forEach(btn=>btn.onclick=()=>openDay(Number(btn.dataset.day)||1));const moreBtn=$('kggHistoryMore');if(moreBtn)moreBtn.onclick=()=>{historyLimit+=30;renderHistory(total,cur)}}
  function openDay(day){safe(()=>{if(typeof mismatchSetDay==='function')mismatchSetDay(day);else d=day;save()});closeHistory();safe(()=>render());setTimeout(()=>{ensureHub();const scroller=document.querySelector('main');if(scroller&&scroller.scrollTo)scroller.scrollTo({top:0,behavior:'smooth'});else window.scrollTo({top:0,behavior:'smooth'})},40)}
  function openPlanDialog(){const arr=multiPlans();if(arr.length<2)return;const dlg=$('kggPlanDialog'),bd=$('kggPlanDialogBackdrop');if(!dlg||!bd)return;const active=currentPlanIndex();dlg.innerHTML=`<div class="kggPlanDialogHead"><b>${T('Übungsplan auswählen','Choose exercise plan')}</b><button type="button" class="kggPlanClose" aria-label="${T('Schließen','Close')}" title="${T('Schließen','Close')}">×</button></div>`+arr.map((pl,i)=>`<button type="button" class="kggPlanOption ${i===active?'active':''}" data-i="${i}">${i===active?`<span class="pill">${T('aktuell','current')}</span>`:''}<b>${esc(pl.t||pl.title||pl.name||T('Plan ','Plan ')+(i+1))}</b>${planDesc(pl)?`<small>${esc(planDesc(pl))}</small>`:''}</button>`).join('');dlg.querySelector('.kggPlanClose').onclick=closePlanDialog;dlg.querySelectorAll('.kggPlanOption').forEach(b=>b.onclick=()=>{const idx=Number(b.dataset.i)||0;closePlanDialog();if(idx!==active)switchPlan(idx)});bd.hidden=false;dlg.hidden=false}
  function closePlanDialog(){const dlg=$('kggPlanDialog'),bd=$('kggPlanDialogBackdrop');if(dlg)dlg.hidden=true;if(bd)bd.hidden=true}
  function handlePlanSwitch(arr){if(arr.length<2||switching)return;openPlanDialog()}
  function switchPlan(idx){const plan=$('plan');switching=true;if(plan)plan.classList.add('kggSwitchOut');setTimeout(()=>{const fn=window.KGGPatientMultiPlan&&window.KGGPatientMultiPlan.switchTo;if(typeof fn==='function')fn(idx);else{const s=readMulti();if(s&&s.plans&&s.plans[idx]){window.KGGMismatchPlanTransition?.advance();s.active=idx;localStorage.setItem(MULTI_KEY,JSON.stringify(s));safe(()=>render())}}setTimeout(()=>{if(plan){plan.classList.remove('kggSwitchOut');plan.classList.add('kggSwitchIn');setTimeout(()=>plan.classList.remove('kggSwitchIn'),260)}switching=false;ensureHub()},60)},145)}
  function esc(s){return String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]))}
  function patchRender(){if(window.__kggDayHistoryRenderPatch||typeof render!=='function')return;window.__kggDayHistoryRenderPatch=1;const old=render;render=function(){const r=old.apply(this,arguments);setTimeout(apply,0);return r}}
  function apply(){ensureStyle();ensureHub()}
  function refreshLanguage(){
    const list=$('kggHistoryList'),cur=Number(safe(()=>d))||1,toggle=$('kggHistoryToggle'),other=$('kggOtherPlanBtn'),box=$('kggCurrentDayBox'),dlg=$('kggPlanDialog');
    if(toggle)toggle.textContent=list&&!list.hidden?T('Frühere Trainings ausblenden','Hide previous trainings'):isToday()?T('Frühere Trainings anzeigen','Show previous trainings'):T('Zum heutigen Training zurückkehren','Return to today’s training');
    if(other)other.textContent='↔ '+T('Anderer Übungsplan','Other exercise plan');
    if(box){const day=box.querySelector('.kggCurrentDayBig'),badge=box.querySelector('.kggCurrentDayBadge');if(day)day.textContent=T('Tag','Day')+' '+cur;if(badge)badge.textContent=dayDone(cur)?T('fertig','finished'):T('offen','open')}
    if(list&&!list.hidden){const scroll=list.scrollTop;renderHistory(Math.max(cur,today()),cur);list.scrollTop=scroll}
    if(dlg){const title=dlg.querySelector('.kggPlanDialogHead b'),close=dlg.querySelector('.kggPlanClose');if(title)title.textContent=T('Übungsplan auswählen','Choose exercise plan');if(close){close.setAttribute('aria-label',T('Schließen','Close'));close.setAttribute('title',T('Schließen','Close'))}dlg.querySelectorAll('.pill').forEach(pill=>pill.textContent=T('aktuell','current'))}
  }
  if(typeof window.addEventListener==='function')window.addEventListener('kgg-patient-languagechange',refreshLanguage);
  function init(){window.__kggPatientDayHistory=VERSION;patchRender();apply();setTimeout(apply,300);setTimeout(apply,1000)}
  document.readyState==='loading'?document.addEventListener('DOMContentLoaded',init):init();
})();
```
