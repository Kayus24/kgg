"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { run, openCard, tap, owner, token } = require("./kgg_patient_pair_browser.cjs");

const runtime = JSON.parse(execFileSync(process.env.KGG_PYTHON || "python",
  ["-B", path.join(__dirname, "kgg_patient_pair_preview.py")], { encoding: "utf8" }));
const target = String(runtime.version);
const previewPrefix = "/kgg-patient-preview/previews/";
const scopes = ["/kgg/", ...runtime.scopes.map(id => previewPrefix + id + "/")];
let old = false, pending = false, refused;
function unreachable(pathname) {
  if (!refused) return false;
  refused.push(pathname);
  return true;
}
// A byte-different worker keeps the current page in control for the quota test.
// Its only change is a comment. No future app version is simulated or activated.
function serve(name, data) {
  if (name === "service-worker.js" && pending) return data.toString("utf8") + "\n// waiting test worker\n";
}
function mount(pathname) {
  const match = runtime.scopes.find(id => pathname.startsWith(previewPrefix + id + "/"));
  if (match) return { root: runtime.job + "/previews/" + match, prefix: previewPrefix + match + "/" };
  return { root: old ? runtime.job + "/previous" : "", prefix: scopes[0] };
}

const sample = index => ({ i: "scope-plan-" + index, t: "Testplan " + index, v: 1, d: 6,
  e: [["Übung Test", 1, "B", "kg", "Wdh"]] });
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

async function enter(page, react, value) {
  const card = await openCard(page, 0);
  const field = card.locator("input.num").first();
  const initial = await field.inputValue();
  await tap(field, react);
  const keys = page.locator(react ?
    ".kgg-react-numpad-grid__key:visible" : "#pad .padGrid > button:visible");
  for (const digit of initial) await keys.last().tap();
  for (const digit of value) await keys.filter({ hasText: new RegExp("^" + digit + "$") }).tap();
  await page.locator("#pad .padOk").tap();
  await page.locator("#pad").waitFor({ state: "hidden" });
  assert.equal(await field.inputValue(), value);
}

