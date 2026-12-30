"use strict";

const assert = require("node:assert/strict");
const { run, openCard, tap, cardAt } = require("./kgg_patient_pair_browser.cjs");

const transfers = (page, react) => page.locator(react ?
  ".kgg-react-numpad-transfer__button:visible" :
  "#kggPadTransfer > button:not(.kggTransferGhost):visible");
const set = (card, index) => card.locator(":scope > .set").nth(index);
const hidePad = page => page.locator("#pad").waitFor({ state: "hidden" });
async function accept(page, react, label) {
  const button = transfers(page, react).filter({ hasText: new RegExp("^" + label + "$") });
  await button.click();
}
async function focusColor(page, react) {
  const ring = page.locator("#list .kggCompactSourceRing.kggActive");
  const field = page.locator(react ? ".kgg-react-numpad-pair__button[data-pressed]" : "#kggPadPair .kggPairIndicator");
  const border = async loc => {
    await loc.waitFor({ state: "visible" });
    return loc.evaluate(el => {
      const css = getComputedStyle(el);
      return parseFloat(css.borderTopWidth) > 0 && css.visibility === "visible" ? css.borderTopColor : "";
    });
  };
  const color = await border(ring);
  assert.match(color, /^rgb\(/, "missing focus border");
  assert.equal(await border(field), color, "focus colors must agree");
  return color;
}
async function colors(row, entered) {
  const input = row.locator("input.num").first();
  const number = await input.evaluate((el, actual) =>
    getComputedStyle(el, actual ? null : "::placeholder").color, entered);
  const unit = await row.locator('.kggCompactUnit[data-kgg-key="a"]').evaluate(el => getComputedStyle(el).color);
  assert.equal(number, unit, "number and unit must have the same emphasis");
  assert.equal(number, entered ? "rgb(0, 0, 0)" : "rgb(203, 213, 225)");
  return number;
}

async function settled(card) {
  // Geometry sampled while the opening scale transition is running is unstable.
  await card.page().waitForFunction(el => !el.getAnimations().some(animation =>
    animation.playState === "running" && animation.effect.getKeyframes().some(k => k.transform)),
    await card.elementHandle());
}

async function measureCard(card) {
  await settled(card);
  const result = await card.evaluate(el => {
    const rect = node => {
      const { left, top, right, bottom, height } = node.getBoundingClientRect();
      return { left, top, right, bottom, height };
    };
    const sets = [...el.querySelectorAll(":scope > .set")].map(rect);
    const pain = rect(el.querySelector(".kggPainVerticalToggle"));
    return { card: rect(el), minHeight: getComputedStyle(el).minHeight, sets, pain };
  });
  const { card: box, sets, pain } = result;
  assert.equal(sets.length, 4);
  assert(["0px", "auto"].includes(result.minHeight), "fixed card minimum");
  assert(pain.height >= 40 && pain.right <= box.right && pain.left > (box.left + box.right) / 2);
  assert(box.bottom - pain.bottom >= 0 && box.bottom - pain.bottom < 24, "pain must be at the lower right");
  for (const [i, row] of sets.entries()) {
    assert(row.height > 0 && row.top >= box.top && row.bottom <= pain.top + 0.5);
    assert(row.left >= box.left && row.right <= box.right);
    for (const other of sets.slice(i + 1)) {
      assert(row.right <= other.left || other.right <= row.left ||
        row.bottom <= other.top || other.bottom <= row.top, "set overlap");
    }
  }
  return result;
}

async function values({ load, page, react, proof, shot }) {
  const note = "Kurzer Hinweis aus dem Testplan.";
  await load({ i: "synthetic-pair-values", t: "Wertevergleich", v: 1, d: 6, e: [
    ["Vier Sätze", 4, "B", "kg", "Wdh", "", "", { patientNote: note }],
    ["Zeit", 1, "B", "keine", "Sek.", "", "", { patientNote: "exercise" }],
    ["Seiten", 2, "LR", "kg", "Wdh"],
  ] });
  // Only training history is seeded. The current training starts empty.
  await page.evaluate(() => {
    const prior = (day, ex, n, side, a, b) => {
      if (a) v[k(ex, n, side, "a", day)] = a;
      v[k(ex, n, side, "b", day)] = b;
    };
    prior(1, 0, 1, "B", "6", "5");
    prior(2, 0, 1, "B", "15", "12");
    prior(2, 0, 2, "B", "20", "10");
    prior(2, 0, 3, "B", "25", "9");
    prior(2, 0, 4, "B", "30", "8");
    prior(2, 1, 1, "B", "", "45");
    prior(1, 2, 2, "L", "41", "7");
    prior(2, 2, 1, "L", "11", "8");
    prior(2, 2, 1, "R", "13", "9");
    prior(2, 2, 2, "L", "22", "16");
    prior(2, 2, 2, "R", "24", "18");
    d = 3; done = [1, 2]; save(); render();
  });
  await page.waitForFunction(() => document.querySelector("#list .ex input.num")?.placeholder === "15");
  const pair = await openCard(page, 0);
  const detail = pair.locator(".kggExtraInfo");
  await detail.waitFor({ state: "visible" });
  const displayedNote = await detail.innerText();
  assert.equal(displayedNote, note);
  assert.equal(await cardAt(page, 1).locator(".kggExtraInfo").count(), 0, "internal marker was displayed");
  const row = set(pair, 0), fields = row.locator("input.num");
  proof.before = await measureCard(pair);
  await shot("empty");
  assert.deepEqual(await fields.evaluateAll(nodes => nodes.map(n => [n.value, n.placeholder])), [["", "15"], ["", "12"]]);
  const grey = await colors(row, false);
  await tap(fields.first(), react);
  const normal = await focusColor(page, react);
  await shot("focus");
  await accept(page, react, "15 kg");
  await page.waitForFunction(() => document.querySelector("#list .ex input.num")?.value === "15");
  assert(await page.locator("#pad").isVisible(), "half-complete pair closed");
  assert.equal(await fields.nth(1).inputValue(), "");
  const black = await colors(row, true);
  await accept(page, react, "12 Wdh");
  await hidePad(page);
  assert.equal(await fields.nth(1).inputValue(), "12");
  for (let i = 1; i < 4; i++) {
    await tap(set(pair, i).locator("input.num").first(), react);
    await accept(page, react, "Übernehmen");
    await hidePad(page);
  }
  const filled = await pair.locator("input.num").evaluateAll(nodes => nodes.map(n => n.value));
  assert.deepEqual(filled, ["15", "12", "20", "10", "25", "9", "30", "8"]);
  proof.after = await measureCard(pair);
  assert(Math.abs(proof.before.card.height - proof.after.card.height) < 2, "unexpected height change after entry");
  await shot("filled");
  const timer = await openCard(page, 1);
  const seconds = timer.locator("input.num:visible");
  assert.equal(await seconds.count(), 1);
  await tap(seconds, react);
  await accept(page, react, "45 Sek\\.");
  await hidePad(page);
  const secondsValue = await seconds.inputValue();
  assert.equal(secondsValue, "45");
  const sides = await openCard(page, 2);
  const left = sides.locator(".kggSideL").nth(1).locator("input.num");
  const right = sides.locator(".kggSideR").nth(1).locator("input.num");
  await tap(left.first(), react);
  const side = await focusColor(page, react);
  await accept(page, react, "Übernehmen");
  await hidePad(page);
  assert.deepEqual(await left.evaluateAll(nodes => nodes.map(n => n.value)), ["22", "16"]);
  assert.deepEqual(await right.evaluateAll(nodes => nodes.map(n => n.value)), ["", ""]);
  await tap(right.first(), react);
  await accept(page, react, "Übernehmen");
  await hidePad(page);
  const saved = await page.evaluate(() => ["L", "R"].map(side =>
    ["a", "b"].map(field => v[k(2, 2, side, field, 3)])));
  assert.deepEqual(saved, [["22", "16"], ["24", "18"]]);
  const compact = await pair.locator(".kggCompactTapProxy").count();
  assert(compact >= 8);
  return { "PAT-UI-007": { sets: proof.before.sets.length, compact }, "PAT-UNIT-004": { grey, black },
    "PAT-UNIT-005": { normal, side }, "PAT-PREV-005": filled, "PAT-PREV-006": secondsValue,
    "PAT-PREV-008": saved, "PAT-EXTRA-001": displayedNote };
}

async function interaction({ load, page, react, shot, proof }) {
  await load({ i: "synthetic-pair-interaction", t: "Bedienung", v: 1, d: 6,
    e: [["Bedienprobe", 1, "B", "kg", "Wdh"]] });
  const card = await openCard(page, 0);
  const trigger = card.locator(".kggPainVerticalToggle");
  await trigger.tap();
  const modal = page.locator("#kggPainModal");
  const slider = modal.locator(".kggPainVerticalStage");
  const row = value => modal.locator('[data-kgg-pain-value="' + value + '"]');
  await row(2).tap();
  const read = async value => {
    await page.waitForFunction(n => document.querySelector("#kggPainModal .kggPainVerticalStage")
      ?.getAttribute("aria-valuenow") === String(n), value);
    const label = await card.locator(".kggPainVerticalCurrent").innerText();
    assert.equal(label, value + "/10");
    return { selected: await slider.getAttribute("aria-valuenow"), label };
  };
  const tapped = await read(2);
  const from = await row(2).boundingBox(), to = await row(7).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  try {
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    assert.equal(await slider.getAttribute("aria-valuenow"), "7");
    assert.equal(await card.locator(".kggPainVerticalCurrent").innerText(), "2/10", "drag is a draft");
  } finally { await page.mouse.up(); }
  const dragged = await read(7);
  await slider.press("ArrowDown");
  assert.equal(await slider.getAttribute("aria-valuenow"), "6");
  assert.equal(await card.locator(".kggPainVerticalCurrent").innerText(), "7/10");
  await page.keyboard.press("Enter");
  const keyboard = await read(6);
  await shot("pain");
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "hidden" });
  await tap(card.locator("input.num").first(), react);
  await page.locator("#pad .padActions .padCancel").click();
  await hidePad(page);
  assert.equal(await card.locator(".kggPainVerticalCurrent").innerText(), "6/10");
  proof.after = await card.locator(".kggPainCompactText").innerText();
  return { "PAT-INT-001": { tapped, dragged, keyboard, afterReopen: proof.after } };
}

