"use strict";

// Real package, browser and service worker. Never pairs a device or opens its profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { run, owner } = require("./kgg_patient_pair_browser.cjs");
const prefix = "/kgg-patient-preview/device-test/";
const work = path.resolve(__dirname, "../tmp/offen");
fs.mkdirSync(work, { recursive: true });
assert.equal(fs.realpathSync(work), work);
const scratch = fs.mkdtempSync(path.join(work, "device-run-"));
const jobFile = path.join(scratch, "job.json");
const root = path.join(scratch, "out");
assert.equal(path.dirname(fs.realpathSync(scratch)), work);
assert(!fs.existsSync(root));
const sourceSha = "a".repeat(40);
fs.writeFileSync(jobFile, JSON.stringify({sourceSha, jobHash: "b".repeat(64), requestId: "package-self-test"}));
execFileSync(process.execPath, [path.join(__dirname, "kgg_dual_device_package.js"),
  "--jobFile", jobFile, "--sourceSha", sourceSha, "--output", root]);
for (const file of ["index.html", "service-worker.js"]) {
  assert(!fs.readFileSync(path.join(root, file), "utf8").includes("cdn.jsdelivr.net"));
}
const sample = { i: "scope-device", t: "Labor Gerät", v: 1, d: 6, e: [["Übung Test",1,"B","kg","Wdh"]] };
const version = "404-device-test";
const key = "kggCurrentPlanV1";
const dbs = ["kgg_patient_media_v1", "kgg_device_test_v404_media_v1"];
const id = "test-marker";
let cut = false;
const denied = [];

async function controlled(page, expected, scope) {
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 16000 });
  const result = await page.evaluate(() => new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => reject(Error("no controller diagnostics")), 5000);
    channel.port1.onmessage = ({ data }) => {
      clearTimeout(timer);
      resolve({ version: data.version, cache: data.cacheName, scope: new URL(data.scope).pathname });
    };
    navigator.serviceWorker.controller.postMessage({ type: "GET_UPDATE_DIAGNOSTICS" }, [channel.port2]);
  }));
  assert.equal(result.version, expected);
  assert.equal(result.scope, scope);
  assert((await page.evaluate(() => caches.keys())).includes(result.cache));
  assert.equal(await page.locator("#kggAppVersion").innerText(), "v" + expected);
  return result;
}

