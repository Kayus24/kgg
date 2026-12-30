"use strict";

const assert = require("node:assert/strict");
const { run, openCard, tap, owner } = require("./kgg_patient_pair_browser.cjs");

const plan = { i: "synthetic-pair-label", t: "Test", v: 1, d: 6,
  e: [["Übung Test", 1, "B", "Stufe", "Wdh", null, null, null, null, null, null, "Neu"],
    ["Zweite Übung", 1, "B", "min.", "Sek."]] };

async function waitText(page, selector, text) {
  await page.waitForFunction(([selector, text]) =>
    document.querySelector(selector)?.textContent.trim() === text, [selector, text]);
  const element = page.locator(selector);
  assert(await element.isVisible(), "not visible: " + selector);
  return (await element.textContent()).trim();
}

async function switchTo(page, lang) {
  if (await page.locator("html").getAttribute("lang") !== lang) await page.locator("#kggLangSwitch").click();
  await page.waitForFunction(lang => document.documentElement.lang === lang, lang);
}

async function activate(page, react) {
  const box = await openCard(page, 0);
  await tap(box.locator("input.num").first(), react);
  await page.locator("#pad .padCancel").click();
  await page.locator("#pad").waitFor({ state: "hidden" });
}

async function qr({ page, load, shot, react, proof }) {
  // Exercise the browser paths without reading or writing a system clipboard.
  await page.addInitScript(() => {
    window.testCopy = { method: "", copied: [], fallback: [] };
    const t = window.testCopy;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      async writeText(value) {
        t.copied.push(value);
        if (t.method !== "allow") throw new DOMException("Test", "NotAllowedError");
      },
    } });
    document.execCommand = command => {
      const field = document.activeElement;
      if (command !== "copy" || field.tagName !== "TEXTAREA") return false;
      t.fallback.push(field.value.slice(field.selectionStart, field.selectionEnd));
      return t.method === "fallback";
    };
  });
  await load(plan);
  await activate(page, react);
  await page.locator('#plan [onclick="showQr(false)"]').click();
  const button = page.locator('#qr [onclick="copyQrPayload()"]');
  await button.waitFor({ state: "visible" });
  const image = page.locator("#qr img");
  await image.evaluate(el => el.decode());
  assert(await image.isVisible(), "QR image missing");
  const payload = await page.locator("#qr").getAttribute("data-payload");
  assert(payload.startsWith("KGGD1:"));
  const decoded = JSON.parse(Buffer.from(payload.slice(6), "base64url").toString("utf8"));
  assert.deepEqual([decoded.i, decoded.d, decoded.final], [plan.i, 1, false]);
  proof.messages = [];
  for (const [lang, success, warning] of [
    ["de", "QR-Code kopiert.", "Kopieren nicht erlaubt. QR-Code gedrueckt halten oder Screenshot nutzen."],
    ["en", "QR code copied.", "Copying is not allowed. Hold the QR code or use a screenshot."],
  ]) {
    await switchTo(page, lang);
    for (const method of ["allow", "deny", "fallback"]) {
      await page.evaluate(method => {
        Object.assign(window.testCopy, { method, copied: [], fallback: [] });
        document.querySelector("#status").textContent = "";
      }, method);
      await button.click();
      const state = await page.evaluate(() => window.testCopy);
      assert.deepEqual(state.copied, [payload]);
      assert.deepEqual(state.fallback, method === "allow" ? [] : [payload]);
      assert.equal(await page.locator("textarea").evaluateAll(nodes =>
        nodes.filter(n => n.value.startsWith("KGGD1:")).length), 0);
      assert(await image.isVisible());
      const status = await waitText(page, "#status", method === "deny" ? warning : success);
      assert(await page.locator("#status").evaluate((el, cls) => el.classList.contains(cls),
        method === "deny" ? "warn" : "ok"));
      if (method === "deny") await shot("copy-warning-" + lang);
      proof.messages.push({ lang, method, status });
    }
  }
  return { "PAT-QR-003": proof.messages };
}

