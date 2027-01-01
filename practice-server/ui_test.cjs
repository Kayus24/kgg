'use strict';
// The real program, the real admin and colleague app, synthetic people.
// The app's Java client runs as on Android; only Google itself is a stand-in (fakegoogle).
// node practice-server/ui_test.cjs --json-jar <org.json jar> [--address <private address of this computer>] [--shots <folder>]
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const readline=require('node:readline');
const {spawn,execFileSync}=require('node:child_process');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const option=name=>{const at=process.argv.indexOf('--'+name);return at<0?'':process.argv[at+1];};
const address=option('address')||Object.values(os.networkInterfaces()).flat().find(item=>item.family==='IPv4'&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(item.address))?.address;
const shots=option('shots'),SETUP='http://127.0.0.1:8788/',GOOGLE='http://127.0.0.1:8789',jar=path.resolve(option('json-jar')),PASSWORD='1',python=process.platform==='win32'?'python':'python3';
assert(address,'Kein privates Netz gefunden');

// One device's native side: the app's own Java client in its own process.
const nativeSides=[];
function nativeSide(java){
  const child=spawn('java',java,{stdio:['pipe','pipe','ignore']}),waiting=[];
  nativeSides.push(child);
  readline.createInterface({input:child.stdout}).on('line',line=>waiting.shift()(line));
  return {ask:(header,body)=>new Promise(resolve=>{waiting.push(resolve);child.stdin.write(JSON.stringify([header,body])+'\n');})};
}

async function device(browser,html,viewport,java){
  const context=await browser.newContext({viewport,locale:'de-DE',hasTouch:true,serviceWorkers:'block',deviceScaleFactor:2});
  const side=nativeSide(java),traffic=[],errors=[],notes=[];
  await context.route(/^https?:\/\//,route=>route.request().url().startsWith('https://kgg.test/')?
    route.fulfill({path:html,contentType:'text/html; charset=utf-8'}):route.fulfill({status:204,body:''}));
  await context.exposeBinding('practiceNative',async(source,header,body)=>{
    const ask=JSON.parse(header);
    traffic.push(ask.operation==='request'?ask.method+' '+ask.path:ask.operation);
    return side.ask(header,body);
  });
  await context.addInitScript(()=>{
    localStorage.setItem('kgg_pwa_install_prompt_seen_v1','2026-01-01T00:00:00.000Z');
    window.KGGAndroidPractice={getVersion:()=>1,send(header,body){
      window.practiceNative(header,body).then(detail=>window.dispatchEvent(new CustomEvent('kgg:practice-result',{detail})));return true;}};
  });
  const page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()!=='log')notes.push(message.text());});
  const load=async()=>{
    await page.goto('https://kgg.test/index.html',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.KGGPractice&&window.KGGNativeExerciseSync&&window.KGGScan);
    await page.waitForTimeout(900);
    await page.evaluate(()=>document.querySelectorAll('.modal.open').forEach(modal=>modal.classList.remove('open')));
  };
  await load();
  assert.deepEqual(errors,[],'page errors at start');
  const click=name=>page.locator('#kggPracticeModal').getByRole('button',{name,exact:true}).click();
  const says=text=>page.locator('#kggPracticeModal').getByText(text).first().waitFor({timeout:8000}).catch(async()=>{
    throw new Error('expected "'+text+'", dialog shows: '+await page.locator('#kggPracticeModal').innerText()+'\n'+notes.slice(-5).join('\n'));});
  const shot=async name=>{if(shots)await page.screenshot({path:path.join(shots,name+'.png')});};
  return {page,context,side,traffic,errors,load,click,says,shot,
    scan:link=>page.evaluate(raw=>window.KGGScan.handleQrRaw(raw,'test'),link),
    sync:()=>page.evaluate(()=>window.KGGPractice.sync()),
    remove:name=>page.evaluate(label=>{
      const sync=window.KGGNativeExerciseSync,doc=sync.build(),{id}=doc.exerciseBank.find(item=>item.name===label);
      return sync.mergeTransport({...doc,origin:{...doc.origin,deviceId:'test-remove'},exerciseBank:[],mediaBlobs:[],tombstones:{exerciseBank:[{id,deleted:true,updatedAt:'1970-01-01T00:00:00.000Z'}]}},{allowUnfollowed:true});
    },name),
    names:()=>page.evaluate(()=>window.KGGNativeExerciseSync.build().exerciseBank.map(item=>item.name)),
    add:name=>page.evaluate(label=>window.KGGSharedBank.merge({exercises:[{id:'test-'+label.length,name:label,sets:3,unit:'Wdh.',weightUnit:'kg',updatedAt:new Date().toISOString()}]}),name)};
}

