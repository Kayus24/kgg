'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {startLab}=require('./server.cjs')
const crypto=require('node:crypto')
const path=require('node:path')
const fs=require('node:fs')
const playwright=require('playwright')
const fixture=require('./KggSpeicherprobe.gs')()
const out=path.join(__dirname,'../../tmp/offen/praxis-browser')
const copy='kgg-lab-offline-v3'
const entry={id:'lab2',name:fixture.name,levels:fixture.stufen,
  images:fixture.bilder.map(png=>'data:image/png;base64,'+png)}

async function scene(t,engine,temporary=engine==='webkit') {
  const lab=await startLab()
  const browser=temporary?null:await playwright[engine].launch({headless:true})
  const contexts=[]
  const errors=[],outside=[]
  t.after(async()=>{
    if(errors.length)t.diagnostic('Browserfehler '+JSON.stringify(errors))
    await Promise.all(contexts.map(ctx=>ctx.close()))
    if(browser)await browser.close()
    await lab.close()
    assert.deepEqual(outside,[])
    assert.deepEqual(errors,[])
  })
  const create=async()=>{
    const options={hasTouch:true,viewport:{width:805,height:980},serviceWorkers:'allow'}
    // WebKit's in-memory profile rejects even isolated 100-byte IndexedDB blobs.
    // Playwright creates a fresh temporary profile per device and removes it on close.
    const ctx=browser?await browser.newContext(options):
      await playwright.webkit.launchPersistentContext('',{...options,headless:true})
    contexts.push(ctx)
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(['blob:','data:','about:'].includes(url.protocol)||url.origin===lab.url)return route.continue()
      outside.push(url.hostname);return route.abort()
    })
    ctx.on('page',p=>{
      p.setDefaultTimeout(14000)
      p.on('pageerror',e=>errors.push(e.message))
      p.on('console',msg=>{if(msg.type()==='error'&&!/Failed to load resource|Network Error|offline|Load failed|status of 401|ERR_INTERNET_DISCONNECTED/i.test(msg.text()))errors.push(msg.text().slice(0,120))})
    })
    const page=await ctx.newPage()
    await page.goto(lab.url+'/join')
    await page.waitForFunction(()=>navigator.serviceWorker.controller!==null)
    return page
  }
  return {lab,create}
}

async function sign(p,profile,signup=true) {
  await p.locator(signup?'#signup':'#signin').tap()
  await p.fill('#name',profile.name)
  await p.fill('#pw',profile.password)
  if(signup)await p.locator('input[value="'+profile.color+'"]').check()
  await p.locator('#submit').tap()
  await p.locator('#home').waitFor()
  assert.equal(await p.textContent('#hello'),'Hallo, '+profile.name)
  assert.equal(await p.inputValue('#pw'),'')
  const data=await p.evaluate(k=>localStorage.getItem(k),copy)
  assert(data&&!data.includes(profile.password))
  assert.equal(JSON.parse(data).state.color,profile.color)
}

