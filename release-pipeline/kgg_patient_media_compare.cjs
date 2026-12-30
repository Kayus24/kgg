"use strict";

const assert = require("node:assert/strict");
const { run, openCard, tap, cardAt } = require("./kgg_patient_pair_browser.cjs");

// Independent expectations for the ten cases in the source register. The
// exercise artwork itself is not part of this test. Each requested URL receives
// a different local image so swapped or duplicated frames also fail at the DOM.
const cases = [
  ["Beinpresse", "Leg Press", "RepDB", "leg-press"],
  ["Rudern sitzend", "Seated Cable Row", "RepDB", "seated-cable-row"],
  ["Brustpresse Maschine", "Machine Chest Press", "RepDB", "chest-press-machine"],
  ["Schulterdrücken", "Machine Shoulder Press", "Workout Guide", "machine-shoulder-press"],
  ["Latzug", "Lat Pulldown", "Workout Guide", "lat-pulldown"],
  ["Beinbeuger sitzend", "Seated Leg Curl", "Workout Guide", "seated-leg-curl"],
  ["Plank", "Unterarmstütz", "Workout Guide", "plank"],
  ["Rückenstrecker", "Back Extension", "Workout Guide", "back-extension"],
  ["Beinschwünge", "Leg Swings", "Workout Guide", "leg-swings-stretch"],
  ["Seitstütz mit Hüftsenken", "Side Plank Hip Dips", "Everkinetic", "0113-tension"],
];
const urls = cases.map(([, , src, slug]) => {
  if (src === "RepDB") return ["start", "peak"].map(phase =>
    "https://exercise-dataset.com/images/flat/" + slug + "-" + phase + ".webp");
  const raw = "https://raw.githubusercontent.com/";
  if (src === "Everkinetic") return [raw +
    "everkinetic/data/446bb9a3d0c3beb6b84f7c9d77dfc8af707a2ab6/dist/svg/" + slug + ".svg"];
  return [1, 2].map(n => raw +
    "bryllim/workout-guide/aac599224bb9780305239607ef98540b7e0ce389/packages/workout-guide/assets/" +
    slug + "/frame-" + n + ".svg");
});
const assets = urls.flat();
const imageWidth = url => 128 + assets.indexOf(url);

async function media(url, route, proof) {
  if (!assets.includes(url.href)) return false;
  const w = imageWidth(url.href);
  (proof.requests ??= []).push(url.href);
  const body = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="96">' +
    '<rect width="100%" height="100%" fill="#dceaf8"/><rect x="10" y="12" width="' + (w - 20) +
    '" height="72" fill="#204060"/><text x="50" y="53" fill="white">T' + w + '</text></svg>';
  await route.fulfill({ contentType: "image/svg+xml", body, headers: { "Access-Control-Allow-Origin": "*" } });
  return true;
}

async function compare({ page, load, shot, proof, react }) {
  const unknown = "Synthetische Übung ohne Quelle";
  const names = [...cases.map(row => row[0]), unknown];
  await load({ i: "synthetic-pair-media", t: "Medienzuordnung", v: 1, d: 6,
    e: names.map(name => [name, 1, "B", "kg", "Wdh"]) });
  const first = await openCard(page, 0);
  await tap(first.locator("input.num").first(), react);
  await page.locator("#pad .padCancel").click();
  proof.cards = [];
  proof.aliases = [];
  proof.credits = [];
  for (const [index, [name, alias, source]] of cases.entries()) {
    const card = await openCard(page, index);
    const [items, byAlias] = await page.evaluate(names =>
      names.map(name => window.KGGExerciseMediaSources.lookup(name)), [name, alias]);
    assert.deepEqual(byAlias, items, "alias " + alias);
    proof.aliases.push([alias, byAlias.map(row => row.id)]);
    assert.deepEqual(items.map(item => item.src), urls[index]);
    assert.deepEqual(items.map(item => item.position), source === "Everkinetic" ? ["main"] : ["start", "peak"]);
    const pictures = card.locator(".kggMediaBox.ready img");
    await pictures.nth(items.length - 1).waitFor({ state: "visible", timeout: 12000 });
    await pictures.evaluateAll(nodes => Promise.all(nodes.map(img => img.decode())));
    assert.equal(await card.locator(".kggMediaBox").count(), items.length, "extra media slot for " + name);
    const result = [];
    for (const [i, item] of items.entries()) {
      const box = card.locator(".kggMediaBox").nth(i);
      const meta = item.sourceMeta;
      assert.equal(meta.source, source);
      assert.match(meta.checkedAt, /^\d{4}-\d\d-\d\d$/);
      assert.equal(meta.license, source === "RepDB" ?
        "RepDB Free Tier v1.0 · attribution required" : "CC BY-SA 4.0");
      assert(meta.credit.includes(source));
      assert.equal(await box.getAttribute("data-kgg-media-source"), source);
      assert.equal(await box.getAttribute("data-kgg-media-id"), item.id);
      const img = box.locator("img");
      assert(await img.isVisible());
      assert.equal(await img.evaluate(node => node.naturalWidth), imageWidth(urls[index][i]), "frame order for " + name);
      for (const [j, [text, url]] of [[meta.credit, meta.url], [meta.license, meta.licenseUrl]].entries()) {
        const link = box.locator("small a").nth(j);
        assert(await link.isVisible(), "missing visible credit or license for " + name);
        const actual = [await link.innerText(), await link.getAttribute("href")];
        assert.deepEqual(actual, [text, url]);
        proof.credits.push(actual);
        assert.equal(new URL(url).protocol, "https:");
      }
      result.push([source, item.position, item.id, meta.credit, meta.license]);
    }
    proof.cards.push(result);
    if ([0, 3, 9].includes(index)) await shot("source-" + index);
  }
  await openCard(page, cases.length);
  assert.deepEqual(await page.evaluate(name => window.KGGExerciseMediaSources.lookup(name), unknown), []);
  const missing = await cardAt(page, cases.length).locator(".kggMediaBox, .kggMediaThumb").count();
  assert.equal(missing, 0);
  assert.deepEqual([...new Set(proof.requests)].sort(), assets.slice().sort(), "missing mapped asset");
  return { "PAT-MEDIA-001": { aliases: proof.aliases, unknownFrames: missing },
    "PAT-MEDIA-002": proof.cards.slice(0, 3), "PAT-MEDIA-003": proof.cards.slice(3, 9),
    "PAT-MEDIA-004": proof.cards[9], "PAT-MEDIA-005": proof.cards.map(row => row.map(f => f[1])),
    "PAT-MEDIA-007": [...new Set(proof.requests)].sort(), "PAT-MEDIA-010": proof.credits };
}
run("media", compare, { media }).catch(error => { console.error(error); process.exitCode = 1; });
