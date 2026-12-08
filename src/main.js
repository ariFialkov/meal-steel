// Meal Steel entry point: renderer, screens, platform session, state machine.
import '@fontsource/luckiest-guy';
import '@fontsource/fredoka/500.css';
import '@fontsource/fredoka/700.css';
import currencyFont from '@fontsource/fredoka/files/fredoka-latin-700-normal.woff2?url';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RNG } from './core/rng.js';
import { Input } from './core/input.js';
import { AudioSys, installAudioDebug } from './core/audio.js';
import { applyGlyphs } from './ui/glyphs.js';
import { rollGameParams, pickLineup } from './data/modes.js';
import { buildOutcome, soccerTier, tierForPlace } from './data/outcome.js';
import { Platform } from './platform/rollerz.js';
import { PrizeTracker } from './core/prize.js';
import { loadTruckModels } from './vehicles/models.js';
import { Menu } from './ui/menu.js';
import { Hud } from './ui/hud.js';
import { runPregame } from './ui/pregame.js';
import { showResults, setResultsSettled } from './ui/results.js';
import { Game } from './game.js';
import { TRUCKS } from './data/trucks.js';

// Luckiest Guy has no usable currency signs (its € reads as "<"): take those few glyphs from Fredoka instead
try { const f = new FontFace('Currency Glyphs', `url(${currencyFont})`, { unicodeRange: 'U+20AC, U+00A3, U+00A5, U+20A9, U+20B9, U+20BD, U+2212' }); document.fonts.add(f); f.load().catch(() => {}); } catch { /* old browser: keeps the fallback */ }

const canvas = document.getElementById('gl');
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !isTouch, powerPreference: 'high-performance', alpha: true });
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouch ? 1.5 : 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15;

const envMap = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const input = new Input();
const audio = new AudioSys();
installAudioDebug(audio); // ` key (or ?audiodebug): latency diagnostics
// Every match is one Single Shot round on the Rollerz platform: the stake is played when the match starts, the round's
// result decides the finishing tier (see data/outcome.js), and the win is reported to Ragency and collected at the end.
const platform = new Platform({ onMute: (m) => audio.setMuted(m), onClose: () => closedByPlatform() });
const fmt = (v) => platform.fmt(v);

let state = 'menu';
let game = null;
let match = null; // { round, params, outcome, prize, money, reported, settled }
let last = { def: null, modeId: null, stake: null };
const pregameSignal = { cancel: null };

const fadeEl = document.getElementById('fade');
function flash(ms = 700) { fadeEl.style.transition = 'none'; fadeEl.style.opacity = '1'; requestAnimationFrame(() => requestAnimationFrame(() => { fadeEl.style.transition = `opacity ${ms}ms ease`; fadeEl.style.opacity = '0'; })); }
const hud = new Hud(input, () => quitGame());
const menu = new Menu(renderer, audio, { onPlay: (def, modeId, stake) => startMatch(def, modeId, stake), envMap });

// ---- system messages (connection problems, session end) ------------------------------------------------------------
const sysEl = document.getElementById('sys');
function showSystem(title, message, actions = []) {
  document.getElementById('sysTitle').textContent = title; document.getElementById('sysMsg').textContent = message;
  const box = document.getElementById('sysButtons'); box.innerHTML = '';
  for (const a of actions) { const b = document.createElement('button'); b.className = 'btn' + (a.ghost ? ' ghost' : ''); b.textContent = a.label; b.addEventListener('click', () => { hideSystem(); a.run(); }); box.appendChild(b); }
  sysEl.classList.remove('hidden'); screenAt = performance.now();
}
function hideSystem() { sysEl.classList.add('hidden'); }
/** Show a PlatformError with what the player can do about it. `retry` re-runs the failed step. */
function platformError(err, retry) {
  console.warn('[Meal Steel] platform:', err.code || err.kind, err.message);
  if (err.kind === 'fatal') {
    menu.setStatus('UNAVAILABLE');
    showSystem('GAME UNAVAILABLE', err.message, err.lobbyUrl ? [{ label: 'BACK TO LOBBY', run: () => platform.exitToLobby(err) }] : []);
  } else if (err.kind === 'reload') {
    menu.setStatus('RELOAD TO CONTINUE');
    showSystem('RELOAD NEEDED', err.message, [{ label: 'RELOAD', run: () => location.reload() }]);
  } else if (err.kind === 'rejected') {
    showSystem('PLAY NOT ACCEPTED', err.message, [{ label: 'OK', run: () => {} }]);
  } else showSystem('CONNECTION PROBLEM', err.message, [{ label: 'TRY AGAIN', run: retry || (() => {}) }]);
}

