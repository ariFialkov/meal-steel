// Slot-style pre-game roller: lobby fills with "players", reels spin and lock one by one.
import { TRUCKS, TRUCK_BY_ID } from '../data/trucks.js';
import { MODES, NEIGHBOURHOODS, WEATHERS } from '../data/modes.js';
import { icon } from './icons.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const multStr = (m) => (Math.round(m * 100) / 100).toString() + '×';

/** The match's prize table: every finishing tier with its multiple of the stake and its prize. */
export function prizeTableHtml(outcome, fmt) {
  return '<div class="pt-hdr">PRIZES</div>' + outcome.tiers.map((t) => `<div class="pt-row${t.prize > 0 ? '' : ' zero'}"><span>${t.label}</span><span>${multStr(t.mult)}</span><b>${t.prize > 0 ? fmt(t.prize) : '—'}</b></div>`).join('');
}

export async function runPregame(params, outcome, fmt, audio, playerDef, signal, modelsReady = Promise.resolve()) {
  const el = document.getElementById('pregame'), lobby = document.getElementById('lobby'), roller = document.getElementById('roller'), foot = document.getElementById('rollerFoot');
  const table = document.getElementById('prizeTable');
  el.classList.remove('hidden'); lobby.innerHTML = ''; roller.innerHTML = ''; foot.textContent = 'FILLING LOBBY…';
  table.classList.add('hidden'); table.innerHTML = prizeTableHtml(outcome, fmt);
  const mode = MODES[params.mode];
  const lineup = params.lineup ? params.lineup.map((id) => TRUCK_BY_ID[id]) : TRUCKS.filter((t) => t.id !== playerDef.id);
  const colors = lineup.map((t) => '#' + t.body.toString(16).padStart(6, '0'));
  const slots = [];
  for (let i = 0; i < params.players; i++) { const s = document.createElement('div'); s.className = 'slot'; lobby.appendChild(s); slots.push(s); }
  slots[0].classList.add('filled', 'you'); slots[0].style.background = '#' + playerDef.body.toString(16).padStart(6, '0');
  // reels
  const reels = [
    { label: 'MODE', pool: Object.values(MODES).map((m) => icon(m.icon, 'ico-inline') + ' ' + m.name), final: icon(mode.icon, 'ico-inline') + ' ' + mode.name },
    { label: 'NEIGHBOURHOOD', pool: NEIGHBOURHOODS.map((n) => n.name), final: params.neighbourhood.name },
    { label: 'WEATHER', pool: WEATHERS.map((w) => w.name), final: params.weather.name },
    { label: 'PLAYERS', pool: ['4', '5', '6', '8', '10', '12', '14'], final: String(params.players) + (mode.teams ? ` (${params.players / 2}v${params.players / 2})` : '') },
  ];
  if (params.time) reels.push({ label: 'TIME', pool: ['30s', '90s', '150s', '180s'], final: params.time + 's' });
  if (params.mode === 'chairs') reels.push({ label: 'ROUNDS', pool: ['4', '5'], final: String(params.rounds) });
  reels.push({ label: 'STAKE', pool: [fmt(outcome.stake)], final: fmt(outcome.stake) });
  const top = outcome.tiers[0];
  reels.push({ label: 'TOP PRIZE', pool: outcome.ladder.filter((m) => m > 1).map((m) => fmt(Math.round(outcome.stake * m))), final: `${fmt(top.prize)} <small>${multStr(top.mult)}</small>` });
  const reelEls = reels.map((r) => {
    const d = document.createElement('div'); d.className = 'reel'; d.innerHTML = `<label>${r.label}</label><div class="win"><div class="val">${r.pool[0]}</div></div>`;
    roller.appendChild(d); return d;
  });
  const spinning = reels.map(() => true);
  const tick = (i) => { const r = reels[i]; const v = reelEls[i].querySelector('.val'); v.innerHTML = r.pool[Math.floor(Math.random() * r.pool.length)]; };
  let alive = true; signal.cancel = () => { alive = false; };
  const spinner = setInterval(() => { for (let i = 0; i < reels.length; i++) if (spinning[i]) tick(i); audio.tick(); }, 70);
  // lobby fill
  let filled = 1;
  const fill = async () => { while (filled < slots.length && alive) { await sleep(120 + Math.random() * 260); const s = slots[filled]; s.classList.add('filled'); s.style.background = colors[(filled - 1) % colors.length]; filled++; audio.tick(); } };
  const fillP = fill();
  // lock reels one by one
  for (let i = 0; i < reels.length && alive; i++) {
    await sleep(i === 0 ? 900 : 650);
    spinning[i] = false; reelEls[i].querySelector('.val').innerHTML = reels[i].final; reelEls[i].classList.add('locked'); audio.lock();
  }
  clearInterval(spinner);
  await fillP;
  if (!alive) { el.classList.add('hidden'); table.classList.add('hidden'); return false; }
  foot.textContent = `LOBBY FULL · ${mode.blurb}`;
  table.classList.remove('hidden'); audio.lock();
  await sleep(2600);
  let loaded = false; modelsReady.then(() => { loaded = true; });
  await sleep(0);
  if (!loaded) { foot.textContent = 'WARMING UP THE ENGINES…'; await modelsReady; }
  el.classList.add('hidden'); table.classList.add('hidden');
  return alive;
}
