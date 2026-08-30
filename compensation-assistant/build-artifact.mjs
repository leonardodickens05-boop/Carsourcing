/**
 * Builds the single-file version of the wizard for hosting where a page cannot
 * fetch its own assets. Same source, same stylesheet; the rules packs are
 * inlined as `window.__RULES_PACKS__` instead of being fetched from /rules.
 */
import fs from 'node:fs';
import path from 'node:path';

const out = process.argv[2] ?? 'owed.html';
const css = fs.readFileSync('styles.css', 'utf8');
const js = fs.readFileSync('app.js', 'utf8');
const index = JSON.parse(fs.readFileSync('rules/index.json', 'utf8'));
const packs = index.packs.map((p) => JSON.parse(fs.readFileSync(path.join('rules', p.file), 'utf8')));

const jspdf = fs.readFileSync(process.env.JSPDF_PATH ?? 'vendor/jspdf.umd.min.js', 'utf8');

const html = `<title>Fair Dues</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,400;6..72,500&family=Public+Sans:wght@400;500;600;650&display=swap">
<style>
${css}
</style>

<header class="masthead">
  <div class="wrap">
    <div class="brand"><span class="mark">£</span> Fair Dues</div>
    <p class="strap">Get paid for the time they wasted</p>
  </div>
</header>

<main class="wrap">
  <div id="app"><p class="loading">Loading the current rates…</p></div>
</main>

<script>${jspdf}</script>
<script>window.__NO_DOWNLOADS__ = true;
window.__RULES_PACKS__ = ${JSON.stringify(packs)};</script>
<script>
${js}
</script>
`;

fs.writeFileSync(out, html);
console.log(`${out} — ${(html.length / 1024).toFixed(0)}kb`);
