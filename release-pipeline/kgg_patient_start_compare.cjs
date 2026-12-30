"use strict";

const assert = require("node:assert/strict");
const { run, openCard, tap, owner, cardAt } = require("./kgg_patient_pair_browser.cjs");

const plan = { i: "synthetic-pair-reopen", t: "Wieder öffnen", v: 1, d: 6,
  e: [["Übung Test", 1, "B", "kg", "Wdh"]] };
const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 " +
  "(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const android = "Mozilla/5.0 (Linux; Android 14; Test) AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Chrome/134.0.0.0 Mobile Safari/537.36";
async function install({ page, load, shot, react, proof }) {
  // Current v82+ contract is capability-only. Never invoke the OS installer.
  await load(plan);
  await page.waitForFunction(() => window.__kggInstallGuide);
  await page.waitForFunction(() => window.KGGInstallTransfer?.hasPlan());
  const canOffer = await page.evaluate(() => window.KGGInstallTransfer.shouldOffer());
  assert.equal(canOffer, false);
  const popup = page.locator("#kggInstallPopup");
  const hiddenWithoutEvent = await popup.isHidden();
  assert(hiddenWithoutEvent);
  assert(await page.locator("#installBox").isHidden());
  assert(await page.locator("#installOfferBtn").isHidden());
  await page.evaluate(() => {
    window.installUses = 0;
    const event = new Event("beforeinstallprompt", { cancelable: true });
    Object.defineProperties(event, {
      prompt: { value: async () => { window.installUses++; } },
      userChoice: { value: Promise.resolve({ outcome: "accepted" }) },
    });
    window.dispatchEvent(event);
  });
  const button = popup.getByRole("button", { name: "Jetzt installieren" });
  await button.waitFor({ state: "visible" });
  await shot("prompt");
  await button.tap();
  await page.waitForFunction(() => localStorage.kggInstallPopupDone === "1");
  proof.prompt = await page.evaluate(() => ({
    calls: window.installUses, id: JSON.parse(localStorage.kggCurrentPlanV1).plan.i,
  }));
  assert.deepEqual(proof.prompt, { calls: 1, id: plan.i });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelectorAll("#list .ex").length === 1);
  assert(await popup.isHidden());
  assert.equal(await page.locator("#title").innerText(), plan.t);
  const consumed = await page.evaluate(() => localStorage.kggInstallPopupDone === "1" &&
    !window.KGGInstallTransfer.shouldOffer());
  assert(consumed);
  return { "PAT-INSTALL-001": { ...proof.prompt, canOffer, hiddenWithoutEvent, consumed } };
}

async function commit(page, react, field, value) {
  const box = await openCard(page, 0);
  const input = box.locator("input.num").nth(field);
  await tap(input, react);
  const keys = page.locator(react ?
    ".kgg-react-numpad-grid__key:visible" : "#pad .padGrid > button:visible");
  for (const digit of value) await keys.filter({ hasText: new RegExp("^" + digit + "$") }).tap();
  await page.locator("#pad .padOk").tap();
  await page.locator("#pad").waitFor({ state: "hidden" });
  assert.equal(await input.inputValue(), value);
}

async function standalone({ page, load, shot, base, query, react, proof }) {
  await load(plan);
  await commit(page, react, 0, "35");
  await commit(page, react, 1, "12");
  await page.locator('#plan [onclick="showQr(true)"]').click();
  const confirm = page.locator("#kggTicket034FinishModal");
  await page.locator("#end:visible,#kggTicket034FinishModal:visible").first().waitFor();
  if (await confirm.isVisible()) await confirm.getByRole("button", { name: "Training beenden", exact: true }).click();
  await page.locator("#end .btn2").filter({ hasText: "Zurück zum Plan" }).click();
  await page.waitForFunction(() => d === 2);
  await commit(page, react, 0, "40");
  // Navigate without a plan token. Only the renderer flags are passed again.
  await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  await page.goto(base + "?" + query, { waitUntil: "networkidle" });
  await owner(page, react);
  const box = await openCard(page, 0);
  const state = proof.reopened = await page.evaluate(() => ({
    standalone: navigator.standalone, planId: JSON.parse(localStorage.kggCurrentPlanV1).plan.i,
    day: d, done: [...done], first: [v[k(0, 1, "B", "a", 1)], v[k(0, 1, "B", "b", 1)]],
    current: v[k(0, 1, "B", "a", 2)], hasToken: /KGGH|plan=/.test(location.href),
  }));
  assert.deepEqual(state, { standalone: true, planId: plan.i, day: 2, done: [1],
    first: ["35", "12"], current: "40", hasToken: false });
  assert.equal(await box.locator("input.num").first().inputValue(), "40");
  assert(await page.locator("#kggInstallPopup").isHidden());
  await shot("return");
  return { "PAT-INSTALL-002": state };
}

async function smallScreen({ page, load, shot, react, proof }) {
  await load(plan);
  const card = await openCard(page, 0);
  await tap(card.locator("input.num").first(), react);
  await page.waitForTimeout(750); // Covers the old iOS force script's last delayed check.
  proof.path = await page.evaluate(() => ({
    script: !!window.__kggIosPadForce,
    forced: document.querySelector("#pad").classList.contains("kggIosPadForce"),
    ua: navigator.userAgent,
  }));
  await shot("iphone-profile");
  const controls = page.locator((react ? ".kgg-react-numpad-grid__key:visible" :
    "#pad .padGrid > button:visible") + ", #pad .padOk:visible, #pad .padCancel:visible");
  const received = proof.received = await controls.evaluateAll(nodes => nodes.map(el => {
    const b = el.getBoundingClientRect();
    const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
    return b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth && el.contains(top);
  }));
  assert.equal(received.length, 14);
  assert(received.every(Boolean), "pad key outside the viewport or covered");
  await page.locator("#pad .padCancel").tap();
  await page.locator("#pad").waitFor({ state: "hidden" });
  await commit(page, react, 0, "27");
  const committed = await cardAt(page, 0).locator("input.num").first().inputValue();
  assert.equal(committed, "27");
  // A simulated browser is evidence only for the active entry path.
  return { "PAT-IOS-001": { viewport: page.viewportSize(),
    controls: received.filter(Boolean).length, legacyForceScript: proof.path.script, committed } };
}

const scenarios = { install, standalone, smallScreen };
async function main() {
  for (const key of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(scenarios)) {
    assert(Object.hasOwn(scenarios, key), "unknown scenario");
    await run(key, scenarios[key], { install: key === "install",
      context: { userAgent: key === "install" ? android : iphone }, viewport: { width: 375, height: 667 } });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
