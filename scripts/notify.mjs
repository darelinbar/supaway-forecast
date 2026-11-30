// Daily phone notification: "is tomorrow good for paddling?", sent once a day through ntfy (free app, ntfy.sh).
// The verdict is read from the real page (docs/index.html rendered in a browser), so the alert always says
// exactly what the site says. Nothing here re-implements the go/no-go rules.
//
//   node scripts/notify.mjs --check   prints "notify=yes|no" (no browser needed; used to decide whether to install one)
//   node scripts/notify.mjs           sends if due, then records the day in notify-state.json
//   node scripts/notify.mjs --dry     builds and prints the message, sends nothing, records nothing
//
// The ntfy topic comes from the NTFY_TOPIC secret. Without it the message is only printed.
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SEND_AT = '19:30';     // Israel time. The 19:00 update lands from 18:30, so this uses the evening's data.
const FRESH_FROM = '18:30';  // data fetched at or after this time today counts as the evening update
const WAIT_UNTIL = '21:00';  // if the evening update still has not arrived by now, send anyway and say so
const LAST_CALL = '23:00';   // never send after this
const SITE = 'https://darelinbar.github.io/supaway-forecast/';

const root = fileURLToPath(new URL('..', import.meta.url));
const DOCS = path.join(root, 'docs');
const STATE = path.join(root, 'notify-state.json');
const args = new Set(process.argv.slice(2));
const dry = args.has('--dry');

const TZ = 'Asia/Jerusalem';
const ymd = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
const hm = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
const now = new Date();
const today = ymd(now), time = hm(now), tomorrow = ymd(new Date(now.getTime() + 864e5));

const readJson = async (f) => { try { return JSON.parse(await readFile(f, 'utf8')); } catch { return null; } };
const state = (await readJson(STATE)) || {};
const inWindow = time >= SEND_AT && time < LAST_CALL && state.lastSent !== today;

if (args.has('--check')) {
  console.log(`notify=${inWindow || dry ? 'yes' : 'no'}`);
  process.exit(0);
}
if (!inWindow && !dry) {
  console.error(`notify: not due (Israel time ${time}, last sent ${state.lastSent || 'never'})`);
  process.exit(0);
}

const data = await readJson(path.join(DOCS, 'data.json'));
const gen = data ? new Date(data.generatedAt) : null;
const fresh = gen && ymd(gen) === today && hm(gen) >= FRESH_FROM;
if (!fresh && time < WAIT_UNTIL && !dry) {
  console.error(`notify: waiting for the evening update (last fetch ${gen ? ymd(gen) + ' ' + hm(gen) : 'none'})`);
  process.exit(0);
}

let title, message, priority = 3, tags = [];
if (!data || data.date !== tomorrow) {
  title = 'SUPAWAY · אין עדיין תחזית למחר';
  message = 'לא הצלחתי לקבל את התחזית למחר. כדאי לבדוק באתר או ב־GoSurf וב־Windguru.';
  tags = ['warning'];
} else {
  const page = await renderPage();
  const head = page.go.replace(/^[✓✕!]\s*/, '');
  const dateTxt = new Intl.DateTimeFormat('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric', timeZone: 'UTC' }).format(new Date(data.date + 'T12:00:00Z'));
  title = `מחר (${dateTxt}): ${page.excellent ? 'מעולה לחתירה' : head}`;
  tags = page.excellent ? ['star'] : page.go.startsWith('✕') ? ['x'] : page.go.startsWith('!') ? ['warning'] : ['white_check_mark'];
  const lines = [page.h1];
  for (const s of page.sessions) lines.push(`${s.name} ${s.time}: ${s.verdict.replace('★ ', '')}`);
  if (page.backup) lines.push('חלק מהנתונים מגיבוי (Open‑Meteo).');
  if (!fresh) lines.push(`שימו לב: עודכן לאחרונה ${ymd(gen) === today ? 'היום' : ymd(gen)} ב־${hm(gen)}.`);
  message = lines.join('\n');
}

console.log(`--- ${title}\n${message}`);
const topic = process.env.NTFY_TOPIC;
if (dry || !topic) {
  console.error(dry ? 'notify: dry run, nothing sent' : 'notify: NTFY_TOPIC is not set, nothing sent');
  process.exit(0);
}
const res = await fetch('https://ntfy.sh/', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ topic, title, message, tags, priority, click: SITE })
});
if (!res.ok) { console.error(`notify: ntfy answered ${res.status} ${await res.text()}`); process.exit(1); }
await writeFile(STATE, JSON.stringify({ lastSent: today, sentAt: now.toISOString(), title }, null, 1) + '\n');
console.error('notify: sent');

// Serve docs/ locally and let the page compute its own verdict, then read it off the screen.
async function renderPage() {
  const { chromium } = await import('playwright');
  const server = createServer(async (req, res) => {
    const name = req.url.split('?')[0] === '/' ? 'index.html' : path.basename(req.url.split('?')[0]);
    try { res.end(await readFile(path.join(DOCS, name))); } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ locale: 'he-IL', timezoneId: TZ });
    // Fonts are not needed to read the text, and the server may not reach Google.
    await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.locator('#go:not([hidden])').waitFor({ timeout: 15000 });
    return await page.evaluate(() => ({
      go: document.getElementById('go').textContent.trim(),
      h1: document.getElementById('h1').textContent.trim(),
      excellent: !document.getElementById('exc').hidden,
      backup: !!document.querySelector('.bk'),
      sessions: [...document.querySelectorAll('#sessions .sess')].map(s => ({
        name: s.querySelector('.st b').textContent.trim(),
        time: s.querySelector('.time').textContent.trim().replace(' עד ', '–'),
        verdict: s.querySelector('.sv').textContent.trim()
      }))
    }));
  } finally { await browser.close(); server.close(); }
}
