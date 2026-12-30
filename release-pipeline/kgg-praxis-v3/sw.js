const bucket='kgg-lab-v3'
const files=['/join','/app.js','/manifest.webmanifest','/icon192.png','/icon512.png','/therapie']
self.addEventListener('install',e=>e.waitUntil(caches.open(bucket).then(c=>c.addAll(files)).then(()=>self.skipWaiting())))
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()))
self.addEventListener('fetch',e=>{
 let u=new URL(e.request.url)
 if(u.origin!==location.origin||!files.includes(u.pathname)||e.request.method!=='GET')return
 e.respondWith(fetch(e.request).catch(()=>caches.open(bucket).then(c=>c.match(e.request))))
})