async function labels({ page, load, shot, react, proof }) {
  await load(plan);
  await activate(page, react);
  const saved = () => page.evaluate(() => JSON.parse(localStorage.kggCurrentPlanV1).plan);
  const before = await saved();
  proof.labels = [];
  for (const lang of ["de", "en", "de"]) {
    await switchTo(page, lang);
    const en = lang === "en";
    const expected = en ? [["level", "reps"], ["min", "sec"]] : [["Stufe", "Wdh"], ["min.", "Sek."]];
    for (const [index, units] of expected.entries()) {
      const card = await openCard(page, index);
      const labels = card.locator(".set .kggCompactUnit");
      await labels.first().waitFor({ state: "visible" });
      const current = (await labels.allTextContents()).map(s => s.trim());
      const titles = await labels.evaluateAll(nodes => nodes.map(n => n.title));
      proof.labels.push({ lang, index, current, titles, expected: units });
      if (index === 0) assert.equal(await card.locator(".kggExtraInfo").textContent(), "Neu");
      await shot("units-" + lang + index);
    }
    assert.deepEqual(await saved(), before, "display translation changed the stored plan");

  }
  return { "PAT-LANG-001": proof.labels };
}

async function language({ page, load, shot, base, query, react, proof }) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
      async getUserMedia() { throw new DOMException("Test", "NotAllowedError"); },
    } });
  });
  await load(plan);
  await activate(page, react);
  const saved = () => page.evaluate(() => JSON.parse(localStorage.kggCurrentPlanV1).plan);
  const before = await saved();
  proof.messages = [];
  for (const lang of ["de", "en", "de"]) {
    await switchTo(page, lang);
    const en = lang === "en";
    await owner(page, react);
    await page.locator("#kggActionFab").click();
    await page.locator("#kggBubbleScan").click();
    await page.locator("#kggLiveScanFallback").waitFor({ state: "visible" });
    const text = await waitText(page, "#kggLiveScanStatus", en ?
      "Live camera unavailable. Please use a photo." : "Live-Kamera nicht verfügbar. Bitte ein Foto verwenden.");
    const paste = "#kggLiveScan .kggLivePaste";
    await waitText(page, paste, en ? "Paste plan link" : "Plan-Link einfügen");
    await shot("scan-" + lang);
    const prompt = page.waitForEvent("dialog").then(async dialog => {
      const result = dialog.message();
      await dialog.dismiss();
      return result;
    });
    const [message] = await Promise.all([prompt, page.locator(paste).click()]);
    assert(message.includes(en ? "Paste plan link" : "Plan-Link"), message);
    proof.messages.push({ lang, text, message });
    const close = page.locator(".kggLiveScanClose");
    if (await close.isVisible()) await close.click();
    assert.deepEqual(await saved(), before, "dismissed prompt changed the stored plan");
  }
  // Start without a last plan so the import error cannot be masked by recovery.
  for (const lang of ["en", "de"]) {
    await page.evaluate(lang => { localStorage.clear(); localStorage.kggPatientLang = lang; }, lang);
    await page.goto(base + "?" + query + "&plan=KGGH3:AAAA", { waitUntil: "networkidle" });
    await owner(page, react);
    const text = await waitText(page, "#status", lang === "en" ?
      "Compressed plan is damaged." : "Komprimierter Plan ist beschädigt.");
    assert.equal(await page.locator("#list .ex").count(), 0);
    proof.messages.push({ lang, text });
  }
  return { "PAT-LANG-002": proof.messages };
}

const scenarios = { language, qr, labels };
function verifyLabels(pair) {
  for (const mode of Object.values(pair)) {
    for (const item of mode.comparison["PAT-LANG-001"]) {
      assert.deepEqual(item.current, item.expected, "compact labels " + item.lang);
      assert.deepEqual(item.titles, item.expected, "compact tooltips " + item.lang);
    }
  }
}
async function main() {
  for (const key of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(scenarios)) {
    assert(Object.hasOwn(scenarios, key), "unknown scenario");
    await run(key, scenarios[key], { verify: key === "labels" ? verifyLabels : undefined });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