// The page behind the printed QR code.
async function joinPage(browser,link,viewport){
  const base='https://kayus24.github.io/kgg/',html=fs.readFileSync(path.join(root,'beitritt/index.html'),'utf8');
  const visit=async(url,version,userAgent)=>{
    const context=await browser.newContext({viewport,userAgent:userAgent||'Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile',deviceScaleFactor:2}),page=await context.newPage();
    const apk=base+'therapist-app/releases/v'+version+'/android/KGG_ANDROID_KOLLEGEN.apk';
    await context.route('**/*',route=>{const asked=new URL(route.request().url());
      if(asked.pathname==='/kgg/beitritt/')return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
      if(asked.pathname==='/kgg/therapist-app/android_update_manifest.json')return route.fulfill({json:{colleagueAndroidApkUrl:apk}});
      return route.fulfill({status:204,body:''});});
    await page.goto(url);return {page,apk,done:()=>context.close()};
  };
  assert(link.startsWith(base+'beitritt/#'),'QR code must lead to the join page');
  let now=await visit(link,408);
  if(shots)await now.page.screenshot({path:path.join(shots,'j1-auswahl.png')});
  await now.page.getByRole('button',{name:'Nein, neues Konto erstellen'}).click();
  await now.page.locator('#download').waitFor();
  assert.equal(await now.page.locator('#download').getAttribute('href'),now.apk);
  const open=await now.page.locator('#openApp').getAttribute('href');
  assert(open.startsWith('intent://beitritt?'+link.split('#')[1]+'&k=neu#Intent;scheme=kggpraxis;package=de.kgg.app;'),open);
  const fallback=decodeURIComponent(/browser_fallback_url=([^;]+);/.exec(open)[1]);
  assert(await now.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'join page must fit the phone');
  if(shots)await now.page.screenshot({path:path.join(shots,'j2-schritte.png'),fullPage:true});
  await now.done();
  now=await visit(fallback,406);
  await now.page.getByText('Die App fehlt noch oder ist zu alt.').waitFor();await now.page.getByText('Die neue App ist noch nicht freigegeben.').waitFor();
  assert(await now.page.locator('#download').isHidden(),'an app without practice accounts must not be offered');await now.done();
  now=await visit(link,408,'Mozilla/5.0 (iPhone) Safari');await now.page.getByText('nur für Android').waitFor();assert(await now.page.locator('#choice').isHidden());await now.done();
  now=await visit(link.slice(0,-3),408);await now.page.getByText('Dieser Link ist nicht vollständig.').waitFor();await now.done();
}

