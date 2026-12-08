// Live prize during a match: the prize the player's current standing is worth, plus the tips (or repairs) paid so far.
// Everything shown is computed from the match's own state and mirrored to Ragency as it changes.
import { RNG } from './rng.js';
import { adjustInstallments } from '../data/outcome.js';

const TIPS = ['A FAN TIPPED YOU', 'TIP JAR', 'CUSTOMER TIP', 'CROWD TIPS', 'LUNCH RUSH TIP'];
const REPAIRS = ['DENT REPAIR', 'SCRATCHED PAINT', 'LOST HUBCAP', 'BENT BUMPER', 'CRACKED MIRROR'];

export class PrizeTracker {
  /**
   * @param outcome   buildOutcome() result (tiers, tier, adjust, roundId)
   * @param platform  the Platform (fmt, showWin)
   */
  constructor(outcome, platform, seed) {
    this.outcome = outcome; this.platform = platform;
    const rng = new RNG((seed ^ 0x2545f491) >>> 0); this.rng = rng;
    // tips/repairs arrive in a few installments through the match; repairs wait for the player to take a knock
    let at = rng.range(9, 16);
    this.parts = adjustInstallments(outcome.adjust, rng).map((v) => { const p = { v, at, done: false }; at += rng.range(10, 22); return p; });
    this.accrued = 0; this.standingPrize = 0; this.t = 0; this.tick = 0; this.hitAt = -1; this.shown = undefined; this.final = null;
  }
  /** The player took a knock: a repair due now has its reason. */
  onPlayerHit() { this.hitAt = this.t; }

  update(dt, game) {
    if (this.final) return;
    if (game.state === 'play') this.t += dt;
    for (const p of this.parts) {
      if (p.done || this.t < p.at) continue;
      if (p.v < 0 && this.hitAt < p.at && this.t < p.at + 10) continue; // a repair follows a knock (or comes due anyway after 10 s)
      if (p.v < 0 && this.standingPrize + this.accrued + p.v < 0) continue; // and needs a prize to come out of
      p.done = true; this.accrued += p.v;
      game.hud.toast(`${this.rng.pick(p.v > 0 ? TIPS : REPAIRS)} ${this.platform.fmtSigned(p.v)}`, p.v > 0 ? 'good' : 'bad');
      if (p.v > 0) game.audio.coin?.();
      this.tick = 1; // refresh now
    }
    this.tick += dt;
    if (this.tick < 0.25) return;
    this.tick = 0;
    const tier = game.mode.livePrizeTier?.(this.outcome.tiers) ?? null;
    this.show(game.hud, tier);
  }
  show(hud, tier) {
    if (tier !== null) this.standingPrize = this.outcome.tiers[tier].prize;
    // never below zero mid-match (repairs from a prize the standing no longer has); the final total never is
    const value = tier === null ? null : Math.max(0, this.outcome.tiers[tier].prize + this.accrued);
    if (value === this.shown) return;
    this.shown = value;
    hud.setPrize(value === null ? 'LEVEL' : this.platform.fmt(value), value === null ? '' : `${this.outcome.tiers[tier].label}${this.accrued ? ' + TIPS' : ''}`);
    if (value !== null) this.platform.showWin(this.outcome.roundId, value);
  }
  /** The match is over and ended in `tier`: whatever tips/repairs are still due are paid now. Returns what is shown. */
  finalize(tier) {
    if (this.final) return this.final;
    for (const p of this.parts) if (!p.done) { p.done = true; this.accrued += p.v; }
    const t = this.outcome.tiers[tier];
    this.final = { tier, label: t.label, mult: t.mult, prize: t.prize, adjust: this.accrued, total: t.prize + this.accrued, stake: this.outcome.stake };
    this.platform.showWin(this.outcome.roundId, this.final.total);
    return this.final;
  }
}
