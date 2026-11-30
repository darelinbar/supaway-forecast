// Decides whether a run should fetch now. Prints two lines for $GITHUB_OUTPUT: "run=yes|no" and "alert=yes|no".
// GitHub often starts scheduled runs late (sometimes by hours) or drops them, so the workflow wakes many times
// a day (and an outside timer can trigger it too). This check fetches whenever an update slot has passed since
// the last fetch, and retries sooner if a source failed last time. Extra wake-ups simply skip.
// Slots (Israel time): about 06:00 and 09:00 (today's forecast), 11:00, 14:00, 17:00, 19:00 and 21:00 (tomorrow's),
// each opening 30 minutes early.
import { readFile } from 'node:fs/promises';

const SLOTS = ['05:30', '08:30', '10:30', '13:30', '16:30', '18:30', '20:30'];
const LAST_CALL = '23:30'; // after this, "tomorrow" would already mean the day after, so wait for the morning
const RETRY_MIN = 30;      // a run where a source failed (backup or earlier copy shown) is retried after this many minutes
const ALERT_AFTER_MIN = 120, ALERT_UNTIL_MIN = 180; // minutes after a missed slot: fail the run (GitHub emails the owner) in this window only

const parts = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
}).formatToParts(d).map(p => [p.type, p.value]));
const stamp = (d) => { const p = parts(d); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`; };
const mins = (hhmm) => +hhmm.slice(0, 2) * 60 + +hhmm.slice(3);

const now = new Date();
const nowS = stamp(now);
const today = nowS.slice(0, 10), time = nowS.slice(11);

let data = null, last = '0000-00-00 00:00', lastMs = 0;
try {
  data = JSON.parse(await readFile(new URL('../docs/data.json', import.meta.url), 'utf8'));
  lastMs = new Date(data.generatedAt).getTime(); last = stamp(new Date(lastMs));
} catch {}

const passed = SLOTS.filter(s => s <= time);
const slotT = passed.length ? passed[passed.length - 1] : null;
const slot = slotT ? `${today} ${slotT}` : null;
const open = slot !== null && time < LAST_CALL;
const missed = open && last < slot;
const partial = open && data && ['gosurf', 'windguru'].some(k => !data[k]?.ok || data[k]?.kept) && (now - lastMs) / 60000 >= RETRY_MIN;
const due = missed || partial;
// Still no fresh data since the latest slot: worth an email, but only within a short window.
const late = missed ? mins(time) - mins(slotT) : -1;
const alert = late >= ALERT_AFTER_MIN && late < ALERT_UNTIL_MIN;
console.error(`Israel time ${nowS}, last fetch ${last}, latest slot ${slot ?? 'none yet today'} -> ${due ? (missed ? 'fetch' : 'retry failed source') : 'skip'}${alert ? ' (overdue, will alert if the fetch fails)' : ''}`);
console.log(`run=${due ? 'yes' : 'no'}`);
console.log(`alert=${alert ? 'yes' : 'no'}`);