async function main(){
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'kgg-praxis-'));
  const program=path.join(work,process.platform==='win32'?'praxis.exe':'praxis'),colleagueHtml=path.join(work,'colleague.html'),adminHtml=path.join(root,'kgg-update','index.html');
  execFileSync('go',['build','-o',program,'.'],{cwd:__dirname});
  execFileSync(python,['-c','import sys;sys.path.insert(0,sys.argv[1]);import release_pipeline as r,pathlib;pathlib.Path(sys.argv[3]).write_text(r.derive_colleague(pathlib.Path(sys.argv[2]).read_text(encoding="utf-8")),encoding="utf-8")',
    path.join(root,'release-pipeline'),adminHtml,colleagueHtml]);
  assert(!/kggPracticeTeam|\/v1\/admin/.test(fs.readFileSync(colleagueHtml,'utf8')),'colleague app must not contain the approval list');
  const google=path.join(work,process.platform==='win32'?'google.exe':'google'),app=path.join(root,'android-wrapper/app/src/main/java/de/kgg/app');
  execFileSync('go',['build','-o',google,'./fakegoogle/run'],{cwd:__dirname});
  execFileSync('javac',['-encoding','UTF-8','-cp',jar,'-d',work,...['KggPracticeClient','KggPracticeDrive','KggPracticeLink','KggDriveSyncTransport'].map(name=>path.join(app,name+'.java')),
    path.join(root,'release-pipeline/tests/java/de/kgg/app/KggPracticeClientTest.java')],{stdio:'ignore'});
  const java=['-Dfile.encoding=UTF-8','-cp',work+path.delimiter+jar,'de.kgg.app.KggPracticeClientTest','serve',GOOGLE];
  const inGoogle=async()=>(await fetch(GOOGLE+'/test/requests')).json();
  if(shots)fs.mkdirSync(shots,{recursive:true});
  const standIn=spawn(google,['127.0.0.1:8789'],{stdio:'ignore'});
  let server=spawn(program,['-data',path.join(work,'data'),'-test-google',GOOGLE],{stdio:'ignore'});
  const browser=await chromium.launch();
  try{
    const setup=await (await browser.newContext({viewport:{width:900,height:1100}})).newPage();
    for(let tries=0;;tries++){try{await setup.goto(SETUP);break;}catch(error){if(tries>50)throw error;await setup.waitForTimeout(100);}}
    await setup.fill('[name=name]','Kayus');await setup.fill('[name=password]',PASSWORD);await setup.fill('[name=repeat]',PASSWORD);
    await setup.click('button');
    await setup.waitForSelector('#qr svg');
    if(shots)await setup.screenshot({path:path.join(shots,'0a-drive-verbinden.png')});
    await setup.setInputFiles('[name=client]',{name:'client.json',mimeType:'application/json',buffer:Buffer.from('{"installed":{"client_id":"test.apps.googleusercontent.com","client_secret":"test-secret"}}')});
    await setup.click('text=Datei übernehmen');
    await setup.setInputFiles('[name=client]',{name:'reader.json',mimeType:'application/json',buffer:Buffer.from(await (await fetch(GOOGLE+'/test/reader.json')).text())});
    await setup.click('text=Datei übernehmen');await setup.click('a:text("Mit Google anmelden")');
    await setup.getByText('praxis@example.com').waitFor();await setup.click('text=Löschsperre prüfen');await setup.getByText('Alles in Ordnung').waitFor();if(shots)await setup.screenshot({path:path.join(shots,'0b-drive-geprueft.png')});await setup.waitForSelector('#qr svg');
    const link=(await setup.locator('#link option').evaluateAll(items=>items.map(item=>item.value))).find(value=>value.includes('#a='+address+':'))
      ||(await setup.locator('#link').inputValue()).replace(/#a=[^&]+/,'#a='+address+':8787');
    if(shots)await setup.screenshot({path:path.join(shots,'0-qr-am-computer.png')});
    const svg=await setup.locator('#qr').innerHTML(),shown=await setup.locator('#link').inputValue();
    const reader=await browser.newPage();await reader.addScriptTag({path:require.resolve('jsqr')});
    assert.equal(await reader.evaluate(async markup=>{
      const image=new Image();image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(markup.replace('<svg ','<svg width="600" height="600" '));await image.decode();
      const canvas=document.createElement('canvas');canvas.width=canvas.height=640;const draw=canvas.getContext('2d');
      draw.fillStyle='#fff';draw.fillRect(0,0,640,640);draw.drawImage(image,20,20,600,600);
      return window.jsQR(draw.getImageData(0,0,640,640).data,640,640)?.data;
    },svg),shown,'printed QR code must contain the join link');

    const phone={width:390,height:844};
    const anna=await device(browser,colleagueHtml,phone,java),admin=await device(browser,adminHtml,{width:1280,height:900},java);
    
    await joinPage(browser,link,phone);
    const jobs=await anna.page.evaluate(()=>(window.scanJobsState||[]).length);
    assert.deepEqual(await anna.scan(link),{type:'practiceInvite',accepted:true});
    assert.equal(await anna.page.evaluate(()=>(window.scanJobsState||[]).length),jobs,'practice QR must not become a scan job');
    await anna.says('Hast du schon ein Konto?');await anna.shot('1-konto-frage');
    const fromPage=choice=>anna.page.evaluate(([raw,pick])=>window.KGGPractice.offerInvite(raw,pick),[link,choice]);
    anna.traffic.length=0;
    assert.equal(await fromPage('alt'),true);await anna.says('Mit dem Praxis-Computer verbinden?');await anna.shot('1b-verbinden');
    assert.deepEqual(anna.traffic,[],'a link from a web page must not connect without a tap');
    await anna.click('Abbrechen');await fromPage('alt');await anna.click('Verbinden');await anna.page.getByRole('button',{name:'Anmelden',exact:true}).waitFor();
    await fromPage('neu');await anna.click('Verbinden');await anna.page.locator('#kggPracticeAgain').waitFor();await anna.click('Zurück');
    await anna.click('Neues Konto erstellen');
    await anna.page.fill('#kggPracticeName','Anna');await anna.page.fill('#kggPracticePass','passwort-1');await anna.page.fill('#kggPracticeAgain','passwort-2');
    await anna.page.locator('.kggPracticeFaces label').nth(9).click();
    await anna.click('Konto erstellen');await anna.says('Die Passwörter sind nicht gleich.');
    await anna.page.fill('#kggPracticeAgain','passwort-1');await anna.shot('2-neues-konto');
    await anna.click('Konto erstellen');await anna.says('Dein Konto wartet auf Freigabe.');await anna.shot('3-wartet');
    assert(!anna.traffic.some(item=>item.startsWith('drive')),'a waiting account must not ask for shared exercises');

    await admin.scan(link);await admin.says('Hast du schon ein Konto?');
    await admin.click('Ja, anmelden');await admin.page.fill('#kggPracticeName','Kayus');await admin.page.fill('#kggPracticePass','falsch-falsch');
    await admin.click('Anmelden');await admin.says('Name oder Passwort stimmt nicht.');
    await admin.page.fill('#kggPracticePass',PASSWORD);await admin.click('Anmelden');
    await admin.says('Wartet auf Freigabe');await admin.sync();
    // „Nachtest Uebung B“ gets the same two-digit cockpit ID as the built-in „Rudern“.
    await admin.add('Praxis Testübung Admin');
    await admin.page.evaluate(()=>{
      const library=window.KGGNativeExerciseSync,doc=library.build();
      library.merge({...doc,origin:{...doc.origin,deviceId:'test-anderes-geraet'},exerciseBank:[{id:'test-kurzkennung',name:'Nachtest Uebung B',sets:3,unit:'Wdh.',weightUnit:'kg',updatedAt:new Date().toISOString()}]},{allowUnfollowed:true});
    });
    await admin.sync();
    await admin.shot('4-freigabe-liste');
    await admin.click('Freigeben');await admin.says('Anna ist freigegeben.');

    await anna.add('Annas Testübung');
    await anna.click('Status prüfen');await anna.says('Übungen zuletzt abgeglichen');await anna.shot('5-freigegeben');
    assert((await anna.names()).includes('Praxis Testübung Admin'),'approved colleague must receive shared exercises');
    assert((await anna.page.evaluate(()=>window.KGGSharedBank.exportPayload().exercises.map(item=>item.name))).includes('Nachtest Uebung B'),'the library lists must keep working with it');
    assert((await anna.names()).includes('Nachtest Uebung B'),'one exercise with an occupied cockpit ID must not stop the sync');
    await admin.sync();
    assert((await admin.names()).includes('Annas Testübung'),'admin must receive the colleague exercise');
    for(let round=0;round<2;round++){await anna.sync();await admin.sync();}
    anna.traffic.length=admin.traffic.length=0;
    await anna.sync();await admin.sync();
    assert(![...anna.traffic,...admin.traffic].some(item=>/driveRead|driveWrite/.test(item)),'unchanged libraries must not be sent again: '+[...anna.traffic,...admin.traffic]);

    // Deleting: at first only on the own device, for everyone once Kayus allows it.
    await anna.remove('Praxis Testübung Admin');await anna.sync();await admin.sync();
    assert(!(await anna.names()).includes('Praxis Testübung Admin'),'colleague can clean up the own device');
    assert((await admin.names()).includes('Praxis Testübung Admin'),'a deletion without permission must stay on the own device');
    await admin.click('Löschen für alle: gesperrt');await admin.says('Anna darf Übungen jetzt für alle löschen.');await admin.shot('9-loeschrecht');
    await admin.sync();await anna.sync();await admin.sync();
    assert((await admin.names()).includes('Praxis Testübung Admin'),'a new permission must not bring back an earlier deletion');
    await admin.add('Praxis Testübung für alle');await admin.sync();await anna.sync();
    await anna.remove('Praxis Testübung für alle');await anna.sync();await admin.sync();
    assert(!(await admin.names()).includes('Praxis Testübung für alle'),'a permitted deletion must reach the others');
    assert((await admin.names()).includes('Praxis Testübung Admin'),'a permitted deletion must not take an earlier one along');
    await admin.click('Löschen für alle: erlaubt');await admin.says('Anna kann Übungen nur noch auf dem eigenen Gerät löschen.');
    await admin.add('Praxis Testübung Admin Zwei');await admin.sync();await anna.sync();

    await admin.click('Zugriff beenden');await admin.click('Wirklich beenden?');await admin.says('Anna hat keinen Zugriff mehr.');
    await admin.add('Nach dem Entzug!');await admin.sync();
    await anna.sync();await anna.says('Dein Zugriff wurde beendet.');
    assert(!(await anna.names()).includes('Nach dem Entzug!'),'revoked colleague must not receive new exercises');
    await admin.click('Praxis-QR anzeigen');await admin.page.locator('#kggPracticeTeam .qrBox img').first().waitFor({timeout:5000});await admin.shot('6-praxis-qr');
    await admin.click('Freigeben');await admin.says('Anna ist freigegeben.');

    await admin.click('Schließen');await admin.page.locator('#tabletMenuBtn').click({timeout:4000});await admin.page.locator('#kggPracticeMenuOpen').click({timeout:4000});await admin.says('Team');
    await anna.load();await anna.sync();
    assert((await anna.names()).includes('Nach dem Entzug!'),'login and access must survive a restart');
    server.kill();await new Promise(done=>server.once('exit',done));
    await inGoogle();await anna.add('Ohne Praxis-Computer geteilt');await anna.sync();
    const direct=await inGoogle();
    assert(direct.some(item=>item.startsWith('GET /drive/v3/files'))&&!direct.some(item=>!item.startsWith('GET ')),'without the practice computer the phone can read but not write: '+direct);
    assert(!JSON.stringify(await anna.page.evaluate(()=>({...localStorage}))).includes('test-key-'),'the Drive key must stay out of web storage');
    await anna.page.locator('#kggPracticeOpen').scrollIntoViewIfNeeded({timeout:3000});await anna.shot('8-knopf-handy');await anna.page.locator('#kggPracticeOpen').click({timeout:4000});await anna.says('Der Praxis-Computer ist nicht erreichbar.');await anna.says('Deine Änderungen werden geteilt, sobald du im Praxis-WLAN bist.');await anna.shot('7-nicht-erreichbar');
    assert((await anna.names()).includes('Praxis Testübung Admin Zwei'),'loaded exercises must stay usable outside the practice');
    server=spawn(program,['-data',path.join(work,'data'),'-test-google',GOOGLE],{stdio:'ignore'});await anna.page.waitForTimeout(800);
    await anna.sync();await anna.says('Übungen zuletzt abgeglichen');await admin.sync();
    assert((await admin.names()).includes('Ohne Praxis-Computer geteilt'),'admin must receive it from Drive');
    assert.deepEqual([...anna.errors,...admin.errors],[],'page errors');
    console.log('Practice UI: PASS');
  }finally{await browser.close();for(const child of [server,standIn,...nativeSides])child.kill();}
}
main().catch(error=>{console.error(error);process.exit(1);});
