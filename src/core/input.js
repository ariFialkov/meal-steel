// Unified input: keyboard (WASD/arrows, Shift turbo, Space/E light special, Q heavy special, C camera), touch, and game
// controllers (Xbox, PlayStation and other standard-mapping pads) laid out like Rocket League:
//   RT / R2 accelerate · LT / L2 brake & reverse · left stick or d-pad steer · B / ○ turbo · A / ✕ light special
//   RB / R1 heavy special · X / □ handbrake (drift) · Y / △ camera · hold Start / Options to quit a match
// In the menus: left/right (d-pad, stick, LB/RB) pick the truck, up/down the mode, LT/RT the bet, A / Start plays;
// on the results screen A plays again and B goes back to the menu.

// standard gamepad mapping (https://w3c.github.io/gamepad/#remapping)
const PAD = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
const PAD_EVENTS = { [PAD.A]: 'a', [PAD.B]: 'b', [PAD.X]: 'x', [PAD.Y]: 'y', [PAD.LB]: 'lb', [PAD.RB]: 'rb', [PAD.LT]: 'lt', [PAD.RT]: 'rt', [PAD.BACK]: 'back', [PAD.START]: 'start', [PAD.UP]: 'up', [PAD.DOWN]: 'down', [PAD.LEFT]: 'left', [PAD.RIGHT]: 'right' };
const STICK_DEAD = 0.15;
const isSony = (id) => /054c|sony|playstation|dualsense|dualshock/i.test(id); // Sony's USB vendor id or a PlayStation name (not "Wireless Controller": Xbox pads use that too)