async function scenario({ page, ctx, base, query, react, load, shot, proof }) {
  // Retain a same-origin owner for the unrelated cache across WebKit navigations.
  const sibling = await ctx.newPage();
  await sibling.goto(base + "manifest.json");
  await sibling.evaluate(async key => {
    window.liveCache = await caches.open("kgg-handyplan-v100-duplicate-exercises");
    await window.liveCache.put("/canary", new Response("main"));
    localStorage.setItem(key, JSON.stringify({plan: {i: "keep-main"}}));
  }, key);
  const checkMain = async () => {
    const actual = await sibling.evaluate(async key => ({
      plan: JSON.parse(localStorage.getItem(key)).plan.i, canary: await (await caches.match("/canary"))?.text()
    }), key);
    assert.deepEqual(actual, {plan: "keep-main", canary: "main"});
    return actual;
  };
  await page.addInitScript(() => {
    window.openedPictureStores = [];
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function(name, ...args) {
      if (String(name).includes("media")) window.openedPictureStores.push(name);
      return open.call(this, name, ...args);
    };
  });
  const stores = write => page.evaluate(async ({ dbs, id, write }) => {
    const values = [];
    for (const [index, name] of dbs.entries()) {
      const db = await new Promise((ok, fail) => {
        const open = indexedDB.open(name, 1);
        open.onupgradeneeded = () => open.result.createObjectStore("images", { keyPath: "id" });
        open.onsuccess = () => ok(open.result);
        open.onerror = () => fail(open.error);
      });
      try {
        const value = await new Promise((ok, fail) => {
          const tx = db.transaction("images", write ? "readwrite" : "readonly");
          const store = tx.objectStore("images");
          if (write) store.put({ id, marker: "scope-" + index });
          const request = store.get(id);
          tx.oncomplete = () => ok(request.result?.marker || null);
          tx.onabort = () => fail(tx.error);
        });
        values.push(value);
      } finally { db.close(); }
    }
    return values;
  }, { dbs, id, write });
  const application = async () => {
    await page.waitForFunction(t => document.querySelector("#title")?.innerText === t, sample.t);
    const worker = await controlled(page, version, prefix);
    assert.equal(worker.cache, "kgg-device-test-v404-aaaaaaaaaaaa");
    const state = await page.evaluate(key => ({
      plan: JSON.parse(window.KGGDeviceTestStorage.getItem(key)).plan.i,
      record: JSON.parse(localStorage.getItem("kgg_device_test_v404:unpaired:" + key)).plan.i,
      agent: !!window.__kggPatientDeviceTestAgentTest,
      qr: typeof window.qrcode
    }), key);
    assert.deepEqual(state, {plan:sample.i, record:sample.i, agent:true, qr:"function"});
    return { worker, state };
  };
  await load(sample);
  proof.first = await application();
  const cache = proof.first.worker.cache;
  assert.deepEqual(await stores(true), ["scope-0", "scope-1"]);
  proof.mediaReads = await page.evaluate(async id => {
    window.openedPictureStores.length = 0;
    await window.KGGPatientMediaRetryCache.loadMedia({}, 0, 0, id).catch(() => {});
    return [...new Set(window.openedPictureStores)];
  }, id);
  assert.deepEqual(proof.mediaReads, [dbs[1]]);
  proof.missing = await page.evaluate(async cache => {
    const current = await caches.open(cache);
    const missing = [];
    for (const script of document.scripts) {
      if (script.src && !(await current.match(script.src))) missing.push(new URL(script.src).pathname.split("/").pop() + new URL(script.src).search);
    }
    return missing;
  }, cache);
  await checkMain();
  await page.goto(base + "ios-start.html?install=1", {waitUntil:"domcontentloaded"});
  proof.ios = await page.evaluate(key => {
    let plan = null;
    try { plan = JSON.parse(window.KGGInstallTransfer.snapshot().items[key]).plan.i; } catch {}
    return { plan, adapter: !!window.KGGDeviceTestStorage, icon: document.querySelector('[rel="apple-touch-icon"]').getAttribute("href") };
  }, key);
  proof.ios.iconExists = fs.existsSync(path.resolve(root, proof.ios.icon));
  await checkMain();
  assert.deepEqual(proof.ios, {plan: sample.i, adapter:true, icon:"./kgg-icon-192-v64.png", iconExists:true});
  assert.deepEqual(proof.missing, [], "scripts missing in the first offline cache");

  // Test actual cache recovery from the generated HTML, keeping data and the other app.
  await page.evaluate(async name => (await caches.open(name)).put("/device-canary", new Response("remove")), cache);
  await page.goto(base + "update-recovery.html");
  await Promise.all([
    page.waitForURL(u => u.pathname === prefix && u.searchParams.get("recovered") === version,
      {waitUntil:"domcontentloaded", timeout:22500}),
    page.locator("#run").tap()
  ]);
  proof.recovered = await application();
  assert.deepEqual(proof.recovered, proof.first);
  assert.equal(await page.evaluate(async () => !!(await caches.match("/device-canary"))), false);
  assert.deepEqual(await stores(false), ["scope-0", "scope-1"]);
  await checkMain();

  await page.goto(base + "?" + query, {waitUntil:"networkidle"});
  await owner(page, react);
  const webkit = ctx.browser().browserType().name() === "webkit";
  denied.length = 0;
  if (webkit) cut = true;
  else await ctx.setOffline(true);
  try {
    await page.goto(base + "?" + query, {waitUntil:"domcontentloaded"});
    await owner(page, react);
    proof.offline = await application();
    assert.deepEqual(proof.offline, proof.first);
    proof.connection = webkit ? "loopback disconnected" : "browser offline";
    if (webkit) assert(denied.includes(prefix), "the offline request must reach the disconnected server");
    await shot("offline");
  } finally {
    cut = false;
    if (!webkit) await ctx.setOffline(false);
  }
  proof.main = await checkMain();
  proof.blobs = await stores(false);
  assert.deepEqual(proof.blobs, ["scope-0", "scope-1"]);
  return { device: proof };
}

const label = process.argv[2] || "deviceBundle";
assert(["deviceBefore", "deviceBundle"].includes(label));
run(label, scenario, { prefix, mount: () => ({prefix, root}), devicePackage: true, install: true, sw: true,
  unreachable: pathname => { if (!cut) return false; denied.push(pathname); return true; } })
  .catch(error => { console.error(error); process.exitCode = 1; });
