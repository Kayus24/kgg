'use strict';
async function cleanupBrowserSession({call,ws,timeoutMs=1500}){
 let timer;
 try{
  if(ws.readyState===1){
   await Promise.race([
    call('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1}),
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timed out restoring online network emulation')),timeoutMs);})
   ]);
  }
 }finally{
  if(timer)clearTimeout(timer);
  if(ws.readyState!==3)ws.close();
 }
}
module.exports={cleanupBrowserSession};