async function frame(p,exercises,pictures) {
  await p.locator('#open').tap()
  await p.waitForFunction(()=>document.querySelector('#therapy').dataset.imported||document.querySelector('#msg').textContent)
  const app=p.locator('#therapy')
  assert.equal(await p.textContent('#msg'),'')
  assert.equal(await app.getAttribute('data-imported'),String(exercises))
  assert.equal(await app.getAttribute('data-pictures'),String(pictures))
  assert(await app.isVisible())
  const scope=await app.getAttribute('data-scope')
  const seen=await p.evaluate(async scope=>{
    const db=await new Promise((ok,fail)=>{
      const req=indexedDB.open('kgg-lab-v3:'+scope+':kgg_media_v1')
      req.onsuccess=()=>ok(req.result)
      req.onerror=()=>fail(req.error)
      req.onupgradeneeded=()=>{req.transaction.abort();fail(Error('missing media DB'))}
    })
    try{
      const keys=await new Promise((ok,fail)=>{
        const req=db.transaction('encryptedBlobs').objectStore('encryptedBlobs').getAllKeys()
        req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error)
      })
      const stock=JSON.parse(localStorage.getItem('kgg-lab-v3:'+scope+':kgg_html_app_v2_custom_exercise_bank'))
      return {keys:keys.sort(),stock:stock.map(x=>x.name)}
    }finally{db.close()}
  },scope)
  assert.equal(seen.keys.length,pictures)
  assert.equal(seen.stock.length,exercises)
  return {scope,...seen}
}
const account=(id,color)=>({name:'Labor '+id,password:crypto.randomUUID(),color})
async function refresh(p){await p.evaluate(()=>window.dispatchEvent(new Event('online')))}
async function clean(p) {
  await p.locator('#welcome').waitFor()
  assert.equal(await p.textContent('#hello'),'')
  assert.equal(await p.textContent('#status'),'')
  assert.equal(await p.locator('article').count(),0)
  assert.equal(await p.locator('#therapy').getAttribute('src'),null)
  assert.equal(await p.locator('#therapy').getAttribute('data-scope'),null)
}

