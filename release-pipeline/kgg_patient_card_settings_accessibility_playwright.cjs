const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const [source, destination] = process.argv.slice(2).map(value => path.resolve(value));
const plan = Buffer.from(JSON.stringify({ i: 'issue377-synthetic', t: 'KGG Testplan', v: 1, d: 6,
  e: [['Beinpresse', 2, 'B', 'kg', 'Wdh', '40', '10']] })).toString('base64url');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const server = http.createServer((req, res) => {
  const route = new URL(req.url, 'http://127.0.0.1').pathname;
  const name = route === '/' ? 'index.html' : route.slice(1);
  if (!/^(?:vendor\/|patient-react-dist\/)?[\w.-]+$/.test(name)) return res.writeHead(404).end();
  const file = path.join(source, name);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
  const contentType = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css' }[path.extname(file)];
  res.writeHead(200, { 'Content-Type': (contentType || 'application/octet-stream') + '; charset=utf-8',
    'Cache-Control': 'no-store' }).end(fs.readFileSync(file));
});

async function runViewport(browser, origin, viewport, prefix) {
  const context = await browser.newContext({ viewport, isMobile: viewport.width <= 430,
    hasTouch: true, locale: 'de-DE', serviceWorkers: 'block' });
  try {
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await context.addInitScript(() => { localStorage.kggInstallAsked = '1'; });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const sourceResponse = page.waitForResponse(response => /\/patient-card-settings\.js[?]/.test(response.url()));
    await page.goto(`${origin}/?plan=${encodeURIComponent('KGGH2:' + plan)}`);
    const delivered = await sourceResponse;
    assert.equal(delivered.status(), 200);
    const servedSha256 = hash(await delivered.body());
    assert.equal(servedSha256, hash(fs.readFileSync(path.join(source, 'patient-card-settings.js'))));
    const card = page.locator('#list .ex').first();
    await page.waitForFunction(() => document.body.classList.contains('kggAlwaysCollapsed'));
    await card.locator('h3').tap();
    const button = card.locator('button.kggCardDots');
    await button.waitFor({ state: 'visible' });
    const initialName = prefix ? `${prefix}-initial.png` : 'initial.png';
    const afterName = prefix ? `${prefix}-post-tap.png` : 'post-tap.png';
    const initial = await page.screenshot({ path: path.join(destination, initialName), animations: 'disabled' });
    const label = await button.getAttribute('title');
    const zeroOrOne = await card.getByRole('button', { name: label, exact: true }).count();
    assert.equal(label, 'Übung anpassen');
    // Use the same real tap for both variants, including the unlabelled baseline.
    await button.tap();
    await page.locator('#kggSettingsSheet').waitFor({ state: 'visible' });
    const after = await page.screenshot({ path: path.join(destination, afterName), animations: 'disabled' });
    assert.notEqual(hash(initial), hash(after));
    return {
      servedSha256,
      label,
      matchedButtons: zeroOrOne,
      settingsSheetVisibleAfterTap: true,
      screenshots: { initial: hash(initial), postTap: hash(after) },
    };
  } finally {
    await context.close();
  }
}

async function main() {
  fs.mkdirSync(destination, { recursive: true });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const mobile = await runViewport(browser, origin, { width: 390, height: 844 }, '');
    const tablet = await runViewport(browser, origin, { width: 768, height: 1024 }, 'tablet');
    assert.equal(mobile.servedSha256, tablet.servedSha256);
    assert.equal(mobile.matchedButtons, tablet.matchedButtons);
    const result = {
      status: mobile.matchedButtons === 1 && tablet.matchedButtons === 1 ? 'PASS' : 'FAIL',
      expectedAccessibleName: mobile.label,
      matchedButtons: mobile.matchedButtons,
      settingsSheetVisibleAfterTap: mobile.settingsSheetVisibleAfterTap && tablet.settingsSheetVisibleAfterTap,
      servedSha256: mobile.servedSha256,
      viewports: { mobile: '390x844', tablet: '768x1024' },
      screenshotSha256: mobile.screenshots,
      tabletScreenshotSha256: tablet.screenshots,
    };
    fs.writeFileSync(path.join(destination, 'result.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result));
    assert.equal(mobile.matchedButtons, 1, 'The settings button must have the localized accessible name on mobile.');
    assert.equal(tablet.matchedButtons, 1, 'The settings button must have the localized accessible name on tablet.');
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
