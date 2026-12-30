"use strict";

// Scoped additions to the patient feature comparison. Both owners load the same
// bytes from an isolated loopback origin. No patient profiles or remote assets.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium, webkit } = require("playwright");

const QR = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js";
const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "tmp", "offen", "patient-compare");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".png": "image/png", ".webmanifest": "application/manifest+json", ".json": "application/json" };
const allowed = /^(?:(?:index|ios-start|update-recovery)\.html|(?:patient-[\w-]+|collapse-cards|numpad-ui-fix|manifest|service-worker)\.js|patient-react-dist\/kgg-patient-ui\.(?:css|js)|vendor\/(?:fflate|jsqr)-[\d.]+\.js|manifest\.json|manifest[\w-]*\.webmanifest|kgg-icon-[\w-]+\.png)$/;
const digest = data => crypto.createHash("sha256").update(data).digest("hex");
const token = plan => "KGGH2:" + Buffer.from(JSON.stringify(plan)).toString("base64url");
const cardAt = (page, index) => page.locator("#list .ex").nth(index);

function localQr(result) {
  const version = require("qrcode-generator/package.json").version;
  assert.equal(version, "1.4.4", "use the pinned offline QR library");
  const body = fs.readFileSync(require.resolve("qrcode-generator"));
  result.localQR = { version, sha256: digest(body) };
  return body;
}

function serve(result, options) {
  const { sources } = result;
  return http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (options.unreachable?.(url.pathname)) return res.destroy();
    const mount = options.mount?.(url.pathname) ?? { root: "", prefix: "/" };
    const name = url.pathname.slice(mount.prefix.length) || "index.html";
    if (!url.pathname.startsWith(mount.prefix)) return res.writeHead(404).end();
    // Playwright routing cannot intercept every service worker's own fetches.
    // Use the same pinned bytes on loopback for those tests only.
    if (options.sw && name === "pair-qr.js") {
      return res.writeHead(200, { "content-type": "text/javascript" }).end(localQr(result));
    }
    const filename = path.resolve(ROOT, mount.root, name);
    const deviceAsset = options.devicePackage && /^(?:kgg-dual-device-fixtures\.js|vendor\/qrcode-generator-1\.5\.2\.js)$/.test(name);
    if ((!allowed.test(name) && !deviceAsset) || !filename.startsWith(ROOT + path.sep) || !fs.existsSync(filename)) {
      (result.unavailable ??= []).push(name);
      return res.writeHead(404).end();
    }
    const source = path.relative(ROOT, filename).split(path.sep).join("/");
    const data = fs.readFileSync(filename);
    const hash = digest(data);
    if (sources[source] && sources[source] !== hash) return res.writeHead(409).end();
    sources[source] = hash;
    let body = options.serve?.(name, data, req, res) ?? data;
    if (options.sw && !options.devicePackage && (name === "index.html" || name === "service-worker.js")) {
      body = body.toString("utf8").replaceAll(QR, "./pair-qr.js");
      result.qrOnLoopback = true;
    }
    if (!res.writableEnded) res.writeHead(200, {
      "content-type": MIME[path.extname(name)], "cache-control": "no-store",
    }).end(body);
  });
}

async function owner(page, react, padOpen = false) {
  if (react) {
    await page.waitForFunction(() => document.body.classList.contains("kggReactNumpadHeaderV1") &&
      document.body.classList.contains("kggReactNumpadGridV1") &&
      document.querySelectorAll(".kgg-react-numpad-grid__key").length === 12);
  }
  const state = await page.evaluate(() => ["kggReactNumpadHeaderV1", "kggReactNumpadGridV1"]
    .map(name => document.body.classList.contains(name)));
  assert.deepEqual(state, [react, react], "NumPad renderer mismatch");
  if (padOpen) {
    await page.locator("#pad").waitFor({ state: "visible" });
    assert.equal(await page.locator(".kgg-react-numpad-grid__key:visible").count(), react ? 12 : 0);
    assert.equal(await page.locator("#pad .padGrid > button:visible").count(), react ? 0 : 12);
  }
}

async function openCard(page, index) {
  const card = cardAt(page, index);
  await page.waitForFunction(() => !window.__kggPadClosedAt || Date.now() - window.__kggPadClosedAt >= 475);
  if (!await card.evaluate(el => el.classList.contains("kggOpen"))) await card.locator("h3").click();
  await card.locator(":scope > .set").first().waitFor({ state: "visible" });
  assert(await card.evaluate(el => el.classList.contains("kggOpen")), "exercise did not open");
  return card;
}

