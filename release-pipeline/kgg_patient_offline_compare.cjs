"use strict";
const assert = require("node:assert/strict");
const { run, owner, openCard, tap } = require("./kgg_patient_pair_browser.cjs");
const fs = require("node:fs");
const path = require("node:path");
const target = fs.readFileSync(path.join(__dirname, "../service-worker.js"), "utf8")
  .match(/const APP_VERSION = '(\d+)';/)[1];
const prefix = "/kgg/";
const plan = { i: "fresh-test", t: "Offline sofort", v: 1, d: 6, e: [["Übung Test",1,"B","kg","Wdh"]] };
let disconnected = null;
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

async function start({page, base, query, ctx, shot, proof, react, load}) {
  const unavailable = proof.failedRequests = [];
  page.on("requestfailed", req => {
    const url = new URL(req.url());
    if (url.origin === new URL(base).origin) unavailable.push(url.pathname + url.search);
  });
  await load(plan);
  proof.worker = await controlled(page, target, prefix);
  const state = () => page.evaluate(async () => ({
    editor: !!window.__kggPatientK2InlineEditor,
    visible: !!document.querySelector("#kggK2InlineEditor")?.getClientRects().length,
    focused: document.activeElement?.id === "kggK2InlineEditor",
    title: document.querySelector("#title")?.innerText,
    moduleCached: !!(await caches.match(document.querySelector('script[src*="patient-set-k2-inline-editor"]').src))
  }));
  const firstCard = await openCard(page, 0);
  await tap(firstCard.locator("input.num").first(), react);
  // The opt-in React header deliberately hides the old editor even online.
  await page.locator("#kggK2InlineEditor").waitFor({ state: react ? "attached" : "visible" });
  proof.before = await state();
  if (!react) assert.equal(proof.before.visible, true);
  assert.equal(proof.before.title, plan.t);
  assert.equal(proof.before.editor, true);
  await shot("online");
  const isWebKit = process.env.KGG_COMPARE_ENGINE === "webkit";
  if (isWebKit) disconnected = [];
  else await ctx.setOffline(true);
  try {
    await page.goto(base + "?" + query, {waitUntil:"domcontentloaded"});
    await owner(page,react);
    assert.deepEqual(await controlled(page, target, prefix), proof.worker);
    const card = await openCard(page, 0);
    await tap(card.locator("input.num").first(), react);
    proof.after = await state();
    assert.equal(proof.after.title, plan.t);
    if(isWebKit) assert(disconnected.includes(prefix));
    else assert.equal(await page.evaluate(()=>navigator.onLine),false);
    await shot("fresh-offline");
    const shared = ({ editor, title, moduleCached }) => ({ editor, title, moduleCached });
    return { firstRestart: { before: shared(proof.before), after: shared(proof.after) } };
  } finally {disconnected=null; if (!isWebKit) await ctx.setOffline(false);}
}
run("firstRestart", start, {prefix, mount:()=>({prefix,root:""}), sw:true,
  unreachable:p=>{if(!disconnected)return false;disconnected.push(p);return true},
  verify:modes=>{for(const m of Object.values(modes)){
    assert.equal(m.observations.after.visible, m.observations.before.visible, "Inline editor changed on first offline restart");
    assert.equal(m.observations.after.editor,true,"K2 absent on the first offline reopening");
    assert.equal(m.observations.before.moduleCached,true);
  }}
}).catch(e=>{console.error(e);process.exitCode=1});