async function literal({ load, page, react, shot }) {
  // Same inert, non-executable strings as the adaptive display contract.
  const units = ["<b>unit-test</b>", "Bob's load"];
  await load({ i: "synthetic-pair-units", t: "Einheiten", v: 1, d: 6,
    e: units.map((unit, i) => ["Einheit " + (i + 1), 1, "B", unit, "Wdh"]) });
  for (const [index, unit] of units.entries()) {
    const card = await openCard(page, index);
    const label = card.locator('.kggCompactUnit[data-kgg-key="a"]');
    assert.equal(await label.textContent(), unit);
    assert.equal(await label.locator("b").count(), 0);
    await tap(card.locator("input.num").first(), react);
    const pair = page.locator(react ? ".kgg-react-numpad-pair__button" : "#kggPadPair .kggPairField").first();
    assert((await pair.innerText()).includes(unit), "literal unit lost in the visible pad");
    assert.equal(await pair.locator("b").count(), 0);
    await shot("literal-" + index);
    await page.locator("#pad .padCancel").click();
    await hidePad(page);
  }
  return { "PAT-SEC-001": units };
}

async function large({ load, page, react, shot }) {
  await page.setViewportSize({ width: name === "widthNormal" ? 390 : 320, height: 844 });
  await load({ i: "synthetic-pair-large", t: "Große Schrift", v: 1, d: 6,
    e: [["Große Schrift", 2, "B", "kg", "Wdh"]] });
  await page.evaluate(() => { document.documentElement.style.fontSize = "18px"; });
  const card = await openCard(page, 0);
  await tap(card.locator("input.num").first(), react);
  await page.locator("#pad.kggPadLargeUi").waitFor({ state: "visible" });
  const pair = page.locator(react ? ".kgg-react-numpad-pair__button" : "#kggPadPair .kggPairField").first();
  assert((await pair.boundingBox()).height >= 84, "large mode must be visible");
  await shot("large");
  return { "PAT-UNIT-005": { large: await focusColor(page, react) } };
}