async function tap(input, react) {
  const page = input.page();
  const index = await input.evaluate(el =>
    [...el.parentElement.querySelectorAll(".kggCompactTapProxy")].findIndex(x => x.__kggInput === el));
  assert(index >= 0, "missing compact input proxy");
  await input.locator("xpath=..").locator(".kggCompactTapProxy").nth(index).tap();
  await owner(page, react, true);
  assert(await input.evaluate(el => window.__kggPadDraftApi.getActive()?.input === el),
    "real compact tap must edit the intended field");
}

async function run(label, test, options = {}) {
  const engine = process.env.KGG_COMPARE_ENGINE || "chromium";
  assert(["webkit", "chromium"].includes(engine));
  assert(/^[a-zA-Z0-9]+$/.test(label));
  const folder = path.join(OUT, options.devicePackage ? "packages" : "verified", engine, label);
  fs.mkdirSync(folder, { recursive: true });
  const result = { label, engine, syntheticOnly: true, status: "INCOMPLETE", sources: {}, modes: {} };
  const scripts = [__filename, require.main.filename];
  if (options.sw && !options.devicePackage) {
    scripts.push(path.join(__dirname, "kgg_patient_pair_preview.py"),
      path.join(__dirname, "kgg_patient_gpt_write_gate.py"));
  }
  for (const script of scripts) {
    const name = path.relative(ROOT, script).split(path.sep).join("/");
    result.sources[name] = digest(fs.readFileSync(script));
  }
  const save = () => fs.writeFileSync(path.join(folder, "result.json"), JSON.stringify(result, null, 2) + "\n");
  save();
  const server = serve(result, options);
  let browser;
  try {
    await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
    const base = "http://127.0.0.1:" + server.address().port + (options.prefix || "/");
    browser = await ({ chromium, webkit })[engine].launch({ headless: true });
    result.version = browser.version();
    for (const react of [false, true]) {
      const mode = react ? "react-grid" : "legacy";
      const proof = result.modes[mode] = { errors: [], blocked: [], observations: {} };
      const viewport = options.viewport || { width: 360, height: 800 };
      const ctx = await browser.newContext({ viewport, screen: viewport, hasTouch: true, isMobile: true,
        serviceWorkers: options.sw ? "allow" : "block", ...options.context });
      const page = await ctx.newPage();
      page.setDefaultTimeout(7500);
      page.on("pageerror", e => proof.errors.push(e.message));
      await ctx.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin === new URL(base).origin) return route.continue();
        if (url.href === QR) {
          return route.fulfill({ contentType: "text/javascript", body: localQr(result) });
        }
        if (options.media && await options.media(url, route, proof.observations)) return;
        proof.blocked.push(url.hostname);
        return route.abort("blockedbyclient");
      });
      const query = react ? "kggReactPad=1&kggReactGrid=1" : "kggReactPad=0&kggReactGrid=0";
      const shot = name => page.screenshot({ path: path.join(folder, mode + "-" + name + ".png") });
      const load = async (plan, extra = "") => {
        if (!options.install) await page.addInitScript(() => { localStorage.kggInstallAsked = "1"; });
        await page.goto(base + "?" + query + extra + "&plan=" + encodeURIComponent(token(plan)),
          { waitUntil: "networkidle" });
        await page.waitForFunction(n => document.body.classList.contains("kggAlwaysCollapsed") &&
          document.querySelectorAll("#list .ex[data-kgg-always-bound='1']").length === n, plan.e.length);
        await owner(page, react);
      };
      try {
        proof.comparison = await test({ page, ctx, base, query, react, load, shot, proof: proof.observations });
        assert.deepEqual(proof.errors, [], "unhandled page errors");
        assert.deepEqual(proof.blocked, [], "unexpected external requests");
        assert(proof.comparison && Object.keys(proof.comparison).length > 0, "empty comparison");
      } catch (error) {
        await shot("error").catch(() => {});
        throw error;
      } finally {
        await ctx.close();
        save();
      }
    }
    assert.deepEqual(result.modes["react-grid"].comparison, result.modes.legacy.comparison,
      label + " differs between the two renderers");
    for (const [name, hash] of Object.entries(result.sources)) {
      assert.equal(digest(fs.readFileSync(path.join(ROOT, name))), hash, name + " changed during comparison");
    }
    options.verify?.(result.modes);
    result.status = "PASS";
    console.log("PASS", engine, label, Object.keys(result.modes.legacy.comparison));
  } catch (error) {
    result.status = "FAIL";
    result.error = error.message;
    throw error;
  } finally {
    await browser?.close();
    await new Promise(ok => { server.close(ok); server.closeAllConnections(); });
    save();
  }
}

module.exports = { run, cardAt, openCard, tap, owner, token };
