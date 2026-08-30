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
await page.waitForSelector('#brand', { timeout: 5000 });
await shot('1-company');

// --- any brand at all, not just a telecoms provider
await page.fill('#brand', 'Currys');
await page.dispatchEvent('#brand', 'change');
await page.fill('#summary', 'My oven arrived broken and three replacement deliveries were cancelled on the day.');
await page.dispatchEvent('#summary', 'change');
console.log('unmatched brand notice:', (await page.locator('.notice.quiet p').first().textContent()).trim().slice(0, 70));

// a scheme member is recognised and adds the regulated layer
await page.fill('#brand', 'BT');
await page.dispatchEvent('#brand', 'change');
console.log('matched brand notice:', (await page.locator('.notice.accent strong').textContent()));
await shot('2-company-matched');

await page.click('[data-go="time"]');
await page.waitForSelector('#addEvent');
const calls = [['2026-05-11', 45, 'Held 25 minutes, then cut off'], ['2026-05-14', 70, 'Promised a callback that never came'], ['2026-05-19', 35, 'Explained the whole thing again']];
for (let i = 0; i < calls.length; i++) {
  await page.click('#addEvent');
  await page.fill(`[data-ev-date="${i}"]`, calls[i][0]); await page.dispatchEvent(`[data-ev-date="${i}"]`, 'change');
  await page.fill(`[data-ev-min="${i}"]`, String(calls[i][1])); await page.dispatchEvent(`[data-ev-min="${i}"]`, 'change');
  await page.fill(`[data-ev-desc="${i}"]`, calls[i][2]);
}
await page.waitForSelector('.tally');
console.log('time tally:', (await page.locator('.tally').textContent()).replace(/\s+/g, ' ').trim());
await shot('3-time');

await page.click('[data-go="extras"]');
await page.waitForSelector('#addCost');
await page.click('#addCost');
await page.fill('[data-cost-desc="0"]', 'Mobile data while the broadband was down');
await page.fill('[data-cost-amt="0"]', '18.50'); await page.dispatchEvent('[data-cost-amt="0"]', 'change');
await page.fill('#refs', 'BT-4471209'); await page.dispatchEvent('#refs', 'change');
// the regulated layer, because BT is in the scheme
await page.check('[data-reg="lossOfService"]');
await page.check('input[name="totalLoss"][value="yes"]');
await page.fill('#faultReportedDate', '2026-05-11'); await page.dispatchEvent('#faultReportedDate', 'change');
await page.fill('#serviceRestoredDate', '2026-05-15'); await page.dispatchEvent('#serviceRestoredDate', 'change');
await page.check('input[name="accountType"][value="residential"]');
await shot('4-extras');

await page.click('[data-go="figure"]');
await page.waitForSelector('input[name="rate"]');
await page.check('input[name="rate"][value="2500"]');
await page.waitForSelector('.total-figure');
console.log('grand total:', await page.locator('.total-figure').textContent());
console.log('split note:', await page.locator('.total-split').textContent());
for (const part of await page.locator('.part').all()) {
  const h = await part.locator('h3').textContent();
  const t = await part.locator('.part-total').textContent().catch(() => '—');
  console.log(`  part: ${h} = ${t}`);
}
await shot('5-figure');

await page.click('[data-go="documents"]');
await page.waitForSelector('#emailBody');
await page.fill('#senderName', 'A. Customer'); await page.dispatchEvent('#senderName', 'change');
await page.fill('#senderEmail', 'a.customer@example.com'); await page.dispatchEvent('#senderEmail', 'change');
await page.waitForTimeout(150);
console.log('--- EMAIL ---');
console.log(await page.locator('#emailBody').textContent());
await shot('6-email');

await page.click('[data-tab="invoice"]');
await page.waitForSelector('.invoice');
console.log('--- INVOICE SECTIONS ---');
for (const s of await page.locator('.inv-section').all()) {
  console.log(' ', (await s.locator('h4').textContent()), '=', (await s.locator('.inv-section-head span').textContent()));
  console.log('    standing:', (await s.locator('.inv-standing').textContent()).slice(0, 90));
}
console.log('invoice total:', await page.locator('.inv-total strong').textContent());
await shot('7-invoice');

console.log('tabs available:', await page.locator('.tab').allTextContents());

await page.click('[data-go="clock"]');
await page.waitForSelector('#letterSentDate');
await page.fill('#letterSentDate', '2026-06-01');
await page.click('#startClock');
await page.waitForSelector('.timeline');
await page.check('#deadlock');
await page.waitForSelector('#summaryText');
await shot('8-clock');

console.log('\nPAGE ERRORS:', errors.length ? errors : 'none');
await browser.close();
server.close();
