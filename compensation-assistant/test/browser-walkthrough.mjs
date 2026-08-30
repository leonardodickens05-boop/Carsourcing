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
await page.fill('#brand', 'Currys');
await page.dispatchEvent('#brand', 'change');
await page.fill('#summary', 'Oven arrived broken; three replacement deliveries cancelled on the day.');
await page.dispatchEvent('#summary', 'change');
await page.click('[data-go="call"]');
await page.waitForSelector('#startCall');
console.log('start disabled before a rate is picked:', await page.locator('#startCall').isDisabled());
console.log('channels:', await page.locator('input[name="channel"]').evaluateAll(els => els.map(e => e.value)));

// email adapts the script
await page.check('input[name="channel"][value="email"]');
console.log('email opener:', (await page.locator('.script-say').first().textContent()).trim());
await page.check('input[name="channel"][value="phone"]');

await page.check('input[name="rate"][value="2500"]');
await page.waitForTimeout(100);
console.log('--- OPENING SCRIPT (phone, £25) ---');
for (const li of await page.locator('.script-say').allTextContents()) console.log('  ', li.trim());
console.log('start button:', await page.locator('#startCall').textContent());
await shot('1-before');

await page.click('#startCall');
await page.waitForSelector('#callClock');
await page.fill('#agentName', 'Dan');
await page.fill('#callRef', 'CUR-77120');
await page.check('#noticeGiven');
await page.check('#rateStated');
await page.waitForTimeout(100);
console.log('prompts:', await page.locator('.prompt strong').allTextContents());

await page.click('[data-prompt="hold_started"]');
await page.waitForTimeout(1200);
await page.click('[data-prompt="hold_started"]');
await page.click('[data-prompt="position_stated"]');
await page.click('[data-prompt="compensation_requested"]');
await page.waitForSelector('.ask-answer');
console.log('ask/answer shown:', (await page.locator('.ask-answer h3').textContent()));
await page.check('input[name="outcome"][value="agreed"]');
await page.waitForSelector('#agreedAmount');
await page.fill('#agreedAmount', '50.00');
await page.dispatchEvent('#agreedAmount', 'change');
await page.waitForTimeout(100);
console.log('after agreeing:', (await page.locator('.hint.good').textContent()).trim());
await shot('2-live-agreed');

await page.click('#endCall');
await page.waitForSelector('#startCall');
console.log('recorded:', (await page.locator('.call-row').first().textContent()).replace(/\s+/g,' ').trim());

await page.click('[data-go="time"]'); await page.waitForSelector('#addEvent');
await page.click('[data-go="extras"]'); await page.waitForSelector('#addCost');
await page.click('[data-go="figure"]'); await page.waitForSelector('.total-figure');
console.log('total:', await page.locator('.total-figure').textContent());
console.log('time part standing:', (await page.locator('.part .standing').last().textContent()).trim().slice(0, 120));
await shot('3-figure');

await page.click('[data-go="documents"]'); await page.waitForSelector('#emailBody');
await page.fill('#senderName', 'A. Customer'); await page.dispatchEvent('#senderName', 'change');
await page.waitForTimeout(150);
console.log('--- EMAIL ---');
console.log(await page.locator('#emailBody').textContent());
await page.click('[data-tab="invoice"]'); await page.waitForSelector('.invoice');
console.log('--- INVOICE SECTIONS ---');
for (const sec of await page.locator('.inv-section').all()) {
  console.log(' ', await sec.locator('h4').textContent(), '=', await sec.locator('.inv-section-head span').textContent());
  console.log('    ', (await sec.locator('.inv-standing').textContent()).trim().slice(0, 120));
}
await shot('4-invoice');
await page.click('[data-tab="calllog"]'); await page.waitForSelector('#callLogText');
console.log('--- CALL LOG ---');
console.log(await page.locator('#callLogText').textContent());

console.log('\nPAGE ERRORS:', errors.filter(e => !/ERR_CONNECTION_RESET|404/.test(e)));
await browser.close();
server.close();
