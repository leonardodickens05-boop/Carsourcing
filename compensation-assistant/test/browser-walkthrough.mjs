import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

// Walks the whole wizard in a real browser and prints what a user would see.
// Not part of `npm test` (it needs a browser); run it with `npm run test:browser`.
const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const types = { '.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.json':'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end('nope'); }
  res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'text/plain' });
  res.end(fs.readFileSync(file));
});
await new Promise(r => server.listen(4321, r));

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}
);
const page = await browser.newPage({ viewport: { width: 900, height: 1100 } });
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

const SHOTS = process.env.SHOT_DIR ?? '';
const shot = (n) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: true }) : Promise.resolve());
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

await page.goto('http://localhost:4321/');
await page.waitForSelector('#provider', { timeout: 5000 });
await shot('1-start');

// --- AC2: non-member provider
await page.selectOption('#provider', '__other__');
console.log('AC2 non-member notice:', (await page.locator('.notice.warn strong').first().textContent()).slice(0, 60));

// --- AC3: business account
await page.selectOption('#provider', 'sky');
await page.check('input[name="accountType"][value="business"]');
console.log('AC3 business notice:', (await page.locator('.notice.warn strong').first().textContent()).slice(0, 60));
console.log('AC3 continue disabled:', await page.locator('.btn.primary').isDisabled());
await shot('2-business-refused');

// --- happy path
await page.check('input[name="accountType"][value="residential"]');
await page.click('[data-go="issue"]');
await page.waitForSelector('.tiles');
await page.check('[data-issue="lossOfService"]');
await page.check('[data-issue="missedAppointment"]');
await shot('3-issues');
await page.click('[data-go="details"]');

await page.waitForSelector('input[name="totalLoss"]');
await page.check('input[name="totalLoss"][value="yes"]');
await page.fill('#faultReportedDate', '2026-05-11');
await page.dispatchEvent('#faultReportedDate', 'change');
await page.fill('#serviceRestoredDate', '2026-05-15');
await page.dispatchEvent('#serviceRestoredDate', 'change');
await page.click('#addAppt');
await page.fill('[data-appt-date="0"]', '2026-05-13');
await page.dispatchEvent('[data-appt-date="0"]', 'change');
await page.fill('#refs', 'SKY-8871234, CR-99201');
await page.dispatchEvent('#refs', 'change');
await shot('4-details');

await page.click('[data-go="result"]');
await page.waitForSelector('.total-figure');
const total = await page.locator('.total-figure').textContent();
const lineCount = await page.locator('.lines li').count();
const rules = await page.locator('.line-rule code').allTextContents();
console.log('AC1 total:', total, '| lines:', lineCount, '| rules:', rules.join(','));
await shot('5-result');

await page.click('[data-go="letter"]');
await page.waitForSelector('#letterText');
await page.fill('#senderName', 'A. Customer');
await page.dispatchEvent('#senderName', 'change');
await page.waitForTimeout(200);
const letter = await page.locator('#letterText').textContent();
console.log('--- LETTER ---'); console.log(letter); console.log('--- words:', await page.locator('.letter-meta').textContent());
await shot('6-letter');

await page.click('[data-go="clock"]');
await page.waitForSelector('#letterSentDate');
await page.fill('#letterSentDate', '2026-06-01');
await page.click('#startClock');
await page.waitForSelector('.timeline');
await shot('7-clock');
await page.check('#deadlock');
await page.waitForSelector('#summaryText');
console.log('--- ESCALATION ---');
console.log((await page.locator('#summaryText').textContent()));
await shot('8-escalation');

console.log('\nPAGE ERRORS:', errors.length ? errors : 'none');
await browser.close();
server.close();