async function widthCheck({ load, page, react, shot, proof }) {
  const unit = "Theraband-Stufe";
  await load({ i: "synthetic-pair-width", t: "Platzbedarf", v: 1, d: 6,
    e: [["Lange Einheit", 2, "B", unit, "Wiederholungen"]] });
  await page.evaluate(() => {
    v[k(0, 1, "B", "a", 1)] = "123.5";
    v[k(0, 1, "B", "b", 1)] = "12";
    d = 2; done = [1]; save(); render();
  });
  await page.waitForFunction(() => document.querySelector("#list .ex input.num")?.placeholder === "123.5");
  const card = await openCard(page, 0), field = set(card, 0).locator("input.num").first();
  const measure = () => field.evaluate(el => {
    const unit = el.parentElement.querySelector('.kggCompactUnit[data-kgg-key="a"]');
    const css = getComputedStyle(el), style = getComputedStyle(unit), box = el.getBoundingClientRect();
    const context = document.createElement("canvas").getContext("2d");
    context.font = [css.fontWeight, css.fontSize, css.fontFamily].join(" ");
    const text = el.value || el.placeholder;
    // Input values are not DOM text nodes. Also measure a temporary text run
    // using the computed font and spacing, independently of Canvas support.
    const span = document.createElement("span");
    span.style.cssText = "position:fixed;visibility:hidden;white-space:pre;left:0;top:0;padding:0;border:0";
    for (const prop of ["font", "letterSpacing", "fontVariantNumeric", "fontKerning"]) span.style[prop] = css[prop];
    span.textContent = text;
    document.body.append(span);
    const range = document.createRange();
    range.selectNodeContents(span);
    const width = range.getBoundingClientRect().width;
    span.remove();
    const canvasWidth = context.measureText(text).width + (parseFloat(css.letterSpacing) || 0) * text.length;
    const start = box.left + parseFloat(css.borderLeftWidth) + parseFloat(css.paddingLeft);
    const end = box.right - parseFloat(css.borderRightWidth) - parseFloat(css.paddingRight);
    const textRight = css.textAlign === "center" ? (start + end + width) / 2 : start + width;
    const contentTop = box.top + parseFloat(css.borderTopWidth) + parseFloat(css.paddingTop);
    const contentBottom = box.bottom - parseFloat(css.borderBottomWidth) - parseFloat(css.paddingBottom);
    const textBottom = (contentTop + contentBottom + parseFloat(css.fontSize)) / 2;
    const unitBox = unit.getBoundingClientRect();
    return { gap: unitBox.left - textRight, below: unitBox.top - textBottom, textRight, width, canvasWidth, available: end - start,
      clipped: unit.scrollWidth > unit.clientWidth, overflow: style.overflow, ellipsis: style.textOverflow,
      title: unit.title, text: unit.textContent, align: css.textAlign, number: el.value || el.placeholder };
  });
  await settled(card);
  proof.before = await measure();
  await shot("prior");
  await tap(field, react);
  await accept(page, react, "Übernehmen");
  await hidePad(page);
  assert.equal(await field.inputValue(), "123.5");
  proof.after = await measure();
  await shot("value");
  for (const observed of [proof.before, proof.after]) {
    assert.equal(observed.number, "123.5");
    assert.equal(observed.text, unit);
    assert.equal(observed.title, unit);
    assert.equal(observed.align, "center");
    assert.equal(observed.overflow, "hidden");
    assert.equal(observed.ellipsis, "ellipsis");
    assert(observed.width <= observed.available + 0.5, "numeric value clipped");
  }
  return { "PAT-UNIT-006": { unit, separated: [proof.before, proof.after].every(x => x.gap >= 0 || x.below >= 0) } };
}

