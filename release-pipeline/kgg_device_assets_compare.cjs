"use strict";

// Real package, browser and service worker. Never pairs a device or opens its profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { run } = require("./kgg_patient_pair_browser.cjs");
const prefix = "/kgg-patient-preview/device-test/";
const work = path.resolve(__dirname, "../tmp/offen");
fs.mkdirSync(work, { recursive: true });
assert.equal(fs.realpathSync(work), work);
const scratch = fs.mkdtempSync(path.join(work, "device-assets-"));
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
const dbs = ["kgg_patient_media_v1", "kgg_device_test_v404_media_v1"];
const id = "test-marker";
const worker = fs.readFileSync(path.join(root, "service-worker.js"), "utf8");
assert(worker.includes("url.pathname===scope||url.pathname===scope+'index.html'"));
assert(worker.includes("url.pathname===scope+'update-recovery.html'"));
const png = require("./kgg-praxis-v3/KggSpeicherprobe.gs")().bilder[0];

const digest = value => require("node:crypto").createHash("sha256").update(value).digest("hex");
assert.equal(digest(Buffer.from(png, "base64")), "464f7738a868b81d9d8e9ee77536d498a4ec33e84fd5b182bfa97d7fc3087ef7");
let denied;
async function assets({ load, page, ctx, react, shot, proof }) {
  const blobTest = process.env.KGG_COMPARE_ENGINE !== "webkit";
  const reactFiles = new Set();
  page.on("request", req => {
    const url = new URL(req.url());
    if (url.pathname.startsWith(prefix + "patient-react-dist/")) {
      reactFiles.add(url.pathname.slice(prefix.length) + url.search);
    }
  });
  await load(sample);
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller);
  const name = "kgg-device-test-v404-aaaaaaaaaaaa";
  const common = ["index.html", "ios-start.html", "manifest.json", "manifest-v64.webmanifest",
    "kgg-icon-192-v64.png", "kgg-icon-512-v64.png", "kgg-icon-maskable-512-v64.png"];
  const ios = fs.readFileSync(path.join(root, "ios-start.html"), "utf8");
  const installAssets = [...ios.matchAll(/<(?:link|script)\b[^>]*?(?:href|src)="\.\/([^"]+)"/g)]
    .map(match => match[1]);
  assert(installAssets.some(file => file.startsWith("patient-install-transfer.js?")));
  assert(installAssets.some(file => file.startsWith("patient-device-test-storage.js?")));
  common.push(...installAssets);
  // React uses import(), so its JavaScript is present in network requests but not document.scripts.
  const files = proof.assets = await page.evaluate(common => [...new Set(common.concat(
    [...document.querySelectorAll("link[rel=stylesheet],link[rel=apple-touch-icon],script[src]")]
      .map(node => new URL(node.src || node.href)).map(url => url.pathname.split("/device-test/")[1] + url.search)
  ))].sort(), [...common, ...reactFiles]);
  if (react) {
    for (const ext of ["js", "css"]) {
      assert(files.some(file => file.startsWith("patient-react-dist/kgg-patient-ui." + ext + "?")),
        "React " + ext + " not referenced");
    }
  }
  assert(files.some(file => file.startsWith("patient-set-k2-inline-editor.js?")));
  const cached = async () => page.evaluate(async ({ name, files }) => {
    if (!(await caches.has(name))) throw Error("No package cache");
    const cache = await caches.open(name);
    const missing = [];
    for (const file of files) {
      const match = await cache.match(new URL(file, document.baseURI).href);
      if (!match?.ok || (await match.arrayBuffer()).byteLength === 0) missing.push(file);
    }
    return missing;
  }, { name, files });
  // React populates its opt-in cache asynchronously, after initial app activation.
  if (react) await page.waitForFunction(async ({ name, files }) => {
    const cache = await caches.open(name);
    for (const file of files.filter(file => file.startsWith("patient-react-dist/"))) {
      if (!(await cache.match(new URL(file, document.baseURI).href))) return false;
    }
    return true;
  }, { name, files }, { timeout: 9500 }).catch(e => { proof.cacheWait = e.name; });
  proof.missing = await cached();
  assert.deepEqual(proof.missing, [], "Missing package cache entries");
  const expected = {};
  for (const file of files) {
    const target = path.resolve(root, file.split("?")[0]);
    assert(target.startsWith(root + path.sep) && fs.existsSync(target));
    expected[file] = digest(fs.readFileSync(target));
  }
  // Also fetch every URL through the actual worker while its upstream is unreachable.
  // Recovery is explicitly network-only. In WebKit, test the upstream separately:
  // a deliberate failed worker response would add its own unhandled page error.
  const webkit = ctx.browser().browserType().name() === "webkit";
  if (webkit) denied = [];
  else await ctx.setOffline(true);
  try {
    if (webkit) {
      const probe = new URL("update-recovery.html", page.url()).href;
      await assert.rejects(ctx.request.get(probe, {timeout: 4000, maxRetries: 0}), /ECONNRESET|socket hang up|connection was reset|socket disconnected/i);
      assert(denied.includes(prefix + "update-recovery.html"));
      denied.length = 0;
    }
    proof.offline = await page.evaluate(async ({ files, webkit }) => {
      const actual = {};
      let recovery = "upstream disconnected";
      if (!webkit) {
        try { await fetch("./update-recovery.html", {cache:"no-store"}); recovery = "served"; }
        catch { recovery = "unavailable"; }
      }
      for (const file of files) {
        try {
          const response = await fetch("./" + file, { cache: "no-store" });
          const bytes = await response.arrayBuffer();
          if (!response.ok || !bytes.byteLength) throw Error("not available");
          const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
          actual[file] = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
        } catch (e) { actual[file] = e.name; }
      }
      return { recovery, actual, connected: navigator.onLine };
    }, { files, webkit });
    if (webkit) assert(denied.includes(prefix + "index.html"), "Worker did not contact disconnected upstream");
    else assert.equal(proof.offline.connected, false);
    assert.equal(proof.offline.recovery, webkit ? "upstream disconnected" : "unavailable");
    assert.deepEqual(proof.offline.actual, expected);
  } finally {
    denied = undefined;
    if (!webkit) await ctx.setOffline(false);
  }

  const stores = write => page.evaluate(async ({ dbs, id, write, png }) => {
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
          if (write) {
            const row = { id, marker: "scope-" + index };
            if (index && png) row.blob = new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))],
              { type: "image/png" });
            store.put(row);
          }
          const get = store.get(id);
          tx.oncomplete = () => ok(get.result?.marker || null);
          tx.onabort = () => fail(tx.error);
        });
        values.push(value);
      } finally { db.close(); }
    }
    return values;
  }, { dbs, id, write, png: write && blobTest ? png : null });
  assert.deepEqual(await stores(true), ["scope-0", "scope-1"]);
  proof.read = await page.evaluate(async ({ id, blobTest }) => {
    const got = [];
    const orig = IDBObjectStore.prototype.get;
    const target = document.createElement("div");
    target.dataset.kggMediaId = id;
    document.body.appendChild(target);
    IDBObjectStore.prototype.get = function(key) {
      const result = orig.call(this, key);
      if (key === id && this.name === "images") {
        result.addEventListener("success", () => got.push(result.result?.marker));
      }
      return result;
    };
    try {
      const api = window.KGGPatientMediaRetryCache;
      if (blobTest) {
        const loaded = await api.loadMedia({}, 0, 0, id);
        const pic = target.querySelector("img");
        await pic.decode();
        return {got, loaded, size:[pic.naturalWidth, pic.naturalHeight]};
      }
      // The ephemeral WebKit profile cannot store blobs. Verify the returned marker
      // and the precise missing-source error instead of swallowing storage errors.
      let error = "";
      try { await api.loadMedia({}, 0, 0, id); } catch (e) { error = e.message; }
      return { got, error };
    } finally { IDBObjectStore.prototype.get = orig; target.remove(); }
  }, {id, blobTest});
  assert.deepEqual(proof.read, blobTest ? { got:["scope-1"], loaded:true, size:[40,30] }
    : { got:["scope-1"], error:"Keine Bildquelle" });

  const other = { i: "delete-test", t: "Testplan isoliert", v: 1, d: 6,
    e: [["Übung Test",1,"B","kg","Wdh","","",[{id}]]] };
  await page.evaluate(other => {
    const state = window.KGGPatientMultiPlan.ensureState();
    if (state.plans.length !== 1) throw Error("Unexpected plan count");
    state.plans.push(other);
    window.KGGDeviceTestStorage.setItem("kggPatientMultiPlansV1", JSON.stringify(state));
  }, other);
  const later = page.locator("#kggUpdateGate").getByRole("button", { name: "Später", exact: true });
  if (await later.isVisible()) await later.tap();
  await page.locator("#kggActionFab").tap();
  await page.locator("#kggBubblePlans").tap();
  const remove = page.locator('.kggPlanDeleteBtn[data-index="1"]');
  await remove.waitFor();
  await shot("delete-test-plan");
  page.once("dialog", async dialog => {
    proof.question = dialog.message();
    if (dialog.type() === "confirm" && proof.question.includes(other.t)) await dialog.accept();
    else await dialog.dismiss();
  });
  await remove.tap();
  await page.waitForFunction(() => window.KGGPatientMultiPlan.ensureState().plans.length === 1);
  await page.locator("#kggPlanDeletePanel").waitFor({ state: "hidden" });
  assert(proof.question?.includes(other.t));
  assert.equal(await page.locator("#title").innerText(), sample.t);
  proof.remaining = await stores(false);
  assert.deepEqual(proof.remaining, ["scope-0", null]);
  return { deviceMedia: { read: proof.read, remaining: proof.remaining } };
}

run("deviceOfflineAssets", assets, { prefix, mount: () => ({prefix, root}), devicePackage: true, sw: true,
  unreachable: pathname => { if (!denied) return false; denied.push(pathname); return true; },
  verify: modes => {
    for (const mode of Object.values(modes)) {
      assert.deepEqual(mode.observations.missing, [], "Missing package cache entries");
    }
  }
}).catch(error => { console.error(error); process.exitCode = 1; });
