'use strict'
// 12 · Die zweite Leseposition nach der Rückkehr ins Hochformat prüfen.
// Datenaufbau über die lokale Cockpit-Schnittstelle, Kartenwechsel per Touch.
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const crypto=require('node:crypto')
const playwright=require('playwright')
const file=path.resolve(__dirname,'../kgg-update/index.html')
const folder=path.resolve(__dirname,'../tmp/offen/cockpit-rotation')
const portrait={width:422,height:752},landscape={width:880,height:246}
const html=fs.readFileSync(file)
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex')
const url='http://127.0.0.1:41723/kgg-update/index.html'
const selector=i=>'.kgg-tc-card[data-tc-card="'+i+'"] .kgg-tc-scroll'

async function verify(engine){
  const browser=await playwright[engine].launch({headless:true})
  const result={engine,version:browser.version(),sha256:digest(html),events:[],errors:[],status:'FAIL'}
  const page=await browser.newPage({viewport:portrait,isMobile:true,hasTouch:true,serviceWorkers:'block'})
  page.setDefaultTimeout(7500)
  page.on('pageerror',err=>result.errors.push(err.message))
  await page.route('**/*',route=>route.request().url()===url?
    route.fulfill({contentType:'text/html; charset=utf-8',body:html}):route.abort('blockedbyclient'))
  const shot=key=>page.screenshot({path:path.join(folder,engine+'-'+key+'.png')})
  const record=async step=>{
    const observation=await page.evaluate(()=>{
      const cards=[...document.querySelectorAll('.kgg-tc-card[data-tc-card]')].map(c=>{
        const el=c.querySelector('.kgg-tc-scroll')
        return {id:KGGTherapyCockpit.getSlot(+c.dataset.tcCard)?.planId,offset:el.scrollTop,
          visible:el.clientHeight>0}
      })
      const dock=[...document.querySelectorAll('#kggPhoneCockpitDock > *')].filter(el=>el.offsetWidth)
        .map(el=>{
          const {x,y,right,bottom}=el.getBoundingClientRect()
          return {id:el.id,x,y,right,bottom}
        })
      return {width:innerWidth,height:innerHeight,totalWidth:document.documentElement.scrollWidth,cards,dock}
    })
    result.events.push({step,...observation})
    assert.equal(observation.totalWidth,observation.width,'page overflow')
    return observation
  }
  async function select(i){
    const tab=page.locator('.kgg-tce-mobile-nav [data-tce-action="select"][data-tce-slot="'+i+'"]')
    if(await tab.getAttribute('aria-current')!=='true')await tab.tap()
    await page.locator(selector(i)).waitFor({state:'visible'})
    await page.waitForFunction(i=>document.querySelector('.kgg-tce-mobile-nav [aria-current="true"]')?.dataset.tceSlot===String(i),i)
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(done)))))
  }
  async function read(i,value,step){
    await select(i)
    const snapshot=await record(step)
    const [visible]=snapshot.cards.filter(c=>c.visible)
    assert.equal(visible.id,'synthetic'+(i+1),'wrong card')
    assert(Math.abs(visible.offset-value)<=1,'lost position: '+JSON.stringify(visible))
    assert.equal(snapshot.dock.length,3,'incomplete dock')
    const buttons=snapshot.dock.slice().sort((a,b)=>a.x-b.x)
    buttons.forEach((rect,k)=>{
      assert(rect.x>=-1&&rect.right<=snapshot.width+1&&rect.y>=0&&rect.bottom<=snapshot.height+1,'clipped dock')
      if(k)assert(rect.x>=buttons[k-1].right-1,'dock overlap')
    })
  }
  async function resize(view){
    await page.setViewportSize(view)
    await page.waitForFunction(v=>window.innerWidth===v.width&&window.innerHeight===v.height,view)
    await page.waitForTimeout(420) // v118 restores saved offsets 320 ms after the final resize event.
  }
  try{
    await page.goto(url,{waitUntil:'domcontentloaded'})
    await page.locator('#adminSecretsModal.open #closeAdminSecrets').tap()
    await page.locator('#adminSecretsModal.open').waitFor({state:'hidden'})
    await page.evaluate(()=>{
      const api=window.KGGTherapyCockpit
      for(const n of [1,2]){
        const data={planId:'synthetic'+n,name:'Test '+n,date:'2026-12-20',
          exercises:api.registry.entries().filter(t=>t.canonical).slice(0,10).map(t=>({name:t.name,id:t.id,sets:3}))}
        api.importCode(api.encode(data))
      }
    })
    await page.waitForFunction(()=>document.querySelectorAll('.kgg-tc-card[data-tc-card] .kgg-tc-scroll').length===2)
    await page.waitForTimeout(420)
    const pairs=[[220,170],[126,228]]
    for(const [a,b] of pairs){
      for(const [i,value] of [[0,a],[1,b]]){
        await select(i)
        await page.locator(selector(i)).evaluate((el,n)=>el.scrollTo({top:n,behavior:'instant'}),value)
        await read(i,value,'assigned-'+i)
      }
      await read(0,a,'before')
      await resize(landscape)
      const snap=await record('landscape')
      await shot('landscape-'+a)
      assert.deepEqual(snap.cards.filter(c=>c.visible).map(c=>[c.id,Math.round(c.offset)]),[['synthetic1',a],['synthetic2',b]])
      await resize(portrait)
      await read(0,a,'restored-0')
      await read(1,b,'restored-1')
      await shot('second-'+b)
      await read(0,a,'back-to-0')
    }
    assert.deepEqual(result.errors,[])
    assert.equal(digest(fs.readFileSync(file)),result.sha256)
    result.status='PASS'
    console.log(engine,'PASS',pairs,result.sha256)
  }catch(e){
    await shot('failure').catch(()=>{})
    result.failure=e.message
    throw e
  }finally{
    fs.writeFileSync(path.join(folder,engine+'.json'),JSON.stringify(result,null,2)+'\n')
    await browser.close()
  }
}
fs.mkdirSync(folder,{recursive:true})
const engine=process.env.KGG_COMPARE_ENGINE||'chromium'
assert(['chromium','webkit'].includes(engine))
verify(engine).catch(e=>{console.error(e.message);process.exitCode=1})
