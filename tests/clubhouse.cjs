// Use the same Chrome and NODE_PATH as the synthetic BBS suite.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const origin = 'https://clubhouse.test';
const assets = ['/clubhouse.html', '/assets/css/clubhouse.css', '/favicon.ico',
  '/images/charlestonhackslogo.svg', '/images/clubhouse-harbor.svg'];
const home = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
for (const target of ['href="/clubhouse.html"', 'href="/bbs.html"', 'id="events-section"']) {
  assert.ok(home.includes(target), target);
}

async function visit(browser, width, javaScriptEnabled = true) {
  const state = { cookies: [], origins: width === 768 ? [{
    origin, localStorage: [{ name: 'cached-bbs', value: 'PRIVATE_FIXTURE' }]
  }] : [] };
  const context = await browser.newContext({
    viewport: { width, height: 844 }, javaScriptEnabled,
    serviceWorkers: 'block', storageState: state
  });
  const page = await context.newPage();
  const errors = [];
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', route => {
    const request = route.request();
    const file = assets.find(asset => origin + asset === request.url());
    if (!file || request.method() !== 'GET') {
      errors.push(request.url());
      return route.abort();
    }
    return route.fulfill({ path: path.join(root, file) });
  });
  await page.goto(origin + '/clubhouse.html');
  assert.equal(await page.locator('script, form, iframe, input, [contenteditable]').count(), 0);
  assert.doesNotMatch(await page.content(), /PRIVATE_FIXTURE/);
  assert.deepEqual(await page.locator('main a').evaluateAll(links => links.map(a => a.getAttribute('href'))),
    ['/#events-section', '/harborhack-2026/', '/bbs.html', 'https://deckerd451.github.io/innovation-engine/', '/bbs.html']);
  const cards = await page.locator('article').allTextContents();
  assert.match(cards[0], /Members only.*active community profile/s);
  assert.match(cards[1], /Sign in.*Projects/s);
  assert.match(cards[2], /No sign-in needed.*Zork.*\/exit/s);
  const previews = process.env.CLUBHOUSE_PREVIEW_DIR;
  if (previews && javaScriptEnabled && [390, 1440].includes(width)) {
    await page.screenshot({ path: path.join(previews, width + '.png'), fullPage: true });
  }
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'skip');
  await page.keyboard.press('Enter');
  assert.equal(new URL(page.url()).hash, '#welcome');
  await page.locator('summary').focus();
  await page.keyboard.press('Enter');
  assert.ok(await page.locator('details p').isVisible());
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('a, article, summary, h1, p')]
    .filter(el => el.getBoundingClientRect().right > innerWidth + 1 ||
      el.getBoundingClientRect().left < -1 || el.scrollWidth > el.clientWidth + 1)
    .map(el => el.textContent.trim())), []);
  assert.deepEqual(await context.storageState(), state);
  assert.deepEqual(errors, []);
  if (javaScriptEnabled) {
    // Inject the audit only after checking the untouched page.
    await page.evaluate(fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'));
    const failures = await page.evaluate(async () => (await axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa'] }
    })).violations.map(v => [v.id, v.nodes.map(n => n.target)]));
    assert.deepEqual(failures, []);
  }
  await context.close();
  console.log('PASS', width, javaScriptEnabled ? 'with axe' : 'without JavaScript');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    for (const width of [320, 390, 768, 841, 1024, 1440]) await visit(browser, width);
    await visit(browser, 390, false);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
