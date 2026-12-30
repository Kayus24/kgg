# KGG Patient Source Chunk 024

- Source file: `patient-numpad-visibility-fix.js`
- Characters: 1-19464
- Full source SHA-256: `92c79d501c9e75bda072b95099187444f84282fccfe794eb7a7e51e45d52b72c`

```
(()=>{
  const VERSION='numpad-visibility-v21-restore-scroll-on-close';
  if(window.__kggNumpadVisibility===VERSION)return;
  window.__kggNumpadVisibility=VERSION;
  const $=id=>document.getElementById(id);
  let activeInput=null,activeMeta=null,editingInput=null,editingMeta=null,editingDirty=false,zoomEl=null,padValObserver=null,padSession=0,ensureGeneration=0,scrollAnim=0,scrollTarget=null,prePadScroll=null;
  const editingSubscribers=new Set();
  let editingSnapshot={padOpen:false,input:null,meta:null,padValue:'',dirty:false};
  function pad(){return $('pad')}
  function box(){const p=pad();return p?p.querySelector('.padBox'):null}
  function open(){const p=pad();return !!(p&&!p.classList.contains('hide'))}
  function padValue(){const api=window.__kggPadDraftApi;if(api&&typeof api.getValue==='function')return String(api.getValue()||'').trim();const v=$('padVal');return v?String(v.textContent||'').trim():editingInput?String(editingInput.value||'').trim():''}
  function readEditingSnapshot(){const padOpen=open();return{padOpen,input:padOpen?editingInput:null,meta:padOpen?editingMeta:null,padValue:padOpen?padValue():'',dirty:padOpen?!!editingDirty:false}}
  function syncEditingSnapshot(){const next=readEditingSnapshot(),prev=editingSnapshot;if(prev.padOpen===next.padOpen&&prev.input===next.input&&prev.meta===next.meta&&prev.padValue===next.padValue&&prev.dirty===next.dirty)return prev;editingSnapshot=next;editingSubscribers.forEach(listener=>{try{listener()}catch(e){}});return next}
  function getEditingSnapshot(){return editingSnapshot}
  function subscribeEditing(listener){if(typeof listener!=='function')return()=>{};editingSubscribers.add(listener);return()=>editingSubscribers.delete(listener)}
  function h(){const b=box();return open()&&b?Math.max(280,Math.ceil(b.getBoundingClientRect().height||0)):0}
  function css(){if($('kggNumpadVisibilityStyle'))return;const s=document.createElement('style');s.id='kggNumpadVisibilityStyle';s.textContent='body.kggPadOpen main{scroll-padding-bottom:55vh!important}body.kggPadOpen,body.kggPadOpen main,body.kggPadOpen #list{overflow-anchor:none!important}#pad.kggPadPass{pointer-events:none!important;background:transparent!important}#pad.kggPadPass .padBox{pointer-events:auto!important}#pad .padBox{display:flex!important;flex-direction:column!important}#pad .padLast{order:1;margin-top:0!important;margin-bottom:8px!important}#pad .padGrid{order:2}#pad .padActions{order:3}#pad.kggPadLargeUi .padTitle,#pad.kggPadLargeUi .padVal{display:none!important}#pad.kggPadLargeUi .padLast{min-height:52px!important;font-size:18px!important}.kggPadZoomInput{position:fixed;z-index:10000;box-sizing:border-box;border:2px solid #2563eb;border-radius:16px;background:#fff;box-shadow:0 14px 34px rgba(37,99,235,.20);padding:10px 14px;pointer-events:none;overflow:hidden;transform-origin:center center;will-change:left,top,width,height,opacity,transform,border-radius;transition:left .24s cubic-bezier(.2,.8,.2,1),top .24s cubic-bezier(.2,.8,.2,1),width .24s cubic-bezier(.2,.8,.2,1),height .24s cubic-bezier(.2,.8,.2,1),border-radius .24s ease,opacity .16s ease,transform .24s cubic-bezier(.2,.8,.2,1),box-shadow .24s ease,padding .24s ease}.kggPadZoomInput .zLabel{font-size:18px;font-weight:950;color:#2563eb;line-height:1.1;transition:opacity .16s ease,transform .22s ease}.kggPadZoomInput .zVal{margin-top:6px;font-size:48px;font-weight:950;color:#2563eb;line-height:1;font-variant-numeric:tabular-nums;transition:font-size .22s ease,color .22s ease,margin .22s ease}.kggPadZoomInput .zVal:after{content:"";display:inline-block;width:2px;height:.92em;margin-left:3px;background:#2563eb;vertical-align:-.08em;animation:kggPadCaret 1s steps(1) infinite}.kggPadZoomInput.kggPadMorphStart{display:flex;align-items:center;justify-content:center;padding:0 8px;box-shadow:0 0 0 3px rgba(37,99,235,.16)}.kggPadZoomInput.kggPadMorphStart .zLabel{opacity:0;transform:translateY(6px);position:absolute}.kggPadZoomInput.kggPadMorphStart .zVal{margin:0;font-size:18px;color:#111827}.kggPadZoomInput.kggPadMorphStart .zVal:after{display:none}@media(prefers-reduced-motion:reduce){.kggPadZoomInput{transition:opacity .12s ease!important}}@keyframes kggPadCaret{50%{opacity:0}}input.num.kggPadSource{box-shadow:0 0 0 3px rgba(37,99,235,.22)!important;border-color:#60a5fa!important;background:#eff6ff!important}';document.head.appendChild(s)}
  function compactMode(){return document.body&&document.body.classList.contains('kggSetViewCompact')}
  function largeUi(){const b=box();if(!b)return false;const vv=window.visualViewport;const vh=vv?vv.height:window.innerHeight;const fs=parseFloat(getComputedStyle(document.documentElement).fontSize)||16;const bh=b.getBoundingClientRect().height||0;return fs>=18||vh<690||bh>vh*.68}
  function arrange(){const p=pad();if(!p)return false;css();const big=open()&&largeUi();p.classList.toggle('kggPadLargeUi',big);return big}
  function label(meta,input){try{const ex=(typeof p!=='undefined'&&p&&p.ex&&meta)?p.ex[meta.ei]:null;const unit=meta&&meta.key==='b'?(ex&&ex.m||'Wdh'):(ex&&ex.u||input&&input.placeholder||'kg');const side=meta&&meta.side==='L'?'links':meta&&meta.side==='R'?'rechts':'';return (unit+' '+side).trim()}catch(e){return input&&input.placeholder||'Wert'}}
  function removeZoom(){if(zoomEl){zoomEl.remove();zoomEl=null}document.querySelectorAll('input.num.kggPadSource').forEach(n=>n.classList.remove('kggPadSource'));if(padValObserver){try{padValObserver.disconnect()}catch(e){}padValObserver=null}}
  function syncZoom(){if(!zoomEl)return;const v=padValue()||'0';const n=zoomEl.querySelector('.zVal');if(n)n.textContent=v}
  function placeZoom(input,animate){if(compactMode()){removeZoom();return}if(!input||!open()||!arrange()){removeZoom();return}const b=box();if(!b)return;const ir=input.getBoundingClientRect();const br=b.getBoundingClientRect();const cs=getComputedStyle(input);const vw=window.innerWidth||document.documentElement.clientWidth;const targetW=Math.min(vw-24,Math.max(ir.width*1.35,220));const targetH=96;const left=Math.max(12,Math.min(vw-targetW-12,ir.left+(ir.width-targetW)/2));const top=Math.max(10,br.top-targetH-8);if(!zoomEl){zoomEl=document.createElement('div');zoomEl.className='kggPadZoomInput';zoomEl.innerHTML='<div class="zLabel"></div><div class="zVal"></div>';document.body.appendChild(zoomEl);animate=true}zoomEl.querySelector('.zLabel').textContent=label(activeMeta,input);syncZoom();document.querySelectorAll('input.num.kggPadSource').forEach(n=>n.classList.remove('kggPadSource'));input.classList.add('kggPadSource');if(animate){zoomEl.classList.add('kggPadMorphStart');zoomEl.style.left=ir.left+'px';zoomEl.style.top=ir.top+'px';zoomEl.style.width=ir.width+'px';zoomEl.style.height=ir.height+'px';zoomEl.style.borderRadius=(cs.borderRadius&&cs.borderRadius!=='0px')?cs.borderRadius:'10px';zoomEl.style.opacity='0.92';zoomEl.style.transform='scale(1)';zoomEl.getBoundingClientRect();requestAnimationFrame(()=>{zoomEl.classList.remove('kggPadMorphStart');zoomEl.style.left=left+'px';zoomEl.style.top=top+'px';zoomEl.style.width=targetW+'px';zoomEl.style.height=targetH+'px';zoomEl.style.borderRadius='16px';zoomEl.style.opacity='1';zoomEl.style.transform='scale(1)'})}else{zoomEl.classList.remove('kggPadMorphStart');zoomEl.style.left=left+'px';zoomEl.style.top=top+'px';zoomEl.style.width=targetW+'px';zoomEl.style.height=targetH+'px';zoomEl.style.borderRadius='16px';zoomEl.style.opacity='1';zoomEl.style.transform='scale(1)'}const pv=$('padVal');if(pv&&!padValObserver&&'MutationObserver'in window){padValObserver=new MutationObserver(syncZoom);padValObserver.observe(pv,{childList:true,characterData:true,subtree:true})}}
  function space(){css();const big=arrange();const ph=h();const main=document.querySelector('main');if(main)main.style.paddingBottom=ph?Math.ceil(ph+(big?198:120))+'px':'';document.body.classList.toggle('kggPadOpen',!!ph);const p=pad();if(p)p.classList.toggle('kggPadPass',!!ph);if(big)placeZoom(activeInput,false);else removeZoom()}
  function scrollAnchor(input){return input&&input.closest?(input.closest('.lr,.bi')||input):input}
  function sameScrollAnchor(a,b){return !!(a&&b&&scrollAnchor(a)===scrollAnchor(b))}function editAnchor(input){return input&&input.closest?(input.closest('.set')||scrollAnchor(input)||input):input}function cancelMainScroll(){scrollAnim+=1;scrollTarget=null}function finishMainScroll(){if(!scrollTarget)return;const s=scrollTarget;cancelMainScroll();if(s.main&&s.main.isConnected)s.main.scrollTop=s.next}function setMainScroll(main,next,animate){cancelMainScroll();if(!animate){main.scrollTop=next;return}const token=scrollAnim,start=main.scrollTop,dist=next-start;if(Math.abs(dist)<1)return;scrollTarget={main,next};const duration=170,t0=performance.now(),ease=t=>1-Math.pow(1-t,3);const step=now=>{if(token!==scrollAnim)return;const t=Math.min(1,(now-t0)/duration);main.scrollTop=start+dist*ease(t);if(t<1)requestAnimationFrame(step);else{scrollTarget=null;main.scrollTop=next}};requestAnimationFrame(step)}function ensureActiveVisible(animate=false){if(!activeInput||!open())return false;space();const main=document.querySelector('main'),a=editAnchor(activeInput),b=box();if(!main||!a||!b)return false;const mr=main.getBoundingClientRect(),ar=a.getBoundingClientRect(),br=b.getBoundingClientRect(),gap=14,topLimit=mr.top+gap,bottomLimit=Math.min(mr.bottom,br.top)-gap,available=Math.max(1,bottomLimit-topLimit);let delta=0;if(ar.height<=available){if(ar.bottom>bottomLimit)delta=Math.min(ar.bottom-bottomLimit,Math.max(0,ar.top-topLimit));else if(ar.top<topLimit)delta=ar.top-topLimit}else if(ar.bottom>bottomLimit)delta=ar.bottom-bottomLimit;if(Math.abs(delta)<1)return false;const max=Math.max(0,main.scrollHeight-main.clientHeight),next=Math.max(0,Math.min(max,main.scrollTop+delta));if(Math.abs(next-main.scrollTop)<1)return false;setMainScroll(main,next,animate);return true}
  function move(){if(!activeInput||!open())return;space();if(largeUi())placeZoom(activeInput,false)}
  function cancelEnsure(){ensureGeneration+=1}
  function stopSmoothScroll(){}
  function guardActive(){return false}
  function guardScroll(){}
  function cancelScrollGuard(){}
  function ensure(){ensureGeneration+=1;if(open()){move();if(!compactMode())ensureActiveVisible(false)}}
  let returnScroll=null;
  function cancelReturnScroll(keepPadding=false){
    const state=returnScroll;if(!state)return;
    returnScroll=null;
    if(state.frame!==null)cancelAnimationFrame(state.frame);
    if(!keepPadding)state.main.style.paddingBottom=state.origin.inlinePad;
    state.main.style.overflowAnchor=state.anchor;
    state.main.style.scrollBehavior=state.behavior;
  }
  function restoreScroll(origin,start,padding){
    const main=origin.main;
    const base=origin.basePad;
    const paddedMax=main.scrollHeight-main.clientHeight;
    const target=Math.max(0,Math.min(origin.top,paddedMax-Math.max(0,padding-base)));
    if(Math.abs(start-target)<1||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){
      main.style.paddingBottom=origin.inlinePad;main.scrollTop=target;return;
    }
    const state={main,origin,frame:null,anchor:main.style.overflowAnchor||'',behavior:main.style.scrollBehavior||''};
    returnScroll=state;main.style.overflowAnchor='none';main.style.scrollBehavior='auto';
    main.scrollTop=start;
    // A short page can need some extra padding until scrollTop reaches zero.
    const endPadding=Math.max(base,padding-paddedMax+target);
    let previous=null,elapsed=0,lastTop=main.scrollTop;
    function step(now){
      if(returnScroll!==state)return;
      if(main.isConnected===false||main.scrollTop!==lastTop){cancelReturnScroll();return}
      if(previous!==null)elapsed+=Math.min(24,Math.max(0,now-previous));
      previous=now;
      const t=Math.min(1,elapsed/260),ease=t*t*(3-2*t);
      main.style.paddingBottom=padding+(endPadding-padding)*ease+'px';
      main.scrollTop=start+(target-start)*ease;
      lastTop=main.scrollTop;
      if(t<1)state.frame=requestAnimationFrame(step);
      else cancelReturnScroll();
    }
    state.frame=requestAnimationFrame(step);
  }
  function clearSoon(closedSession){
    if(closedSession!==padSession||open()||returnScroll)return;
    const main=document.querySelector('main'),origin=prePadScroll;
    prePadScroll=null;
    const start=main?.scrollTop||0,padding=main?parseFloat(getComputedStyle(main).paddingBottom)||parseFloat(main.style.paddingBottom)||0:0;
    document.body.classList.remove('kggPadOpen');
    const p=pad();
    if(p){p.classList.remove('kggPadPass');p.classList.remove('kggPadLargeUi')}
    removeZoom();
    activeInput=null;activeMeta=null;editingInput=null;editingMeta=null;editingDirty=false;
    syncEditingSnapshot();
    if(main&&origin&&origin.main===main)restoreScroll(origin,start,padding);
    else if(main)main.style.paddingBottom='';
  }
  function commitEditingInPlace(notify=true){if(!open()||!editingInput||!editingMeta||typeof window.put!=='function')return false;if(!editingDirty)return true;const value=padValue()||'0';try{editingInput.value=value;if(typeof window.mismatchConfirmedPut==='function')window.mismatchConfirmedPut(editingInput,editingMeta,value);else window.put(editingMeta.ei,editingMeta.s,editingMeta.side,editingMeta.key,value);editingDirty=false;if(notify)syncEditingSnapshot();return true}catch(e){return false}}
  function closeByOutsideTap(){if(!open()||typeof window.closePad!=='function')return;try{window.closePad(true)}catch(e){try{window.closePad(false)}catch(_){}}}
  function closeAfterLast(){if(!open()||typeof window.closePad!=='function')return;setTimeout(()=>{try{window.closePad(true)}catch(e){}},0)}
  function inputTarget(t){if(!t||!t.closest)return null;const input=t.closest('input.num');if(input)return input;const proxy=t.closest('.kggCompactTapProxy');return proxy&&proxy.__kggInput?proxy.__kggInput:null}function isInputTarget(t){return !!inputTarget(t)}
  function isPadTarget(t){return !!(t&&t.closest&&t.closest('#pad .padBox'))}
  function inputMeta(input){if(!input)return null;if(input.__kggLastMeta)return input.__kggLastMeta;if(input.__kggSetMeta)return input.__kggSetMeta;const a=input.getAttribute&&input.getAttribute('onclick')||'',g=re=>{const m=a.match(re);return m?m[1]:''},m={ei:Number(g(/ei\s*:\s*(\d+)/)),s:Number(g(/s\s*:\s*(\d+)/)),side:g(/side\s*:\s*['\"]([^'\"]+)['\"]/),key:g(/key\s*:\s*['\"]([^'\"]+)['\"]/),label:g(/label\s*:\s*['\"]([^'\"]+)['\"]/)};return Number.isFinite(m.ei)&&Number.isFinite(m.s)&&m.side&&m.key?m:null}
  function openInputDirect(input){const m=inputMeta(input);if(input&&m&&typeof window.openPad==='function'){window.openPad(input,m);return true}return false}
  function focusWithoutScroll(input){if(input)activeInput=input}
  function patch(){if(window.__kggNumpadVisibilityPatchedV15)return;window.__kggNumpadVisibilityPatchedV15=1;if(typeof window.openPad==='function'){const oldOpen=window.openPad;window.openPad=function(input,meta){const previousInput=editingInput;const switching=!!(open()&&editingInput&&input&&input!==editingInput);if(!open()){const main=document.querySelector('main'),returning=returnScroll;cancelReturnScroll(returning?.main===main);prePadScroll=main?(returning&&returning.main===main?{...returning.origin,top:main.scrollTop}:{main,top:main.scrollTop,basePad:parseFloat(getComputedStyle(main).paddingBottom)||0,inlinePad:main.style.paddingBottom||''}):null}if(switching&&compactMode()){const sameRow=sameScrollAnchor(previousInput,input);cancelEnsure();cancelMainScroll();if(!commitEditingInPlace(false)&&typeof window.closePad==='function'){try{window.closePad(true)}catch(e){}}editingInput=input||document.activeElement;editingMeta=meta||editingMeta;activeInput=editingInput;activeMeta=editingMeta;padSession+=1;const r=oldOpen.apply(this,arguments);editingDirty=false;syncEditingSnapshot();if(!sameRow)ensureActiveVisible(true);return r}css();document.body.classList.add('kggPadOpen');const sameRow=switching&&sameScrollAnchor(previousInput,input);if(switching){cancelEnsure();stopSmoothScroll();guardScroll()}if(switching&&!commitEditingInPlace(false)&&typeof window.closePad==='function'){try{window.closePad(true)}catch(e){}}editingInput=input||document.activeElement;editingMeta=meta||editingMeta;activeInput=editingInput;activeMeta=editingMeta;padSession+=1;const r=oldOpen.apply(this,arguments);editingDirty=false;syncEditingSnapshot();if(!switching){space();if(largeUi())placeZoom(activeInput,true);ensure()}else if(!compactMode()&&largeUi())placeZoom(activeInput,false);return r}}if(typeof window.closePad==='function'){const oldClose=window.closePad;window.closePad=function(){cancelScrollGuard();cancelMainScroll();const closedSession=padSession;const r=oldClose.apply(this,arguments);syncEditingSnapshot();clearSoon(closedSession);return r}}if(typeof window.padPress==='function'){const oldPress=window.padPress;window.padPress=function(){finishMainScroll();const r=oldPress.apply(this,arguments);editingDirty=true;syncEditingSnapshot();return r}}if(typeof window.padBack==='function'){const oldBack=window.padBack;window.padBack=function(){finishMainScroll();const r=oldBack.apply(this,arguments);editingDirty=true;syncEditingSnapshot();return r}}if(typeof window.padUseLast==='function'){const oldLast=window.padUseLast;window.padUseLast=function(){finishMainScroll();const r=oldLast.apply(this,arguments);editingDirty=true;syncEditingSnapshot();closeAfterLast();return r}}}
  document.addEventListener('focusin',e=>{if(!isInputTarget(e.target))return;if(!open())activeInput=e.target;else if(e.target===editingInput)ensure()},true);
  document.addEventListener('click',e=>{const input=inputTarget(e.target);if(!input)return;if(typeof e.preventDefault==='function')e.preventDefault();if(typeof e.stopImmediatePropagation==='function')e.stopImmediatePropagation();if(!open()||input!==editingInput)openInputDirect(input)},true);
  document.addEventListener('pointerdown',e=>{
    const t=e.target,input=inputTarget(t);
    if(input){
      const proxy=!!(t&&t.closest&&t.closest('.kggCompactTapProxy'));
      if(open()){if(!proxy&&typeof e.preventDefault==='function')e.preventDefault();cancelEnsure();cancelMainScroll();return}
      if(proxy)return;
      if(typeof e.preventDefault==='function')e.preventDefault();
      focusWithoutScroll(input);openInputDirect(input);
      return;
    }
    if(!open())return;
    if(isPadTarget(t))return;
    closeByOutsideTap();
  },true);
  if(window.visualViewport){visualViewport.addEventListener('resize',arrange);visualViewport.addEventListener('scroll',arrange)}
  addEventListener('orientationchange',()=>setTimeout(()=>{arrange();ensure()},250));
  window.__kggNumpadVisibilityApi={ensureActiveVisible:(animate=true)=>{if(!open())return false;return ensureActiveVisible(!!animate)},space,cancelMainScroll};window.__kggNumpadEditingApi={open,commitEditingInPlace,getEditingInput:()=>editingInput,getEditingMeta:()=>editingMeta,getPadValue:padValue,isDirty:()=>editingDirty,markDirty:()=>{finishMainScroll();editingDirty=true;syncEditingSnapshot()},getSnapshot:getEditingSnapshot,subscribe:subscribeEditing};if(window.__KGG_TEST__)window.__kggNumpadCommitTest={open,commitEditingInPlace,getEditingInput:()=>editingInput,getSession:()=>padSession,isDirty:()=>editingDirty,getSnapshot:getEditingSnapshot};
  document.readyState==='loading'?document.addEventListener('DOMContentLoaded',patch):patch();
  setTimeout(patch,500);setTimeout(patch,1500);
})();
```