async function scoped({ page, base, query, react, shot, proof }) {
  old = pending = false;
  const visit = async (index, initial) => {
    const scope = scopes[index];
    const start = new URL(scope, base).href + "?" + query;
    await page.goto(start + (initial ? "&plan=" + encodeURIComponent(token(sample(index))) : ""),
      { waitUntil: "networkidle" });
    await owner(page, react);
    const worker = await controlled(page, target, scope);
    assert.equal(await page.locator("#title").innerText(), sample(index).t);
    const prefix = await page.evaluate(() => window.__KGG_STORAGE_SCOPE__?.prefix || "");
    assert.equal(prefix, index ? "preview:" + runtime.scopes[index - 1] + ":" : "");
    const robots = await page.locator('meta[name="robots"]').evaluateAll(nodes => nodes.map(n => n.content));
    assert(robots.length && robots.every(value => value === "noindex,nofollow,noarchive"));
    if (index) assert.equal(worker.cache, "kgg-patient-preview-" + runtime.scopes[index - 1] + ":v" + target);
    const value = String(31 + index);
    if (initial) await enter(page, react, value);
    const card = await openCard(page, 0);
    assert.equal(await card.locator("input.num").first().inputValue(), value);
    return { worker, prefix, plan: sample(index).i, value, robots: robots[0] };
  };
  await page.addInitScript(() => { localStorage.kggInstallAsked = "1"; });
  proof.scopes = [];
  for (const index of [0, 1, 2]) proof.scopes.push(await visit(index, true));
  assert.equal(new Set(proof.scopes.map(x => x.worker.cache)).size, 3);
  // The standalone entry point must be present in preview packages. Its install
  // transfer can see only the current preview's synthetic plan, even on one origin.
  proof.installScopes = [];
  for (const index of [1, 2]) {
    const start = new URL(scopes[index] + "ios-start.html?install=1", base);
    const response = await page.goto(start.href, { waitUntil: "networkidle" });
    assert.equal(response.status(), 200, "missing preview install entry point");
    const observed = await page.evaluate(() => ({
      prefix: window.__KGG_STORAGE_SCOPE__?.prefix,
      plan: JSON.parse(window.KGGInstallTransfer.snapshot().items.kggCurrentPlanV1).plan.i,
      robots: document.querySelector('meta[name="robots"]')?.content
    }));
    assert.deepEqual(observed, { prefix: proof.scopes[index].prefix,
      plan: sample(index).i, robots: "noindex,nofollow,noarchive" });
    proof.installScopes.push(observed);
  }
  assert.deepEqual(await visit(1, false), proof.scopes[1]);
  // In an ephemeral WebKit context a page-only cache loses all entries
  // on navigation even on an empty origin. Keep the unrelated owner open.
  const sibling = await page.context().newPage();
  await sibling.goto(new URL("manifest.json", base).href);
  await sibling.evaluate(async () => { window.peerCache = await caches.open("unrelated-cache"); });
  const before = await page.evaluate(async list => {
    for (const name of list) {
      const cache = await caches.open(name);
      await cache.put("/cache-check-" + name, new Response(name));
    }
    const registrations = await navigator.serviceWorker.getRegistrations();
    return registrations.map(r => new URL(r.scope).pathname).sort();
  }, [...proof.scopes.map(x => x.worker.cache), "unrelated-cache"]);
  assert.deepEqual(before, scopes.slice().sort());
  const readCanaries = () => page.evaluate(async list => {
    const keys = await caches.keys();
    return Promise.all(list.map(async key => {
      if (!keys.includes(key)) return null;
      const response = await (await caches.open(key)).match("/cache-check-" + key);
      return response ? (await response.text()) === key : false;
    }));
  }, [...proof.scopes.map(x => x.worker.cache), "unrelated-cache"]);
  proof.beforeNames = await page.evaluate(() => caches.keys());
  proof.before = await readCanaries();
  assert.deepEqual(proof.before, [true, true, true, true]);
  await page.goto(new URL(scopes[1] + "update-recovery.html", base).href, { waitUntil: "networkidle" });
  proof.onRecovery = await readCanaries();
  assert.deepEqual(proof.onRecovery, proof.before);
  await shot("repair");
  // Register before the real tap. Recovery is complete once the new document
  // has an active controller with the expected version and the same plan.
  try {
    await Promise.all([
      page.waitForURL(url => url.pathname === scopes[1] && url.searchParams.get("recovered") === target,
        { waitUntil: "domcontentloaded", timeout: 22500 }),
      page.locator("#run").tap(),
    ]);
    await page.waitForFunction(title => document.querySelector("#title")?.innerText === title, sample(1).t);
    proof.recovered = await controlled(page, target, scopes[1]);
    assert.deepEqual(proof.recovered, proof.scopes[1].worker);
  } catch (error) {
    proof.repairFailure = await page.evaluate(() => ({
      path: location.pathname, message: document.querySelector("#status")?.innerText,
      controller: navigator.serviceWorker.controller?.state
    })).catch(() => null);
    throw error;
  }
  assert.equal(await page.locator("#title").innerText(), sample(1).t);
  proof.afterNames = await page.evaluate(() => caches.keys());
  const sentinel = proof.sentinel = await readCanaries();
  assert.deepEqual(sentinel, [true, false, true, true], "repair must replace only the requested cache");
  for (const index of [2, 1, 0]) assert.deepEqual(await visit(index, false), proof.scopes[index]);
  const ids = await page.evaluate(() => Object.keys(localStorage)
    .filter(key => key.endsWith("kggCurrentPlanV1")).sort().map(key => [key, JSON.parse(localStorage.getItem(key)).plan.i]));
  assert.deepEqual(ids, proof.scopes.map(x => [x.prefix + "kggCurrentPlanV1", x.plan])
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  return { "PAT-STOR-002": ids, "PAT-PWA-004": proof.scopes, "PAT-UPD-003": sentinel };
}

async function beforeUpdate({ page, load, react, shot, proof }, current = false) {
  old = !current;
  pending = false;
  const from = current ? target : runtime.from;
  await load(sample(0));
  proof.previous = await controlled(page, from, scopes[0]);
  await enter(page, react, "31");
  old = false;
  pending = current;
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration("./")).update());
  await page.locator("#kggUpdateGateButton").waitFor({ state: "visible", timeout: 16000 });
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration("./")).waiting);
  assert.match(await page.locator("#kggUpdateGate").innerText(), /Neue Version verfügbar/);
  assert.deepEqual(await controlled(page, from, scopes[0]), proof.previous);
  await shot("waiting");
}