export class Input {
  constructor() {
    this.keys = new Set();
    this.steer = 0; this.throttle = 0; this.brake = false;
    this.turboPressed = false; this.specialPressed = false;
    this._turboQueued = false; this._specialQueued = false; this._heavyQueued = false; this._camQueued = false; this.camPressed = false; this.heavyPressed = false;
    this.joy = { active: false, id: null, cx: 0, cy: 0, x: 0, y: 0 };
    this.touchButtons = { brake: false };
    this.isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    this.enabled = false;
    this.onAnyInput = null;
    // controllers
    this.pad = null;            // { steer, thr, handbrake } from the active controller, or null
    this.gamepad = null;        // the active Gamepad object (for rumble)
    this.padKind = null;        // 'xbox' | 'ps' while a controller is connected
    this.device = 'keys';       // what the player used last: 'keys' | 'pad' (the on-screen button hints follow it)
    this.onPad = null;          // (event) => void for menu navigation: 'left', 'right', 'up', 'down', 'a', 'b', 'start', ...
    this.onDevice = null;       // (device, padKind) => void when the player switches between keyboard and controller
    this.startHeld = 0;         // seconds Start / Options has been held (wall clock)
    this.startUsed = false;     // the current hold already did its job (cleared on release)
    this._padPrev = []; this._stickDir = null; this._stickRepeat = 0; this._rumbleUntil = 0;
    window.addEventListener('gamepadconnected', (e) => { this.padKind = isSony(e.gamepad.id) ? 'ps' : 'xbox'; this.setDevice('pad'); });
    window.addEventListener('gamepaddisconnected', () => { if (!this.firstPad()) { this.padKind = null; this.pad = null; this.gamepad = null; this.setDevice('keys'); } });
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') this._turboQueued = true;
      if (e.code === 'Space' || e.code === 'KeyE') this._specialQueued = true;
      if (e.code === 'KeyQ') this._heavyQueued = true;
      if (e.code === 'KeyC') this._camQueued = true;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (e.code !== 'Backquote') this.setDevice('keys');
      this.onAnyInput?.();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    const releaseAll = () => { this.keys.clear(); this.joy.active = false; this.joy.x = 0; this.joy.y = 0; this.touchButtons.brake = false; };
    window.addEventListener('blur', releaseAll);
    document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });
    this.releaseAll = releaseAll;
  }

  setDevice(d) { this.device = d; const key = `${d}:${this.padKind}`; if (key !== this._deviceKey) { this._deviceKey = key; this.onDevice?.(d, this.padKind); } }
  firstPad() { const list = navigator.getGamepads ? navigator.getGamepads() : []; for (const g of list) if (g && g.connected) return g; return null; }

  /**
   * Read the controller; call once per animation frame. Driving state goes into this.pad (merged in poll()), presses
   * of the in-match buttons are queued like their keys, and every press is also reported to onPad for the menus.
   */
  updatePad(dt) {
    const g = this.firstPad();
    this.gamepad = g;
    if (!g) { this.pad = null; this.startHeld = 0; this._startAt = 0; return; }
    if (!this.padKind) this.padKind = isSony(g.id) ? 'ps' : 'xbox';
    const b = g.buttons, val = (i) => (b[i] ? b[i].value || (b[i].pressed ? 1 : 0) : 0), down = (i) => !!b[i] && (b[i].pressed || b[i].value > 0.5);
    // left stick with a dead zone and a gentle curve for fine steering; the d-pad steers fully
    const lx = g.axes[0] || 0, ly = g.axes[1] || 0, ax = Math.abs(lx);
    let steer = ax < STICK_DEAD ? 0 : Math.sign(lx) * Math.pow((ax - STICK_DEAD) / (1 - STICK_DEAD), 1.25);
    if (down(PAD.LEFT)) steer = -1; else if (down(PAD.RIGHT)) steer = 1;
    const rt = val(PAD.RT), lt = val(PAD.LT);
    const thr = (rt > 0.06 ? rt : 0) - (lt > 0.06 ? lt : 0);
    this.pad = { steer, thr, handbrake: down(PAD.X) || lt > 0.5 };
    // presses: queue the match actions and report everything for the menus
    let any = Math.abs(steer) > 0.3 || Math.abs(thr) > 0.3;
    for (let i = 0; i < b.length; i++) {
      const d = down(i), was = !!this._padPrev[i]; this._padPrev[i] = d;
      if (!d || was) continue;
      any = true;
      if (i === PAD.B) this._turboQueued = true;
      if (i === PAD.A) this._specialQueued = true;
      if (i === PAD.RB) this._heavyQueued = true;
      if (i === PAD.Y) this._camQueued = true;
      if (PAD_EVENTS[i]) this.onPad?.(PAD_EVENTS[i]);
    }
    if (down(PAD.START)) { this._startAt ||= performance.now(); this.startHeld = (performance.now() - this._startAt) / 1000; }
    else { this._startAt = 0; this.startHeld = 0; this.startUsed = false; }
    // the stick also navigates menus: a flick, then repeats while held
    const dir = Math.abs(lx) > 0.6 && Math.abs(lx) > Math.abs(ly) ? (lx > 0 ? 'right' : 'left') : Math.abs(ly) > 0.6 ? (ly > 0 ? 'down' : 'up') : null;
    if (dir !== this._stickDir) { this._stickDir = dir; this._stickRepeat = 0.45; if (dir) this.onPad?.(dir); }
    else if (dir) { this._stickRepeat -= dt; if (this._stickRepeat <= 0) { this._stickRepeat = 0.18; this.onPad?.(dir); } }
    if (any) { this.setDevice('pad'); this.onAnyInput?.(); }
  }

  /** drop presses queued before control was handed over (e.g. the A that started the match) */
  flush() { this._turboQueued = this._specialQueued = this._heavyQueued = this._camQueued = false; }

  /** A short rumble on the active controller (0..1), where the browser supports it. */
  rumble(strength, ms = 120) {
    const act = this.gamepad?.vibrationActuator, now = performance.now();
    if (!act || this.device !== 'pad' || now < this._rumbleUntil || strength < 0.05) return;
    this._rumbleUntil = now + ms * 0.6;
    const k = Math.min(1, strength);
    act.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: k, weakMagnitude: Math.min(1, k * 0.7 + 0.15) })?.catch?.(() => {});
  }

  /** Camera-switch button (soccer); works with touch and mouse. */
  bindCamButton(el) {
    const fire = (e) => { e.preventDefault(); e.stopPropagation(); this._camQueued = true; };
    el.addEventListener('touchstart', fire, { passive: false });
    el.addEventListener('mousedown', fire);
  }

  bindTouch(joyEl, stickEl, btnTurbo, btnSpecial, btnBrake, btnHeavy) {
    if (this.isTouch) document.body.classList.add('touch');
    const zone = joyEl;
    const start = (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      const t = e.changedTouches ? e.changedTouches[0] : e;
      const r = zone.getBoundingClientRect();
      this.joy.active = true; this.joy.id = t.identifier ?? 'mouse';
      this.joy.cx = r.left + r.width / 2; this.joy.cy = r.top + r.height / 2;
      move(e);
      this.onAnyInput?.();
    };
    const move = (e) => {
      if (!this.joy.active) return;
      e.preventDefault?.();
      let t = null;
      if (e.changedTouches) { for (const c of e.changedTouches) if (c.identifier === this.joy.id) t = c; if (!t) return; } else t = e;
      const dx = t.clientX - this.joy.cx, dy = t.clientY - this.joy.cy;
      const max = 48, d = Math.hypot(dx, dy), k = d > max ? max / d : 1;
      this.joy.x = (dx * k) / max; this.joy.y = (dy * k) / max;
      stickEl.style.transform = `translate(calc(-50% + ${dx * k}px), calc(-50% + ${dy * k}px))`;
    };
    const end = (e) => {
      if (e.changedTouches) { let found = false; for (const c of e.changedTouches) if (c.identifier === this.joy.id) found = true; if (!found) return; }
      this.joy.active = false; this.joy.x = 0; this.joy.y = 0;
      stickEl.style.transform = 'translate(-50%, -50%)';
    };
    zone.addEventListener('touchstart', start, { passive: false });
    window.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('touchend', end); window.addEventListener('touchcancel', end);
    zone.addEventListener('mousedown', start);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);

    const press = (el, fn) => {
      el.addEventListener('touchstart', (e) => { e.preventDefault(); fn(true); this.onAnyInput?.(); }, { passive: false });
      el.addEventListener('touchend', (e) => { e.preventDefault(); fn(false); }, { passive: false });
      el.addEventListener('mousedown', () => { fn(true); });
      window.addEventListener('mouseup', () => fn(false));
    };
    press(btnTurbo, (d) => { if (d) this._turboQueued = true; });
    press(btnSpecial, (d) => { if (d) this._specialQueued = true; });
    if (btnHeavy) press(btnHeavy, (d) => { if (d) this._heavyQueued = true; });
    press(btnBrake, (d) => { this.touchButtons.brake = d; });
  }

  poll() {
    const k = this.keys;
    let steer = 0, thr = 0;
    if (k.has('KeyA') || k.has('ArrowLeft')) steer -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) steer += 1;
    if (k.has('KeyW') || k.has('ArrowUp')) thr += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) thr -= 1;
    if (this.joy.active) {
      steer = this.joy.x;
      // forward unless pulling clearly back; joystick vertical controls throttle
      thr = -this.joy.y;
      if (Math.abs(this.joy.y) < 0.25 && Math.hypot(this.joy.x, this.joy.y) > 0.2) thr = 0.85;
    }
    if (this.touchButtons.brake) thr = -1;
    // a controller adds to the rest: whichever is pushed harder wins
    const p = this.pad;
    if (p) { if (Math.abs(p.steer) > Math.abs(steer)) steer = p.steer; if (Math.abs(p.thr) > Math.abs(thr)) thr = p.thr; }
    this.steer = Math.max(-1, Math.min(1, steer));
    this.throttle = Math.max(-1, Math.min(1, thr));
    this.brake = thr < -0.2;
    this.handbrake = k.has('KeyS') || k.has('ArrowDown') || this.touchButtons.brake || !!p?.handbrake;
    this.turboPressed = this._turboQueued; this._turboQueued = false;
    this.specialPressed = this._specialQueued; this._specialQueued = false;
    this.heavyPressed = this._heavyQueued; this._heavyQueued = false;
    this.camPressed = this._camQueued; this._camQueued = false;
    if (!this.enabled) { this.steer = 0; this.throttle = 0; this.brake = false; this.turboPressed = false; this.specialPressed = false; this.heavyPressed = false; }
    return this;
  }
}