/** Open the platform session: balance, stakes, settle a round a reload left open. */
async function connect() {
  menu.setStatus('CONNECTING…');
  try { await platform.connect(); } catch (e) { platformError(platform.classify(e, 'open'), connect); return; }
  menu.setStakes(platform.playAmounts, fmt, platform.defaultAmount);
  menu.setBalance(platform.balance); menu.setStatus(null);
  if (platform.recovered) {
    const w = platform.recovered.win;
    showSystem('MATCH SETTLED', `Your last match was still open, so it has been settled${w ? `: you won ${fmt(w)}` : ''}. Balance: ${fmt(platform.balance)}.`, [{ label: 'OK', run: () => {} }]);
  }
}
function closedByPlatform() {
  if (game) { game.dispose(); game = null; }
  audio.stopEngine(); audio.stopMusic(); hud.hide(); input.enabled = false; state = 'closed';
  menu.setStatus('SESSION CLOSED');
  showSystem('SESSION CLOSED', 'The platform closed this game. Relaunch it to keep playing.');
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  menu.resize(w, h);
  document.getElementById('rotate').classList.toggle('hidden', !(isTouch && h > w * 1.15));
}
window.addEventListener('resize', resize); window.addEventListener('orientationchange', () => setTimeout(resize, 200)); resize();

async function startMatch(def, modeId, stake) {
  if (state !== 'menu' && state !== 'results') return;
  if (!platform.ready || match && !match.settled) return;
  if (!(stake <= platform.balance)) { backToMenu(); return; }
  const from = state;
  state = 'starting'; menu.setStatus('STARTING…');
  // the platform draws the round first; the match is then built to end on it
  let round;
  try { round = await platform.play(stake); }
  catch (e) {
    state = 'menu'; menu.setStatus(null); menu.setBalance(platform.balance);
    if (from === 'results') { menu.show(); flash(600); }
    platformError(e, () => {}); return;
  }
  menu.setStatus(null); menu.setBalance(platform.balance);
  last = { def, modeId, stake };
  menu.hide();
  const rng = new RNG();
  const params = rollGameParams(modeId, rng);
  let outcome;
  try { outcome = buildOutcome(params, stake, round, platform.ladder, rng); }
  catch (e) {
    // a round this game can't stage (should not happen): settle it as drawn and say so
    console.error(e);
    match = { round, settled: false, reported: false, money: { total: round.totalWinAmount } };
    state = 'results'; await settleMatch();
    showSystem('MATCH CANCELLED', `This match could not be staged. Its result was settled: ${fmt(round.totalWinAmount)} won.`, [{ label: 'OK', run: backToMenu }]);
    return;
  }
  match = { round, params, outcome, prize: new PrizeTracker(outcome, platform, params.seed), money: null, reported: false, settled: false };
  params.lineup = pickLineup(params, def.id);
  const modelsReady = loadTruckModels([def.id, ...params.lineup]);
  state = 'pregame';
  if (game) { game.dispose(); game = null; }
  await runPregame(params, outcome, fmt, audio, def, pregameSignal, modelsReady);
  if (state !== 'pregame') return;
  state = 'game';
  flash(800);
  game = new Game({
    renderer, input, audio, hud, params, outcome, prize: match.prize, playerDef: def, envMap,
    onFinish: (result) => finishMatch(result),
  });
}

/** The tier the match actually ended in, read from the match itself. */
function finalTier(result, m) {
  if (result.skipped) return m.outcome.tier;
  const t = m.params.mode === 'soccer' ? (result.goals ? soccerTier(result.goals[0] - result.goals[1]) : m.outcome.tier) : tierForPlace(m.outcome.tiers, result.place);
  if (t !== m.outcome.tier) console.warn('[Meal Steel] match ended in tier', t, 'but the round drew tier', m.outcome.tier);
  return t ?? m.outcome.tier;
}

function finishMatch(result) {
  if (!match || match.money) return;
  state = 'results'; screenAt = performance.now();
  input.enabled = false;
  audio.stopEngine(); audio.stopMusic();
  hud.hide();
  const m = match;
  m.money = m.prize.finalize(finalTier(result, m));
  m.score = m.params.mode === 'soccer' ? (result.goals ? result.goals[0] - result.goals[1] : m.outcome.goalDiff) : result.place;
  showResults(result, m.outcome, m.params, m.money, fmt, {
    onAgain: () => { if (game) { game.dispose(); game = null; } const ok = menu.affordable; const st = ok.includes(last.stake) ? last.stake : ok[ok.length - 1]; if (st) startMatch(last.def, last.modeId, st); else backToMenu(); },
    onMenu: backToMenu,
  });
  settleMatch();
}