const engines=process.env.KGG_COMPARE_ENGINE?[process.env.KGG_COMPARE_ENGINE]:['chromium','webkit']
for(const engine of engines){
  assert(['chromium','webkit'].includes(engine))
  test(engine+' · Kontowechsel mit zwei Tabs, getrennte Übungen und Bilder, Rückkehr',async t=>{
    const {lab,create}=await scene(t,engine)
    const p=await create(),A=account('A','Blau'),B=account('B','Rot')
    await sign(p,A)
    await p.locator('article button').first().tap()
    await p.waitForFunction(()=>document.querySelector('#status').textContent.includes('1 gemerkt'))
    const first=await frame(p,2,2)
    const tab=await p.context().newPage()
    await tab.goto(lab.url+'/join')
    await tab.locator('#home').waitFor()
    await tab.locator('#logout').tap()
    await clean(tab);await clean(p)
    assert.equal(await p.evaluate(k=>localStorage.getItem(k),copy),null)
    await sign(tab,B)
    assert.match(await tab.textContent('#status'),/0 gemerkt/)
    const second=await frame(tab,2,2)
    assert.notEqual(second.scope,first.scope)
    for(const id of second.keys)assert(!first.keys.includes(id))
    await clean(p)
    await tab.locator('#back').tap()
    await tab.locator('#logout').tap()
    await clean(tab)
    await sign(tab,A,false)
    assert.match(await tab.textContent('#status'),/1 gemerkt/)
    const again=await frame(tab,2,2)
    assert.deepEqual(again,first)
    assert.equal(lab.admin.notifications().length,2)
    assert.equal(await p.evaluate(()=>localStorage.getItem('kgg_html_app_v2_custom_exercise_bank')),null)
  })

  test(engine+' · Vorschlag aus einem Profil, Freigabe und Neustart im zweiten Profil',async t=>{
    const {lab,create}=await scene(t,engine)
    const a=await create(),b=await create()
    await sign(a,account('A','Petrol'));await sign(b,account('B','Orange'))
    const initial=await frame(b,2,2)
    const proposal=await a.evaluate(async ({copy,entry})=>{
      const {binding,version}=JSON.parse(localStorage.getItem(copy)).state
      const r=await fetch('/propose',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({binding,base:version,exercise:entry})})
      if(!r.ok)throw Error('proposal failed')
      return r.json()
    },{copy,entry})
    assert.equal(proposal.status,'pending')
    await b.locator('#back').tap()
    await b.reload()
    await b.locator('#home').waitFor()
    assert.equal(await b.locator('article').count(),2)
    lab.admin.change({action:'publish',base:1,id:proposal.id})
    await refresh(b)
    await b.locator('article').nth(2).waitFor()
    assert.equal(await b.locator('article img').count(),4)
    await b.waitForFunction(()=>[...document.querySelectorAll('article img')].every(img=>img.complete&&img.naturalWidth===40))
    fs.mkdirSync(out,{recursive:true})
    await b.screenshot({path:path.join(out,engine+'-bibliothek.png'),fullPage:true})
    const after=await frame(b,3,4)
    assert.notEqual(initial.scope,after.scope)
    assert.equal(after.stock.filter(x=>x===entry.name).length,1)
    const f=b.frameLocator('#therapy')
    if(!await f.locator('#bankContent').isVisible())await f.locator('#bankToggle').tap()
    const target=f.locator('.bankRow').filter({hasText:entry.name})
    assert.equal(await target.count(),1)
    const preview=target.locator('[data-bank-thumb-id] img')
    await preview.waitFor()
    assert(await preview.evaluate(img=>img.complete&&img.naturalWidth>0))
    // Die App scrollt beim Öffnen der Liste. Über das sichtbare A–Z-Rad
    // das Ziel unter das feste Eingabefeld holen und den Treffpunkt prüfen.
    await f.locator('#bankContent [data-jump="F"]').tap()
    const edit=target.locator('[data-edit]')
    const frameDoc=await b.locator('#therapy').elementHandle().then(el=>el.contentFrame())
    await frameDoc.waitForFunction(id=>{
      const btn=document.querySelector('[data-edit="'+id+'"]')
      if(!btn)return false
      const r=btn.getBoundingClientRect(),at=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
      return r.width>0&&r.height>0&&btn.contains(at)
    },entry.id)
    await b.screenshot({path:path.join(out,engine+'-kollegen.png')})
    await edit.tap()
    await f.locator('#editMediaPreview img').waitFor()
    assert(await f.locator('#editMediaPreview img').evaluate(img=>img.complete&&img.naturalWidth>0))
    // Max möchte im Editor vorerst genau ein Vorschaubild. Beide Testdateien bleiben gespeichert.
    assert.equal(await f.locator('#editMediaPreview img').count(),1)
    assert.match(await f.locator('#editMediaStatus').innerText(),/^1 Bild\b/)
    await b.screenshot({path:path.join(out,engine+'-vorschau.png')})
    await b.reload();await b.locator('#home').waitFor()
    assert.deepEqual(await frame(b,3,4),after)
    lab.admin.change({action:'restore',revision:1,base:2})
    await refresh(b)
    await b.locator('#therapy').waitFor({state:'hidden'})
    assert.equal(await b.locator('article').count(),2)
    assert.deepEqual((await frame(b,2,2)).stock,initial.stock)
  })

  test(engine+' · Speicher voll nach Favorit, kein Rückfall auf eine veraltete Offline-Kopie',async t=>{
    const {lab,create}=await scene(t,engine)
    const p=await create(),A=account('Q','Petrol')
    await sign(p,A)
    await p.evaluate(k=>{
      const original=Storage.prototype.setItem
      window.restoreLabStorage=()=>{Storage.prototype.setItem=original}
      Storage.prototype.setItem=function(key,value){
        if(key===k)throw new DOMException('Labor','QuotaExceededError')
        return original.call(this,key,value)
      }
    },copy)
    await p.locator('article button').first().tap()
    await p.waitForFunction(()=>document.querySelector('#status').textContent.includes('1 gemerkt'))
    const snapshot=await p.evaluate(k=>({
      stale:localStorage.getItem(k)!==null,
      warning:document.querySelector('#msg').textContent
    }),copy)
    assert.deepEqual(snapshot,{stale:false,warning:'Lokale Kopie konnte nicht gesichert werden.'})
    lab.setDisconnected(true)
    await refresh(p)
    await clean(p)
    assert(lab.disconnected.includes('/me'))
    await p.evaluate(()=>window.restoreLabStorage())
    lab.setDisconnected(false)
    await refresh(p)
    await p.locator('#home').waitFor()
    assert.equal(await p.textContent('#hello'),'Hallo, '+A.name)
    assert.match(await p.textContent('#status'),/1 gemerkt/)
    assert.equal(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)).state.fav.length,copy),1)
    assert.equal(await p.textContent('#msg'),'')
  })

  test(engine+' · Vollständige Wiederöffnung offline mit Bilddatenbank und Sperre',
    {skip:engine==='webkit'&&process.platform==='win32'&&!process.env.KGG_FULL_WEBKIT?
      'Windows-Testprofil unterstützt CacheStorage und Blob-Speicherung nur getrennt. KGG_FULL_WEBKIT=1 wiederholt den gemeinsamen Versuch.':false},
    async t=>{
    const {lab,create}=await scene(t,engine)
    const p=await create(),A=account('A','Blau')
    await sign(p,A)
    const first=await frame(p,2,2)
    await p.locator('#back').tap()
    if(engine==='webkit')lab.setDisconnected(true)
    else await p.context().setOffline(true)
    await p.reload({waitUntil:'domcontentloaded'})
    await p.locator('#home').waitFor()
    assert.match(await p.textContent('#status'),/^Offline/)
    assert(await p.locator('article button').first().isDisabled())
    assert.deepEqual(await frame(p,2,2),first)
    lab.admin.revoke(A.name)
    assert.equal(await p.textContent('#hello'),'Hallo, '+A.name)
    if(engine==='webkit'){
      assert(lab.disconnected.includes('/join')&&lab.disconnected.includes('/me')&&lab.disconnected.includes('/therapie'))
      lab.setDisconnected(false)
    }else await p.context().setOffline(false)
    await refresh(p)
    await clean(p)
    assert.equal(await p.evaluate(k=>localStorage.getItem(k),copy),null)
  })

  if(engine==='webkit'&&process.platform==='win32'){
    test(engine+' · Offline-Ansicht und Wiederverbindung im Profil mit Bildspeicher',async t=>{
      const {lab,create}=await scene(t,engine)
      const p=await create(),A=account('A','Blau')
      await sign(p,A)
      const first=await frame(p,2,2)
      await p.locator('#back').tap()
      lab.setDisconnected(true)
      await refresh(p)
      await p.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('Offline'))
      assert(lab.disconnected.includes('/me'))
      assert(await p.locator('article button').first().isDisabled())
      lab.admin.revoke(A.name)
      assert.equal(await p.textContent('#hello'),'Hallo, '+A.name)
      assert.equal((await p.evaluate(k=>JSON.parse(localStorage.getItem(k)).state,copy)).profile,first.scope.split('-')[0])
      lab.setDisconnected(false)
      await refresh(p)
      await clean(p)
      assert.equal(await p.evaluate(k=>localStorage.getItem(k),copy),null)
    })
    test(engine+' · Offline neu laden im Profil mit CacheStorage und geöffnetem Cache',async t=>{
      const {lab,create}=await scene(t,engine,false)
      const p=await create(),A=account('A','Blau')
      await sign(p,A)
      const owner=await p.context().newPage()
      await owner.goto(lab.url+'/icon192.png')
      const cached=await owner.evaluate(async()=>{
        window.keep=await caches.open('kgg-lab-v3')
        return (await window.keep.keys()).map(x=>new URL(x.url).pathname)
      })
      assert(cached.includes('/join')&&cached.includes('/therapie'))
      lab.setDisconnected(true)
      await p.reload({waitUntil:'domcontentloaded'})
      await p.locator('#home').waitFor()
      assert(lab.disconnected.includes('/join')&&lab.disconnected.includes('/me'))
      assert.match(await p.textContent('#status'),/^Offline/)
      assert.equal(await p.locator('article img').count(),2)
      await p.waitForFunction(()=>[...document.querySelectorAll('article img')].every(img=>img.complete&&img.naturalWidth===40))
      assert(await p.locator('article button').first().isDisabled())
      lab.admin.revoke(A.name)
      assert.equal(await p.textContent('#hello'),'Hallo, '+A.name)
      lab.setDisconnected(false)
      await refresh(p)
      await clean(p)
    })
  }
}