async function upgrade(args) {
  const { page, base, query, ctx, shot, proof, react } = args;
  await beforeUpdate(args);
  await Promise.all([
    page.waitForNavigation({ waitUntil: "networkidle", timeout: 17000 }),
    page.locator("#kggUpdateGateButton").click(),
  ]);
  proof.current = await controlled(page, target, scopes[0]);
  assert(!(await page.evaluate(() => caches.keys())).includes(proof.previous.cache));
  assert.equal(await page.locator("#title").innerText(), sample(0).t);
  const restored = await page.evaluate(() => v[k(0, 1, "B", "a", 1)]);
  assert.equal(restored, "31");
  assert(await page.locator("#kggUpdateGate").isHidden());
  // A normal reload keeps only the persistent opt-in. The grid is query-only.
  const after = await page.evaluate(() => ({
    header: document.body.classList.contains("kggReactNumpadHeaderV1"),
    grid: document.body.classList.contains("kggReactNumpadGridV1"),
  }));
  proof.ownerAfterReload = after;
  assert.deepEqual(after, { header: react, grid: false });
  let edited;
  // WebKit's offline emulation can abort before dispatching to a worker.
  // Simulate a real unreachable origin there by cutting every loopback request.
  const originDown = process.env.KGG_COMPARE_ENGINE === "webkit";
  if (originDown) refused = proof.connectionsCut = [];
  else await ctx.setOffline(true);
  try {
    await page.goto(base + "?" + query, { waitUntil: "domcontentloaded", timeout: 14000 });
    await owner(page, react);
    await page.waitForFunction(() => document.querySelectorAll("#list .ex").length === 1);
    assert.deepEqual(await controlled(page, target, scopes[0]), proof.current);
    const card = await openCard(page, 0);
    assert.equal(await card.locator("input.num").first().inputValue(), "31");
    proof.offlineMethod = originDown ? "loopback-disconnected" : "browser-offline";
    proof.offline = await page.evaluate(() => ({
      online: navigator.onLine, id: JSON.parse(localStorage.kggCurrentPlanV1).plan.i, day: d,
      mismatch: !!window.KGGExerciseMismatchPreview, recovery: !!window.safeSave,
      k2: !!window.__kggPatientK2InlineEditor,
    }));
    if (originDown) assert(refused.includes(scopes[0]), "HTML did not exercise the network fallback");
    else assert.equal(proof.offline.online, false);
    const { online, ...reopened } = proof.offline;
    assert.deepEqual(reopened, { id: sample(0).i, day: 1,
      mismatch: true, recovery: true, k2: true });
    await enter(page, react, "42");
    edited = await page.evaluate(() => JSON.parse(localStorage.getItem(sk()))[k(0, 1, "B", "a", 1)]);
    assert.equal(edited, "42");
    await shot("offline");
  } finally { refused = undefined; if (!originDown) await ctx.setOffline(false); }
  return { "PAT-PWA-003": { old: proof.previous, next: proof.current, offline: proof.offline },
    "PAT-UPD-002": { confirmed: proof.current.version, preserved: restored, editedOffline: edited } };
}

// Simulate a full device between editing and update approval. Observe the actual
// activation message while keeping the old worker alive for the retry check.
async function updateFailure(args) {
  const { page, proof, shot } = args;
  const from = target;
  await beforeUpdate(args, true);
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    const post = ServiceWorker.prototype.postMessage;
    window.testUpdate = { denials: 0, activations: 0, refuse: true };
    const t = window.testUpdate;
    Storage.prototype.setItem = function(key, value) {
      if (t.refuse && key === sk()) {
        t.denials++;
        throw new DOMException("Test", "QuotaExceededError");
      }
      return setItem.call(this, key, value);
    };
    ServiceWorker.prototype.postMessage = function(msg, ...more) {
      if (msg?.type === "SKIP_WAITING") { t.activations++; return; }
      return post.call(this, msg, ...more);
    };
    v[k(0, 1, "B", "a", 1)] = "44";
  });
  const button = page.locator("#kggUpdateGateButton");
  await button.click();
  const read = () => page.evaluate(() => ({
    ...window.testUpdate, draft: v[k(0, 1, "B", "a", 1)],
    saved: JSON.parse(localStorage.getItem(sk()))[k(0, 1, "B", "a", 1)],
    canRetry: !document.getElementById("kggUpdateGateButton").disabled,
    message: document.getElementById("kggUpdateGateStatus").textContent,
  }));
  const failed = proof.failed = await read();
  await shot("store-refused");
  assert(failed.denials > 0);
  assert.equal(failed.saved, "31");
  assert.equal(failed.draft, "44");
  assert.match(failed.message, /Speichern fehlgeschlagen.+erneut versuchen/);
  // Exercise the existing activation-timeout path separately from a storage error.
  const timeout = async () => {
    await page.waitForFunction(() => document.getElementById("kggUpdateGateStatus")?.textContent
      .includes("erneut versuchen") && !document.getElementById("kggUpdateGateButton").disabled,
      null, { timeout: 12000 });
  };
  if (failed.activations > 0) await timeout();
  await page.evaluate(() => { window.testUpdate.refuse = false; });
  await button.click();
  const retry = proof.retry = await read();
  assert.equal(retry.activations, failed.activations + 1);
  assert.equal(retry.saved, "44");
  assert.equal(retry.canRetry, false);
  await timeout();
  const timed = proof.timeout = await read();
  assert(timed.canRetry && timed.message.includes("Aktivierung"));
  assert.deepEqual(await controlled(page, from, scopes[0]), proof.previous);
  return { "PAT-UPD-002": { activationWhileSaveFailed: failed.activations, retry: failed.canRetry,
    saved: retry.saved, timeoutRetry: timed.canRetry } };
}