/** Report the shown win to Ragency (once), then collect it. Retries until collected; the results wait for it. */
async function settleMatch() {
  const m = match; if (!m || m.settled) return;
  setResultsSettled(false, '', 'Collecting your prize…');
  if (!m.reported) { platform.report(m.round.roundId, m.money.total); m.reported = true; }
  try { await platform.collect(m.round.roundId); }
  catch (e) { setResultsSettled(false, '', 'Prize not collected yet.'); platformError(e, settleMatch); return; }
  m.settled = true;
  platform.logScore(m.round, m.money.total, m.score ?? 0);
  platform.resetWin();
  menu.setBalance(platform.balance);
  setResultsSettled(true, fmt(platform.balance));
}

function backToMenu() {
  if (game) { game.dispose(); game = null; }
  if (state === 'closed') return;
  state = 'menu'; screenAt = performance.now(); menu.show(); menu.setBalance(platform.balance); flash(600);
}

/** Leaving mid-match doesn't change what the round pays: the match is played out to its result and settled. */
function quitGame() {
  if (state !== 'game' || !match) return;
  screenAt = performance.now();
  if (game) { game.dispose(); game = null; }
  finishMatch({ skipped: true, place: match.outcome.place });
}

// game controllers: menus and results are driven from the pad too. A screen ignores the pad for its first moments, so
// buttons still being mashed as a match ends can't start another one by accident.
let screenAt = 0;
input.onDevice = (device, kind) => applyGlyphs(device, kind);
applyGlyphs('keys');
input.onPad = (ev) => {
  audio.unlock();
  if (performance.now() - screenAt < 900) return;
  if (!sysEl.classList.contains('hidden')) { if (ev === 'a' || ev === 'start') sysEl.querySelector('button')?.click(); return; }
  if (state === 'menu') {
    if (ev === 'left' || ev === 'lb') { menu.setTruck(menu.truckIdx - 1); audio.tick(); }
    else if (ev === 'right' || ev === 'rb') { menu.setTruck(menu.truckIdx + 1); audio.tick(); }
    else if (ev === 'up') menu.cycleMode(-1);
    else if (ev === 'down') menu.cycleMode(1);
    else if (ev === 'lt') menu.cycleBet(-1);
    else if (ev === 'rt') menu.cycleBet(1);
    else if (ev === 'a' || ev === 'start') menu.play();
  } else if (state === 'results') {
    if (ev === 'a') document.getElementById('againBtn')?.click();
    else if (ev === 'b') document.getElementById('menuBtn')?.click();
  } else if (state === 'game' && ev === 'start') hud.toast(`HOLD ${input.padKind === 'ps' ? 'OPTIONS' : 'START'} TO QUIT`);
};

let prev = performance.now();
// Adaptive quality: if frames run slow for a couple of seconds, lower the render resolution step by step,
// then drop shadows as a last resort. Never raises quality again within a session (avoids oscillating).
const MAX_PR = renderer.getPixelRatio(), MIN_PR = Math.min(MAX_PR, 0.65);
const quality = { win: 0, frames: 0, slow: 0, level: 0 };
function adaptQuality(dtMs) {
  if (document.hidden) return;
  quality.win += dtMs; quality.frames++;
  if (quality.win < 2000) return;
  const avg = quality.win / quality.frames; quality.win = 0; quality.frames = 0;
  quality.slow = avg > 30 ? quality.slow + 1 : 0;   // below ~33 fps for two windows in a row
  if (quality.slow < 2) return;
  quality.slow = 0;
  const pr = renderer.getPixelRatio();
  if (pr > MIN_PR + 0.01) { renderer.setPixelRatio(Math.max(MIN_PR, pr * 0.8)); resize(); quality.level++; }
  else if (renderer.shadowMap.enabled) {
    renderer.shadowMap.enabled = false; quality.level++;
    const scenes = [menu.scene, game?.scene].filter(Boolean);
    for (const sc of scenes) sc.traverse((o) => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; });
  }
}

function frame(now) {
  requestAnimationFrame(frame);
  const raw = now - prev, dt = Math.min(0.1, raw / 1000); prev = now;
  input.updatePad(dt);
  if (state === 'game' && input.startHeld > 1 && !input.startUsed) { input.startUsed = true; quitGame(); } // a 1 s hold of Start / Options quits
  if (state === 'menu' || state === 'game') adaptQuality(Math.min(raw, 1000));
  if (state === 'menu' || state === 'pregame') { menu.update(dt); menu.render(); }
  else if (game) { game.update(dt); game.render(); }
}
requestAnimationFrame(frame);

// debug / automation hook (harmless in production)
window.__ms = { quality, get game() { return game; }, get state() { return state; }, get match() { return match; }, startMatch, quitGame, platform, menu, input };

connect();
window.__TRUCKS = TRUCKS;
