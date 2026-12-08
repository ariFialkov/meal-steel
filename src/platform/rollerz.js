// Rollerz platform layer: the SDK session, Single Shot rounds, Ragency reports and every error the SDK can raise.
//
// The SDK and Ragency are loaded by the <script> tags in index.html (window.RollerzSDK, window.ragency); the base URL
// comes from VITE_ROLLERZ_URL at build time (test.rollerz.dev unless overridden). All money is in minor units, exactly
// as the SDK returns it, and is only turned into text through formatAmount with the session's currency.
import { formatAmount, createDevPanel } from '@rollerz/framework';

/** The Single Shot preset (payout ladder) every match is played on. */
export const PRESET = 'ragency';
const CHOICE = 'shot';
const SESSION_END = ['SESSION_EXPIRED', 'PLAYER_UNAUTHORIZED', 'SERVER_UNAUTHORIZED', 'LAUNCH_CREDENTIAL_MISSING'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEV = import.meta.env.DEV;
const PROD_SERVER = /prod\.rollerz\.dev/.test(import.meta.env.VITE_ROLLERZ_URL || '');

/**
 * A failure the game has to show. kind:
 *  'retry'    try the same action again (button)
 *  'reload'   the page must be reloaded (an open round is settled on the next load)
 *  'fatal'    the session is over or can't be played here; lobbyUrl / exitTarget when the platform gave one
 *  'rejected' this play was not accepted (nothing was taken); back to the menu
 */
export class PlatformError extends Error {
  constructor(kind, message, extra = {}) { super(message); this.name = 'PlatformError'; this.kind = kind; Object.assign(this, extra); }
}

export class Platform {
  constructor({ onMute, onClose } = {}) {
    this.onMute = onMute; this.onClose = onClose;
    this.inited = false; this.session = null; this.balance = null; this.currency = null;
    this.openRound = null; this.roundIndex = 0; this.devPanel = null; this.lastShown = null; this.closed = false;
  }
  get sdk() { return window.RollerzSDK; }
  get ragency() { return window.ragency; }
  get ready() { return !!this.session && !this.closed; }
  get demo() { return this.session?.mode === 'demo'; }

  /** init + openGame (+ settle a round a reload left open, + switch to our preset). Safe to call again after a failure. */
  async connect() {
    const sdk = this.sdk;
    if (!sdk) throw new PlatformError('reload', "Can't reach the game server. Check your connection, then reload.");
    if (!this.inited) {
      try {
        await sdk.init({
          engineId: sdk.Engines.SINGLE_SHOT,
          enableLogging: DEV,
          platformEvents: {
            MUTE_CHANGED: (msg) => this.onMute?.(!!msg?.payload?.muted),
            // the SDK closes the session itself; we only tear the game down
            GAME_CLOSE_REQUESTED: () => { this.closed = true; this.onClose?.(); },
          },
        });
        this.inited = true;
      } catch (e) { throw this.classify(e, 'init'); }
      if (DEV) this.ragency?.setLogging?.(true);
    }
    let session;
    try { session = await sdk.openGame(); } catch (e) { throw this.classify(e, 'open'); }
    this.session = session; this.balance = session.balance; this.currency = session.currency;
    // a round still open from the last visit (a reload or a dropped connection mid match): pay it out first
    this.recovered = null;
    if (session.resume?.roundId) {
      const c = await this.collect(session.resume.roundId);
      this.recovered = { roundId: session.resume.roundId, win: c.result?.totalWinAmount ?? null };
    }
    if (session.presets?.[PRESET] && sdk.getSession()?.preset !== PRESET) {
      try { await sdk.setPreset(PRESET); } catch (e) { throw this.classify(e, 'open'); }
    }
    this.preset = sdk.getSession()?.preset || session.preset;
    this.ladder = session.presets?.[this.preset]?.payouts || null;
    await this.setupDevPanel();
    return session;
  }

  /** Test outcomes (BAND_0…, TOP_BAND, NO_WIN): local dev, or ?devpanel on the test server. Never on production. */
  async setupDevPanel() {
    if (this.devPanel || PROD_SERVER) return;
    if (!DEV && !new URLSearchParams(location.search).has('devpanel')) return;
    try { const { cheats } = await this.sdk.getCheats(); this.devPanel = createDevPanel({ cheats, position: 'top-right' }); }
    catch { /* test outcomes are off on this server: no panel */ }
  }

  /** The stakes the player can pick, minor units, ascending. */
  get playAmounts() { try { return this.sdk.getPlayAmounts({ choice: CHOICE }).slice().sort((a, b) => a - b); } catch { return []; } }
  get defaultAmount() { return this.session?.choices?.find((c) => c.choice === CHOICE)?.defaultPlayAmount ?? this.playAmounts[0]; }
  fmt(amount) { return this.currency ? formatAmount(Math.round(amount), this.currency) : String(amount); }
  /** A signed amount: "+€0.03" / "−€0.03". */
  fmtSigned(amount) { return (amount < 0 ? '−' : '+') + this.fmt(Math.abs(amount)); }

  /** Play one Single Shot round. Resolves with the SDK result; the stake is taken, the win is paid at collect(). */
  async play(stake) {
    const sdk = this.sdk;
    if (!this.ready) throw new PlatformError('reload', 'The game is not connected. Reload to continue.');
    const cheat = this.devPanel?.getCheat(CHOICE);
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await sdk.play(stake, cheat ? { choice: CHOICE, cheat } : { choice: CHOICE });
        this.openRound = r.roundId; this.balance = r.balance; this.roundIndex++; this.lastShown = null;
        return r;
      } catch (e) {
        if (!(e instanceof sdk.RollerzApiError)) throw new PlatformError('rejected', e?.message || 'That stake is not available.');
        if (typeof e.balance === 'number') this.balance = e.balance;
        if (attempt < 3) {
          if (e.code === 'ROUND_OPEN') {
            const open = this.openRound || sdk.getSession()?.resume?.roundId;
            if (open) { await this.collect(open); continue; }
          }
          if (e.code === 'PLAY_IN_PROGRESS' || e.code === 'BRIDGE_NOT_READY') { await sleep(700 * (attempt + 1)); continue; }
        }
        throw this.classify(e, 'play');
      }
    }
  }

  /** What the game shows as the round's win right now (Ragency). Cheap to call often: only changes are sent. */
  showWin(roundId, winAmount) {
    if (!roundId || this.lastShown === winAmount) return;
    this.lastShown = winAmount;
    try { this.ragency?.updateWin({ roundId, winAmount }); } catch { /* Ragency never blocks the game */ }
  }
  /** Clear the shown win between rounds. */
  resetWin() { this.lastShown = null; try { this.ragency?.updateWin({ winAmount: 0 }); } catch { /* ignore */ } }

  /** The round has played out on screen: report the win the player was shown (once per round, before collect). */
  report(roundId, shownWin) {
    let report = null;
    try { report = this.ragency?.reportResult({ roundId, winAmount: shownWin }) ?? null; } catch { /* Ragency never blocks the game */ }
    if (report && !report.ok) console.warn('[Meal Steel] Ragency: the shown win does not match the round', report);
    return report;
  }
  /** The standard per-round score event (fire and forget). */
  logScore(round, shownWin, score) {
    try { this.sdk.log.score({ score, playAmount: round.playAmount, winAmount: shownWin, roundId: round.roundId, roundIndex: this.roundIndex }); } catch { /* ignore */ }
  }

  /** collect(roundId) with retries. Throws a PlatformError ('retry' while it is worth another go). */
  async collect(roundId) {
    const sdk = this.sdk;
    let last = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const c = await sdk.collect(roundId);
        if (typeof c.balance === 'number') this.balance = c.balance;
        if (this.openRound === roundId) this.openRound = null;
        return c;
      } catch (e) {
        last = e;
        if (typeof e?.balance === 'number') this.balance = e.balance;
        const err = this.classify(e, 'collect');
        if (err.kind !== 'retry') throw err;
        await sleep(600 * (attempt + 1));
      }
    }
    throw this.classify(last, 'collect');
  }

  /** Map an SDK failure onto what the game does about it (see the SDK's error table). */
  classify(e, op) {
    const sdk = this.sdk;
    if (e instanceof PlatformError) return e;
    if (!sdk || !(e instanceof sdk.RollerzApiError)) {
      return new PlatformError(op === 'play' ? 'rejected' : 'retry', e?.message || 'Something went wrong.', { cause: e });
    }
    const ctx = (() => { try { return sdk.getSessionContext?.() || {}; } catch { return {}; } })();
    const lobby = { lobbyUrl: e.lobbyUrl || ctx.lobbyUrl, exitTarget: e.exitTarget || ctx.exitTarget, code: e.code };
    switch (e.code) {
      case 'SESSION_EXPIRED': case 'PLAYER_UNAUTHORIZED': case 'SERVER_UNAUTHORIZED': case 'LAUNCH_CREDENTIAL_MISSING':
        this.closed = true;
        return new PlatformError('fatal', lobby.lobbyUrl ? 'Your session has ended.' : 'Your session has ended. Relaunch the game from the platform to keep playing.', lobby);
      case 'BLOCKED_TERRITORY': this.closed = true; return new PlatformError('fatal', e.message || "Meal Steel can't be played from your location.", lobby);
      case 'LAUNCH_KEY_IN_USE': this.closed = true; return new PlatformError('fatal', 'Meal Steel is already open in another window. Keep playing there.', lobby);
      case 'ENGINE_NOT_AVAILABLE': return new PlatformError('fatal', 'This game is not available on this server right now.', lobby);
      case 'RECOVER_REQUIRED': return new PlatformError('reload', 'We could not confirm your last action. Reload the game to continue.', lobby);
      case 'ROUND_OPEN': return new PlatformError('reload', 'Your last match is still being settled. Reload the game to finish it.', lobby);
      case 'CLIENT_TIMEOUT':
        // whether the call went through is unknown: never resend a play (the reload settles it); everything else retries
        return op === 'play' ? new PlatformError('reload', 'The server took too long to answer. Reload the game; any match you paid for is settled then.', lobby)
          : new PlatformError('retry', 'The server took too long to answer.', lobby);
      case 'BRIDGE_READY_TIMEOUT': this.inited = false; return new PlatformError('retry', "Couldn't connect to the game server.", lobby);
      case 'BRIDGE_NOT_READY': case 'OPEN_TIMEOUT': case 'PLAY_IN_PROGRESS': return new PlatformError('retry', 'Connection hiccup.', lobby);
      default:
        // anything else the math engine sends: a refused play goes back to the menu, the rest can be retried
        if (op === 'play' && e.status && e.status < 500) return new PlatformError('rejected', e.message || 'That play was refused.', lobby);
        return new PlatformError('retry', e.message || 'Something went wrong.', lobby);
    }
  }

  /** Send the player back to the platform's lobby (session-end codes). */
  exitToLobby(err) {
    const url = err?.lobbyUrl, target = err?.exitTarget === 'parent' ? '_parent' : '_self';
    if (url) window.open(url, target);
  }
}