function checkFailure(pair) {
  for (const mode of Object.values(pair)) {
    const item = mode.comparison["PAT-UPD-002"];
    assert.equal(item.activationWhileSaveFailed, 0, "activation requested although the current values could not be saved");
    assert(item.retry, "a failed save must leave the update retryable");
  }
}


// Deliver the real activation only after the timeout, with newer unsaved input.
// The updated controller must not cause raw navigation while saving fails.
async function late(args) {
  const { page, proof, shot } = args;
  await beforeUpdate(args, true);
  await page.evaluate(() => {
    const post = ServiceWorker.prototype.postMessage;
    window.lateTest = { requests: 0, denials: 0, changed: false };
    navigator.serviceWorker.addEventListener("controllerchange", () => { lateTest.changed = true; });
    ServiceWorker.prototype.postMessage = function(message, ...rest) {
      if (message?.type !== "SKIP_WAITING") return post.call(this, message, ...rest);
      lateTest.requests++;
      window.releaseUpdate = () => post.call(this, message, ...rest);
    };
  });
  const button = page.locator("#kggUpdateGateButton");
  await button.click();
  await page.waitForFunction(() => document.getElementById("kggUpdateGateStatus")?.textContent
    .includes("erneut versuchen") && !document.getElementById("kggUpdateGateButton").disabled,
    null, { timeout: 14000 });
  await page.evaluate(() => {
    const put = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === mk()) {
        lateTest.denials++;
        throw new DOMException("Test", "QuotaExceededError");
      }
      return put.call(this, key, value);
    };
    window.allowSave = () => { Storage.prototype.setItem = put; };
    window.originalStorage = [sk(), dk(), mk()].map(k => localStorage.getItem(k));
    v[k(0, 1, "B", "a", 1)] = "54";
    done.push(1);
    releaseUpdate();
  });
  await page.waitForFunction(() => window.lateTest?.changed);
  const event = proof.late = await page.evaluate(() => ({
    ...window.lateTest, draft: v[k(0, 1, "B", "a", 1)],
    restored: [sk(), dk(), mk()].every((k, i) => originalStorage[i] === localStorage.getItem(k)),
    status: document.getElementById("kggUpdateGateStatus")?.textContent,
    retry: !document.getElementById("kggUpdateGateButton")?.disabled,
  }));
  await shot("late");
  assert.equal(event.requests, 1);
  assert(event.denials > 0, "delayed activation did not recheck the newest input");
  assert(event.restored && event.retry);
  assert.match(event.status, /Speichern fehlgeschlagen/);
  assert.equal(event.draft, "54");
  await page.evaluate(() => allowSave());
  await Promise.all([
    page.waitForNavigation({ waitUntil: "networkidle", timeout: 15000 }),
    button.click(),
  ]);
  const saved = proof.resumed = await page.evaluate(() => ({
    value: JSON.parse(localStorage.getItem(sk()))[k(0, 1, "B", "a", 1)],
    done: JSON.parse(localStorage.getItem(dk())),
    waiting: !!document.querySelector("#kggUpdateGate"),
  }));
  assert.deepEqual(saved, { value: "54", done: [1], waiting: false });
  await controlled(page, target, scopes[0]);
  return { "PAT-UPD-002": { event, saved } };
}

