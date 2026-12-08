// End-of-match card: standings, then the money: tier prize, tips or repairs, total win; balance once it is collected.
import { ordinal } from '../core/math.js';
import { icon } from './icons.js';

const multStr = (m) => (Math.round(m * 100) / 100).toString() + '×';

/**
 * @param result  the mode's result ({ place, ranking, goals? }) or { skipped: true, place }
 * @param money   what the game shows: { label, mult, prize, adjust, total, stake } (minor units)
 * @param fmt     amount formatter for the session's currency
 */
export function showResults(result, outcome, params, money, fmt, { onAgain, onMenu }) {
  const $ = (id) => document.getElementById(id);
  const el = $('results'); el.classList.remove('hidden');
  const paid = money.total > 0, soccer = params.mode === 'soccer';
  $('resTrophy').innerHTML = icon(paid ? 'trophy' : 'burst');
  $('resTitle').textContent = result.skipped ? 'MATCH PLAYED OUT' : soccer ? (outcome.win ? 'VICTORY' : 'DEFEAT') : 'FINAL STANDINGS';
  $('resPlace').textContent = soccer ? `${outcome.win ? 'WIN' : 'LOSS'}${result.goals ? ` ${result.goals[0]}–${result.goals[1]}` : ''}` : ordinal(result.place);
  const prize = $('resPrize'); prize.textContent = paid ? `+${fmt(money.total)}` : 'NO PRIZE'; prize.className = 'res-prize' + (paid ? '' : ' lost');
  const lines = [`<div><span>${money.label} prize · ${multStr(money.mult)}</span><b>${money.prize > 0 ? fmt(money.prize) : '—'}</b></div>`];
  if (money.adjust) lines.push(`<div class="${money.adjust > 0 ? 'tips' : 'repairs'}"><span>${money.adjust > 0 ? 'Tips from the crowd' : 'Repairs'}</span><b>${money.adjust > 0 ? '+' : '−'}${fmt(Math.abs(money.adjust))}</b></div>`);
  lines.push(`<div class="total"><span>Total win</span><b>${fmt(money.total)}</b></div>`);
  lines.push(`<div class="stake"><span>Stake</span><b>${fmt(money.stake)}</b></div>`);
  $('resLines').innerHTML = lines.join('');
  $('resBoard').innerHTML = (result.ranking || []).map((r) => `<div class="row${r.truck.isPlayer ? ' you' : ''}"><span>${r.place}</span><span>${r.truck.isPlayer ? 'YOU · ' : ''}${r.truck.name}</span><span>${r.score ?? ''}</span></div>`).join('')
    || '<div class="row"><span></span><span>You left early: your crew drove the match home for you.</span><span></span></div>';
  $('resBank').textContent = '…';
  const again = $('againBtn'), menu = $('menuBtn');
  const a2 = again.cloneNode(true), m2 = menu.cloneNode(true); again.replaceWith(a2); menu.replaceWith(m2);
  a2.addEventListener('click', () => { if (a2.disabled) return; el.classList.add('hidden'); onAgain(); });
  m2.addEventListener('click', () => { if (m2.disabled) return; el.classList.add('hidden'); onMenu(); });
  setResultsSettled(false);
}

/** While the win is being collected the buttons wait; once it is, the new balance shows. */
export function setResultsSettled(settled, balanceText = '', status = '') {
  const $ = (id) => document.getElementById(id);
  $('againBtn').disabled = !settled; $('menuBtn').disabled = !settled;
  $('resStatus').textContent = settled ? '' : (status || 'Collecting…');
  if (settled) $('resBank').textContent = balanceText;
}
