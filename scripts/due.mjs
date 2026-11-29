// Decides whether a scheduled run should fetch now. Prints "yes" or "no".
// GitHub often starts scheduled runs late (sometimes by hours) or skips them, so the workflow is
// triggered every hour and this check fetches whenever an update slot has passed since the last fetch.
// Slots (Israel time): about 11:00, 17:00 and 19:00, each opening 30 minutes early.
import { readFile } from 'node:fs/promises';

const SLOTS = ['10:30', '16:30', '18:30'];
const LAST_CALL = '23:30'; // after this, "tomorrow" would already mean the day after, so wait for the morning

const parts = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
}).formatToParts(d).map(p => [p.type, p.value]));
const stamp = (d) => { const p = parts(d); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`; };

const now = new Date();
const nowS = stamp(now);
const today = nowS.slice(0, 10), time = nowS.slice(11);

let last = '0000-00-00 00:00';
try { last = stamp(new Date(JSON.parse(await readFile(new URL('../docs/data.json', import.meta.url), 'utf8')).generatedAt)); } catch {}

const passed = SLOTS.filter(s => s <= time);
const slot = passed.length ? `${today} ${passed[passed.length - 1]}` : null;
const due = slot !== null && time < LAST_CALL && last < slot;
console.error(`Israel time ${nowS}, last fetch ${last}, latest slot ${slot ?? 'none yet today'} -> ${due ? 'fetch' : 'skip'}`);
console.log(due ? 'yes' : 'no');
