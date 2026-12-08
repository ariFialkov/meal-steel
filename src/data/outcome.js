// Single Shot → match outcome.
//
// Every match is one Single Shot round. The round's band (a rung of the preset's payout ladder) is drawn by the
// platform before the match starts, and the match is steered so the player ends on it:
//
//  1. The mode's finishing tiers (best first): one per place in Race and Rumble, one per elimination round in Musical
//     Trucks, one per goal margin in Soccer.
//  2. A prize table hands each tier a band of the ladder: the top tier a high band, the bottom tier(s) band 0, the rest
//     strictly decreasing in between, and the drawn band always somewhere in it. The player's target is that tier.
//  3. A tier prize is the stake times its band's payout, in minor units. The round pays stake × multiple, a value
//     close to the band's payout, so the difference is paid out in game as tips (or taken as repairs) during the match.
//     Tier prize + tips/repairs is exactly the round's totalWinAmount: the number the results screen shows and reports.
import { ordinal } from '../core/math.js';

/** Soccer finishing tiers: the player's team's goal margin. `diffs` are the exact final margins the tier can end on. */
const SOCCER_TIERS = [
  { label: 'WIN BY 3+', diffs: [3, 4] }, { label: 'WIN BY 2', diffs: [2] }, { label: 'WIN BY 1', diffs: [1] },
  { label: 'LOSE BY 1', diffs: [-1] }, { label: 'LOSE BY 2', diffs: [-2] }, { label: 'LOSE BY 3+', diffs: [-3, -4] },
];
/** Which soccer tier a goal margin falls in, or null for a level score (no tier: a match never ends level). */
export function soccerTier(diff) { return diff >= 3 ? 0 : diff === 2 ? 1 : diff === 1 ? 2 : diff === -1 ? 3 : diff === -2 ? 4 : diff <= -3 ? 5 : null; }

/** The tier a finishing place falls in. */
export function tierForPlace(tiers, place) { const i = tiers.findIndex((t) => t.places && place >= t.places[0] && place <= t.places[1]); return i < 0 ? tiers.length - 1 : i; }

/** The finishing tiers of a match, best first: { label, places?: [lo, hi] }. */
export function modeTiers(params) {
  if (params.mode === 'soccer') return SOCCER_TIERS.map((t) => ({ label: t.label }));
  if (params.mode === 'chairs') {
    // winner, then the trucks out in the last round, ..., the trucks out in the first round
    const s = params.spotSchedule, R = s.length, tiers = [{ label: '1st', places: [1, 1] }];
    for (let r = R - 1; r >= 0; r--) {
      const lo = s[r] + 1, hi = r === 0 ? params.players : s[r - 1];
      tiers.push({ label: lo === hi ? ordinal(lo) : `${ordinal(lo)}–${ordinal(hi)}`, places: [lo, hi], elimRound: r });
    }
    return tiers;
  }
  return Array.from({ length: params.players }, (_, i) => ({ label: ordinal(i + 1), places: [i + 1, i + 1] }));
}

/**
 * Hand each of T tiers a band of ladder L so the drawn band d is among them. Returns the band per tier, best first.
 * Paid tiers get distinct bands, strictly decreasing; the rest get band 0.
 */
export function prizeBands(T, L, d, rng) {
  const B = L.length;
  // the top prize: a high band, picked on its own so the table does not give the draw away (lower ones more often)
  const lo = Math.min(B - 1, Math.floor(B * 0.6)), cands = [], weights = [];
  for (let i = lo; i < B; i++) { cands.push(i); weights.push(Math.pow(0.65, i - lo)); }
  let r = rng.next() * weights.reduce((a, b) => a + b, 0), t0 = cands[cands.length - 1];
  for (let i = 0; i < cands.length; i++) { r -= weights[i]; if (r <= 0) { t0 = cands[i]; break; } }
  const t = Math.max(t0, d);
  // how many tiers pay: about half to all but one, as far as the bands under the top allow
  const pMax = Math.min(T - 1, t);
  let P = rng.int(Math.min(pMax, Math.max(1, Math.ceil(T * 0.4))), pMax);
  if (d > 0 && d < t) P = Math.max(P, 2);
  const mid = []; for (let i = 1; i < t; i++) if (i !== d) mid.push(i);
  const paid = [t, ...rng.shuffle(mid).slice(0, P - 1 - (d > 0 && d < t ? 1 : 0))];
  if (d > 0 && d < t) paid.push(d);
  paid.sort((a, b) => b - a);
  return [...paid, ...Array(T - paid.length).fill(0)];
}

/**
 * Build the match outcome from a Single Shot round.
 * @param params   rollGameParams() result
 * @param stake    amount played, minor units
 * @param round    the SDK play result: { roundId, totalWinAmount, data: { band, payout, multiple, params } }
 * @param ladder   the preset's payouts (fallback when the round does not carry them)
 */
export function buildOutcome(params, stake, round, ladder, rng) {
  const L = round.data?.params?.payouts || ladder;
  const d = round.data.band;
  if (!Array.isArray(L) || !(d >= 0 && d < L.length)) throw new Error(`Single Shot round has band ${d} outside its ladder`);
  const tiers = modeTiers(params), T = tiers.length;
  const bands = prizeBands(T, L, d, rng);
  bands.forEach((b, i) => { tiers[i].band = b; tiers[i].mult = L[b]; tiers[i].prize = Math.round(stake * L[b]); });
  // the player's tier: the one holding the drawn band (any of the zero tiers when it pays nothing)
  let tier = bands.indexOf(d);
  if (d === 0) tier = rng.int(bands.indexOf(0), T - 1);
  const total = round.totalWinAmount, prize = tiers[tier].prize;
  const out = {
    roundId: round.roundId, stake, total, band: d, multiple: round.data.multiple, ladder: L,
    tiers, tier, prize, adjust: total - prize,
    paidPlaces: tiers.filter((x) => x.prize > 0).length,
    win: total > 0,
  };
  if (params.mode === 'soccer') {
    out.goalDiff = rng.pick(SOCCER_TIERS[tier].diffs);
    out.win = out.goalDiff > 0; out.place = out.win ? 1 : 2; out.teamSize = params.players / 2;
  } else {
    const [a, b] = tiers[tier].places;
    out.place = rng.int(a, b);
    out.eliminatedRound = params.mode === 'chairs' ? (tiers[tier].elimRound ?? null) : null;
  }
  return out;
}

/** Split the tips/repairs into a few in-match installments (minor units, all the same sign, summing to `adjust`). */
export function adjustInstallments(adjust, rng) {
  const n = Math.min(3, Math.abs(adjust)); if (!n) return [];
  const k = rng.int(1, n), sign = Math.sign(adjust), abs = Math.abs(adjust), parts = [];
  let left = abs;
  for (let i = 0; i < k - 1; i++) { const v = Math.max(1, Math.round(left * rng.range(0.25, 0.6))); if (left - v < k - 1 - i) break; parts.push(v); left -= v; }
  parts.push(left);
  return parts.map((v) => v * sign);
}
