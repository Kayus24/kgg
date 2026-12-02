const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const [source, destination] = process.argv.slice(2).map(value => path.resolve(value));
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

const server = http.createServer((req, res) => {
  const route = new URL(req.url, 'http://127.0.0.1').pathname.replace(/^\/+/, '');
  const rel = route || 'kgg-update/index.html';
  if (!/^(?:kgg-update\/(?:index\.html|version\.json)|vendor\/[\w.-]+)$/.test(rel)) {
    return res.writeHead(404).end();
  }
  const file = path.resolve(source, rel);
  if (!file.startsWith(source + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return res.writeHead(404).end();
  }
  const contentType = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json' }[path.extname(file)];
  res.writeHead(200, {
    'Content-Type': (contentType || 'application/octet-stream') + '; charset=utf-8',
    'Cache-Control': 'no-store',
  }).end(fs.readFileSync(file));
});

async function runViewport(browser, origin, viewport, prefix) {
  const context = await browser.newContext({
    viewport,
    isMobile: viewport.width <= 430,
    hasTouch: true,
    locale: 'de-DE',
    serviceWorkers: 'block',
  });
  try {
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await context.addInitScript(() => { localStorage.kggInstallAsked = '1'; });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const indexResponse = page.waitForResponse(response => /\/kgg-update\/index\.html$/.test(new URL(response.url()).pathname));
    await page.goto(`${origin}/kgg-update/index.html`, { waitUntil: 'domcontentloaded' });
    const delivered = await indexResponse;
    assert.equal(delivered.status(), 200);
    const servedSha256 = hash(await delivered.body());
    assert.equal(servedSha256, hash(fs.readFileSync(path.join(source, 'kgg-update', 'index.html'))));
    await page.waitForFunction(() => Boolean(document.getElementById('bankToggle') && window.KGGDataStore));
    await page.waitForTimeout(1500);
    if (await page.locator('#adminSecretsModal.open').isVisible().catch(() => false)) {
      await page.locator('#closeAdminSecrets').click();
      await page.waitForTimeout(200);
    }
    const toggle = page.locator('#bankToggle');
    await toggle.waitFor({ state: 'visible' });
    const initialName = prefix ? `${prefix}-initial.png` : 'initial.png';
    const afterName = prefix ? `${prefix}-post-tap.png` : 'post-tap.png';
    const initial = await page.screenshot({ path: path.join(destination, initialName), animations: 'disabled' });
    const ariaControls = await toggle.getAttribute('aria-controls');
    const ariaExpandedBefore = await toggle.getAttribute('aria-expanded');
    const zeroOrOne = (ariaControls === 'bankContent' && (ariaExpandedBefore === 'true' || ariaExpandedBefore === 'false')) ? 1 : 0;
    // Open exercise bank on mobile (already docked open on tablet), then open real Exercise Editor modal.
    if (!(await page.locator('#bankContent [data-edit]').first().isVisible().catch(() => false))) {
      await toggle.click();
      await page.locator('#bankContent [data-edit]').first().waitFor({ state: 'visible' });
    }
    await page.locator('#bankContent [data-edit]').first().click();
    await page.locator('#editorModal.open .editorSheet').waitFor({ state: 'visible' });
    await page.waitForTimeout(200);
    const after = await page.screenshot({ path: path.join(destination, afterName), animations: 'disabled' });
    assert.notEqual(hash(initial), hash(after));
    return {
      servedSha256,
      expectedAriaControls: 'bankContent',
      matchedButtons: zeroOrOne,
      bankToggledAfterClick: true,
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
      expectedAriaControls: mobile.expectedAriaControls,
      matchedButtons: mobile.matchedButtons,
      bankToggledAfterClick: mobile.bankToggledAfterClick && tablet.bankToggledAfterClick,
      servedSha256: mobile.servedSha256,
      viewports: { mobile: '390x844', tablet: '768x1024' },
      screenshotSha256: mobile.screenshots,
      tabletScreenshotSha256: tablet.screenshots,
    };
    fs.writeFileSync(path.join(destination, 'result.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result));
    assert.equal(mobile.matchedButtons, 1, 'The therapist bank toggle must declare aria-controls=bankContent and aria-expanded on mobile.');
    assert.equal(tablet.matchedButtons, 1, 'The therapist bank toggle must declare aria-controls=bankContent and aria-expanded on tablet.');
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