// Normal phone width with usual units: the long-unit fallback must not change the
// familiar layout. (A long unit like "Theraband-Stufe" also overlaps at 390 px and
// therefore moves below there as well.)
async function widthNormal({ load, page, react, proof }) {
  await load({ i: "synthetic-pair-width", t: "Platzbedarf", v: 1, d: 6,
    e: [["Normale Einheit", 2, "B", "kg", "Wdh"]] });
  await page.evaluate(() => {
    v[k(0, 1, "B", "a", 1)] = "123.5";
    v[k(0, 1, "B", "b", 1)] = "12";
    d = 2; done = [1]; save(); render();
  });
  const card = await openCard(page, 0);
  await settled(card);
  await page.waitForTimeout(150);
  proof.below = await card.locator(".kggCompactUnit.kggUnitBelow").count();
  proof.units = await card.locator(".set .kggCompactUnit").count();
  return { "PAT-UNIT-006-normal": { unchanged: proof.units > 0 && proof.below === 0 } };
}

const checks = { values, interaction, literal, large, widthCheck, widthNormal };
async function main() {
  const cases = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(checks);
  for (const name of cases) {
    assert(Object.hasOwn(checks, name), "unknown scenario");
    await run(name, checks[name], {
      viewport: { width: name === "widthNormal" ? 390 : 320, height: 800 },
      verify: name === "widthNormal" ? pair => {
        for (const mode of Object.values(pair)) {
          assert(mode.comparison["PAT-UNIT-006-normal"].unchanged, "normal phone layout changed");
        }
      } : name !== "widthCheck" ? undefined : pair => {
        for (const mode of Object.values(pair)) {
          assert(mode.comparison["PAT-UNIT-006"].separated, "long unit overlaps the number");
        }
      },
    });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
