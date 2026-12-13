#!/usr/bin/env node
"use strict";
// THER-COCK-006. Exercise the real image path, offline, without OCR credentials.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");
const { createHash } = require("node:crypto");
const hash = data => createHash("sha256").update(data).digest("hex");
const html = path.resolve(__dirname, "../kgg-update/index.html");
const build = require("../kgg-update/version.json");
const output = path.resolve(__dirname, "../tmp/kgg-selftest/ther-cock-006-" + Date.now());

async function run() {
  assert.equal(hash(fs.readFileSync(html)), build.sha256);
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch();
  const report = { feature: "THER-COCK-006", build: build.versionCode, sha: build.sha256,
    at: new Date().toISOString(), browser: browser.version(), pid: process.pid,
    deadline: Date.now() + 200000, status: "UNKNOWN", ocr: "NOT_RUN" };
  const save = () => fs.writeFileSync(path.join(output, "report.json"), JSON.stringify(report, null, 2));
  const timeout = setTimeout(() => browser.close().catch(() => {}), 200000);
  try {
    console.log(output);
    save();
    const viewport = { width: 390, height: 844 };
    const context = await browser.newContext({ viewport, screen: viewport, isMobile: true,
      hasTouch: true, serviceWorkers: "block" });
    await context.route(/^https?:\/\//, route => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    await page.addInitScript(() => {
      localStorage.setItem("kgg_pwa_install_prompt_seen_v1", "synthetic");
      localStorage.setItem("kgg_html_app_v2_state", JSON.stringify({
        planId: "synthetic-main-phone", patient: {name: "Synthetic", date: "2026-10-01"},
        plan: [{id: "synthetic-ex", localId: "synthetic-ex", name: "Abduktion Maschine",
          sets: 2, side: "BI", loadUnit: "kg", metricUnit: "Wdh", today: [], previous: [],
          media: [], progressionVariants: []}]
      }));
    });
    await page.goto(pathToFileURL(html).href);
    await page.locator("#adminSecretsModal.open #closeAdminSecrets").tap();
    await page.evaluate(() => {
      const cockpit = window.KGGTherapyCockpit;
      cockpit.importCode(cockpit.encode({planId: "synthetic-slot-0", name: "Synthetic 0",
        exercises: cockpit.registry.entries().slice(0, 2).map(e => ({id: e.id, sets: 2}))}));
    });
    const read = () => page.evaluate(() => {
      const {id, exercises, patient} = KGGDataStore.getCurrentPlan();
      return {id, exercises, patient, slots: KGGTherapyCockpit.getState().slots.filter(Boolean).length};
    });
    const before = await read();
    assert.equal(before.slots, 1);
    assert.equal(await page.evaluate(() => KGGScanBridge.getStatus().hasLocalKey), false);
    const buffer = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 480;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "black";
      ctx.font = "28px sans-serif";
      ctx.fillText("KGG SYNTHETISCH", 48, 76);
      ctx.fillText("Beinpresse  2 x 10  40 kg", 48, 140);
      return canvas.toDataURL("image/png").split(",")[1];
    }), "base64");
    report.inputHash = hash(buffer);
    const toggle = page.locator("#kggPhoneCockpitDock:not([hidden]) #kggTherapyCockpitButton");
    if (await toggle.innerText() === "Cockpit") await toggle.tap();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"),
      page.locator("#kggPhoneCockpitCamera").tap()]);
    assert.equal(await chooser.element().getAttribute("capture"), "environment");
    const start = Date.now();
    await chooser.setFiles({ name: "training-synthetisch.png", mimeType: "image/png", buffer });
    const dialog = page.locator("body.kggTherapyCockpitOpen #kggScanDecisionOverlay [role=dialog]");
    await dialog.waitFor({state: "visible", timeout: 175000});
    report.photoMs = Date.now() - start;
    const queued = await page.evaluate(() => KGGScan.getState());
    assert.equal(queued.busy, false);
    assert.deepEqual(queued.jobs.map(j => [j.type, j.status, j.pages.length]), [["paper", "queued", 1]]);
    report.screenshot = hash(await page.screenshot({path: path.join(output, "photo.png")}));
    const buttons = dialog.getByRole("button");
    report.reachable = await buttons.evaluateAll(nodes => nodes.map(button => {
      const r = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }));
    report.dockCovered = await toggle.evaluate(button => {
      const r = button.getBoundingClientRect();
      return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        ?.closest("#kggScanDecisionOverlay");
    });
    save();
    assert.deepEqual(report.reachable, [true, true, true]);
    assert.ok(report.dockCovered);
    for (const button of await buttons.all()) await button.tap({trial: true});
    await dialog.getByRole("button", {name: "Fertig", exact: true}).tap();
    await page.locator("#kggScanDecisionOverlay").waitFor({state: "detached"});
    await page.waitForFunction(() => !KGGScan.getState().busy);
    assert.equal(await page.evaluate(() => KGGScan.getState().jobs.some(j => j.hasResult)), false);
    assert.deepEqual(await read(), before);
    await toggle.tap({trial: true});
    report.planAndSlotCountPreserved = true;
    report.status = "PASS";
  } finally {
    clearTimeout(timeout);
    save();
    await browser.close();
    console.log(JSON.stringify(report));
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
