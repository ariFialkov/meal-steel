// On-screen button hints that follow the player's device: keyboard keys, or Xbox / PlayStation controller buttons.
// Any element with data-k="<action>" shows the name of the button for that action.
const LABELS = {
  keys: { turbo: 'SHIFT', light: 'SPACE', heavy: 'Q', cam: 'C', again: '', menu: '' },
  xbox: { turbo: 'B', light: 'A', heavy: 'RB', cam: 'Y', again: 'A', menu: 'B' },
  ps: { turbo: '○', light: '✕', heavy: 'R1', cam: '△', again: '✕', menu: '○' },
};
const HINTS = {
  keys: '<kbd>WASD</kbd> drive · <kbd>SHIFT</kbd> turbo · <kbd>SPACE</kbd> light move · <kbd>Q</kbd> heavy move · tap &amp; drag on mobile',
  xbox: '<kbd>RT</kbd> gas · <kbd>LT</kbd> brake · <kbd>B</kbd> turbo · <kbd>A</kbd> light · <kbd>RB</kbd> heavy · <kbd>X</kbd> drift &nbsp;|&nbsp; menu: <kbd>◀ ▶</kbd> truck · <kbd>▲ ▼</kbd> mode · <kbd>LT</kbd> <kbd>RT</kbd> bet · <kbd>A</kbd> play',
  ps: '<kbd>R2</kbd> gas · <kbd>L2</kbd> brake · <kbd>○</kbd> turbo · <kbd>✕</kbd> light · <kbd>R1</kbd> heavy · <kbd>□</kbd> drift &nbsp;|&nbsp; menu: <kbd>◀ ▶</kbd> truck · <kbd>▲ ▼</kbd> mode · <kbd>L2</kbd> <kbd>R2</kbd> bet · <kbd>✕</kbd> play',
};

/** device: 'keys' | 'pad'; kind: 'xbox' | 'ps' */
export function applyGlyphs(device, kind) {
  const set = device === 'pad' ? (kind === 'ps' ? 'ps' : 'xbox') : 'keys';
  for (const el of document.querySelectorAll('[data-k]')) el.textContent = LABELS[set][el.dataset.k] ?? '';
  const hint = document.getElementById('menuHint'); if (hint) hint.innerHTML = HINTS[set];
  document.body.classList.toggle('pad', set !== 'keys');
  document.body.classList.toggle('pad-ps', set === 'ps');
}
