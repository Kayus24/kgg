// THER-KOL-001/002 local integration fixture. Never accepts real accounts or installs an APK.
const {chromium}=require('playwright');
const jsQR=require('jsqr'), assert=require('node:assert/strict');
const {randomBytes,createHash}=require('node:crypto');
const hash=t=>createHash('sha256').update(t).digest('hex');
const origin='https://invite.invalid', invites=new Map(), devices=new Map();
let now=0;
function issue(name,rights){
 const code=randomBytes(32).toString('base64url');
 invites.set(hash(code),{name,rights,expires:now+600000});
 return origin+'/join#'+code;
}
function claim(url,device){
 const u=new URL(url),ticket=invites.get(hash(u.hash.slice(1)));
 if(u.origin!==origin||u.pathname!=='/join'||u.search||!ticket||ticket.used||ticket.revoked||now>=ticket.expires)return false;
 ticket.used=true;devices.set(device,{name:ticket.name,rights:ticket.rights});return true;
}
(async()=>{
const browser=await chromium.launch();
try{
const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
await ctx.route('**/*',r=>{
 const u=new URL(r.request().url());
 if(u.origin!==origin)return r.abort();
 if(u.pathname==='/admin')return r.fulfill({path:'kgg-update/index.html',contentType:'text/html'});
 if(u.pathname==='/join')return r.fulfill({contentType:'text/html',body:'<meta charset=utf-8><meta name=referrer content=no-referrer><button id=install>Installation simulieren</button><button id=open>App öffnen und einrichten</button>'});
 return r.abort();
});
const admin=await ctx.newPage();await admin.goto(origin+'/admin');
for(const installed of [false,true]){
 const name='Laborperson',url=issue(name,['read']),id=installed?'B':'A';
 const image=await admin.evaluate(async url=>{
 let src;
 if(window.KGGQrCore?.renderQrToImg)src=KGGQrCore.renderQrToImg(url,{cellSize:6,margin:4});
 else{const q=window.qrcode(0,'L');q.addData(url);q.make();src=q.createDataURL(6,24);}
 const img=new Image();img.src=src;await img.decode();
 const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;
 const g=canvas.getContext('2d');g.drawImage(img,0,0);
 return [img.width,img.height,Array.from(g.getImageData(0,0,img.width,img.height).data)];
 },url);
 const decoded=jsQR(new Uint8ClampedArray(image[2]),image[0],image[1])?.data;
 assert(decoded===url&&!decoded.includes(name),'QR roundtrip');
 const landing=await ctx.newPage();
 let available=installed,claimed=false;
 const open=()=>claimed=available&&claim(decoded,id);
 if(!installed){
 await landing.goto(decoded);
 await landing.exposeFunction('installLab',()=>{available=true});
 await landing.exposeFunction('openLab',open);
 await landing.evaluate(()=>{document.querySelector('#install').onclick=installLab;document.querySelector('#open').onclick=openLab});
 await landing.click('#open');assert(!claimed);
 await landing.click('#install');assert(!claimed);
 await landing.click('#open');
 }else open();
 assert(claimed);assert.deepEqual(devices.get(id),{name,rights:['read']});
 assert(!claim(decoded,'replay'));await landing.close();
 console.log(id,'QR decoded, simulated handoff and replay rejection PASS');
}
// Local model only. Interleaved requests share one in-memory claim operation.
const racing=issue('Lab',['read']);
const attempts=await Promise.all(['first','second'].map(id=>Promise.resolve().then(()=>claim(racing,id))));
assert.equal(attempts.filter(Boolean).length,1);
assert.equal(Number(devices.has('first'))+Number(devices.has('second')),1);
const resume=issue('Lab',['read']);
const interrupted=await ctx.newPage();
await interrupted.goto(resume);
await interrupted.close();
assert.equal(devices.has('resume'),false);
const reopened=await ctx.newPage();
await reopened.goto(resume);
assert.equal(claim(reopened.url(),'resume'),true);
await reopened.close();
assert.equal(claim(resume,'other'),false);
assert.deepEqual(devices.get('resume').rights,['read']);
console.log('interleaved claims and resume before/after consumption PASS (SIMULATED)');
devices.delete('A');assert(!devices.has('A')&&devices.has('B'));
const revoked=issue('Lab',[]);invites.get(hash(new URL(revoked).hash.slice(1))).revoked=true;
assert(!claim(revoked,'C'));
const expired=issue('Lab',[]);assert(!claim(expired.replace('invite.invalid','other.invalid'),'C'));now+=600000;assert(!claim(expired,'C'));
console.log('device isolation, revoked, wrong host, expiry PASS (SIMULATED)');
}finally{await browser.close()}
})().catch(e=>{console.error(e.message.slice(0,120).replace(/[\w-]{32,}/g,'[hidden]'));process.exitCode=1});
