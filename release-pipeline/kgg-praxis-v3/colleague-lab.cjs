'use strict'
// Adapter nur für die synthetische r0426-Testansicht im Labor.
// Original-HTML, echte Daten und Geräte bleiben unangetastet.
function installStorage() {
  const scope=window.frameElement?.dataset.scope
  if(!/^[a-f0-9]{32}-[1-9]\d*$/.test(scope||''))throw Error('Lab scope missing')
  const prefix='kgg-lab-v3:'+scope+':'
  window.KggLabStore=Object.freeze({
    getItem:k=>localStorage.getItem(prefix+k),
    setItem:(k,v)=>localStorage.setItem(prefix+k,v),
    removeItem:k=>localStorage.removeItem(prefix+k),
    open:(k,v)=>indexedDB.open(prefix+k,v)
  })
}

function adapt(html) {
  function once(token,replacement) {
    if(html.split(token).length!==2)throw Error('r0426 test adapter mismatch')
    html=html.replace(token,()=>replacement)
  }
  for(const name of ['openKggAdminMenuQr','openKggTherapistAppOnlyQr']){
    const assign='window.'+name+'='+name+';'
    once(assign,'if(typeof '+name+'==="function")'+assign)
  }
  if((html.match(/\blocalStorage\./g)||[]).length!==39 ||
     (html.match(/\bindexedDB\.open\(/g)||[]).length!==3)throw Error('r0426 storage contract changed')
  html=html.replace(/\blocalStorage\./g,'window.KggLabStore.')
           .replace(/\bindexedDB\.open\(/g,'window.KggLabStore.open(')
  once('<head>','<head><script>('+installStorage.toString()+')()</script>')
  const marker='window.KGGNativeExerciseSync={'
  once(marker,`window.importLabPictures=async function(exerciseName,images){
     const ex=bank.find(e=>e.name===exerciseName)
     if(!ex||!Array.isArray(images)||images.length!==2)throw Error('wrong exercise')
     const media=ensureExerciseMediaList(ex)
     for(const [i,src] of images.entries()){
      const name='KGG-Labor-'+i+'.png'
      const prev=media.find(m=>m.name===name)
      if(prev&&(await getEncryptedMediaBlob(prev.id))?.blob?.size)continue
      if(prev)throw Error('missing blob')
      if(!src.startsWith('data:image/png;base64,'))throw Error('wrong type')
      const data=Uint8Array.from(atob(src.split(',')[1]),x=>x.charCodeAt(0))
      const entry=await prepareImageMediaFile(new File([data],name,{type:'image/png'}))
      if(!(await getEncryptedMediaBlob(entry.id))?.blob?.size)throw Error('save failed')
      media.push(entry)
      ex.media=media
      persistCustomBank()
     }
     render()
     return media.filter(m=>m.name.startsWith('KGG-Labor-')).length
    };\n`+marker)
  return html
}
module.exports={adapt}
