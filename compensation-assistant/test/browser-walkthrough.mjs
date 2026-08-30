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
await shot('1-before-the-call');

console.log('--- OPENING SCRIPT ---');
for (const li of await page.locator('.script li').all()) {
  console.log(' say :', (await li.locator('.script-say').textContent()).trim());
  console.log(' why :', (await li.locator('.script-why').textContent()).trim().slice(0, 90));
}

// --- the live call
await page.click('#startCall');
await page.waitForSelector('#callClock');
console.log('mic state (no microphone here):', (await page.locator('#micState').textContent()).slice(0, 60));
await page.fill('#agentName', 'Dan');
await page.fill('#callRef', 'CUR-77120');
await page.check('#noticeGiven');
console.log('prompts:', await page.locator('.prompt strong').allTextContents());

await page.click('[data-prompt="hold_started"]');
console.log('after hold tap, button reads:', await page.locator('[data-prompt="hold_started"] strong').textContent());
await page.waitForTimeout(2200);
await page.click('[data-prompt="hold_started"]');
await page.click('[data-prompt="transferred"]');
await page.click('[data-prompt="repeated_myself"]');
await page.fill('#noteText', 'Told me the replacement was never booked in the first place.');
await page.press('#noteText', 'Enter');
await page.click('[data-prompt="no_further_action"]');
await shot('2-live-call');
console.log('clock:', await page.locator('#callClock').textContent());
console.log('transcript lines:', await page.locator('.tline').count());

await page.click('#endCall');
await page.waitForSelector('#startCall');
console.log('call recorded:', (await page.locator('.call-row').first().textContent()).replace(/\s+/g, ' ').trim());
await shot('3-call-recorded');

await page.click('[data-go="time"]');
await page.waitForSelector('#addEvent');
console.log('time step lede:', (await page.locator('.lede').textContent()).replace(/\s+/g,' ').trim().slice(0, 80));
await page.click('[data-go="extras"]');
await page.waitForSelector('#addCost');
await page.click('[data-go="figure"]');
await page.waitForSelector('input[name="rate"]');
await page.check('input[name="rate"][value="2500"]');
await page.waitForSelector('.total-figure');
console.log('total:', await page.locator('.total-figure').textContent());
console.log('time basis:', (await page.locator('.part.requested .line-basis').textContent()).trim());
await shot('4-figure');

await page.click('[data-go="documents"]');
await page.waitForSelector('#emailBody');
await page.fill('#senderName', 'A. Customer'); await page.dispatchEvent('#senderName', 'change');
await page.waitForTimeout(150);
console.log('tabs:', await page.locator('.tab').allTextContents());
console.log('--- EMAIL ---');
console.log(await page.locator('#emailBody').textContent());
await shot('5-email');
await page.click('[data-tab="calllog"]');
await page.waitForSelector('#callLogText');
console.log('--- CALL LOG ---');
console.log(await page.locator('#callLogText').textContent());
await shot('6-calllog');

await page.click('[data-go="clock"]');
await page.waitForSelector('#letterSentDate');
await page.fill('#letterSentDate', '2026-06-01');
await page.click('#startClock');
await page.waitForSelector('.timeline');
console.log('deadlock auto-ticked from the call:', await page.locator('#deadlock').isChecked());
await shot('7-clock');

console.log('\nPAGE ERRORS:', errors.filter(e => !/ERR_CONNECTION_RESET|404/.test(e)));
await browser.close();
server.close();