// Stored picture IDs can coincide across three builds on one loopback origin.
// Only synthetic text records are used, so an unavailable Blob backend cannot hide a scope leak.
async function imageScope({ page, base, query, react, shot, proof }) {
  old = pending = false;
  const id = "shared-lab-photo";
  const dbs = ["kgg_patient_media_v1", ...runtime.scopes.map(s => "preview:" + s + ":kgg_patient_media_v1")];
  const visit = async i => {
    await page.goto(new URL(scopes[i], base).href + "?" + query + "&plan=" + encodeURIComponent(token(sample(i))),
      { waitUntil: "networkidle" });
    await owner(page, react);
    assert.equal(await page.locator("#title").innerText(), sample(i).t);
  };
  await page.addInitScript(() => {
    localStorage.kggInstallAsked = "1";
    window.openedPictureStores = [];
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function(name, ...args) {
      if (String(name).includes("kgg_patient_media_v1")) window.openedPictureStores.push(name);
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
  const names = proof.mediaReads = [];
  for (const i of [0, 2, 1]) {
    await visit(i);
    if (!i) assert.deepEqual(await stores(true), ["scope-0", "scope-1", "scope-2"]);
    const opened = await page.evaluate(async id => {
      window.openedPictureStores.length = 0;
      // The record intentionally has no picture URL or blob. Only its local lookup matters.
      await window.KGGPatientMediaRetryCache.loadMedia({}, 0, 0, id).catch(() => {});
      return [...new Set(window.openedPictureStores)];
    }, id);
    assert.equal(opened.length, 1);
    names.push(opened[0]);
  }
  await page.evaluate(({ id, extra }) => {
    const state = window.KGGPatientMultiPlan.ensureState();
    if (state.plans.length !== 1) throw Error("unexpected plan count");
    extra.e[0][7] = [{ id }];
    state.plans.push(extra);
    localStorage.setItem("kggPatientMultiPlansV1", JSON.stringify(state));
    window.openedPictureStores.length = 0;
  }, { id, extra: sample(7) });
  // WebKit can surface a waiting worker during a first visit. Only dismiss
  // via its visible button, after checking the version and the active scope.
  proof.controller = await controlled(page, target, scopes[1]);
  const later = page.locator("#kggUpdateGate").getByRole("button", { name: "Später", exact: true });
  proof.deferredBanner = await later.isVisible();
  if (proof.deferredBanner) {
    await later.tap();
    await page.locator("#kggUpdateGate").waitFor({ state: "hidden" });
  }
  await page.locator("#kggActionFab").tap();
  await page.locator("#kggBubblePlans").tap();
  const remove = page.locator('.kggPlanDeleteBtn[data-index="1"]');
  await remove.waitFor();
  await shot("synthetic-delete");
  let question;
  page.once("dialog", async dialog => {
    question = dialog.message();
    if (dialog.type() === "confirm" && question.includes(sample(7).t)) await dialog.accept();
    else await dialog.dismiss();
  });
  await remove.tap();
  await page.waitForFunction(() => window.KGGPatientMultiPlan.ensureState().plans.length === 1);
  await page.locator("#kggPlanDeletePanel").waitFor({ state: "hidden" });
  assert(question && question.includes(sample(7).t));
  proof.mediaDeletes = await page.evaluate(() => [...new Set(window.openedPictureStores)]);
  proof.remaining = await stores(false);
  return { "PAT-STOR-002": { reads: names, deletes: proof.mediaDeletes, remaining: proof.remaining } };
}

function checkPictures(modes) {
  const db = "kgg_patient_media_v1";
  const first = "preview:" + runtime.scopes[0] + ":" + db;
  const other = "preview:" + runtime.scopes[1] + ":" + db;
  for (const m of Object.values(modes)) {
    assert.deepEqual(m.comparison["PAT-STOR-002"], {
      reads: [db, other, first], deletes: [first], remaining: ["scope-0", null, "scope-2"],
    }, "preview must only remove its own picture");
  }
}

const scenarios = { scoped, upgrade, updateFailure, late, imageScope };
async function main() {
  for (const key of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(scenarios)) {
    assert(Object.hasOwn(scenarios, key), "unknown scenario");
    await run(key, scenarios[key], { prefix: scopes[0], mount, serve, unreachable, sw: true, verify: key === 'updateFailure' ? checkFailure : key === 'imageScope' ? checkPictures : undefined });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
