/* DESIGN OR DEATH — controller + keyboard input.
   One polling loop turns a gamepad (and the keyboard) into four simple signals
   a microgame can bind through ctx.controls({...}):

     nudge(dx, dy, f)  px to move this frame. Stick = analog (gentle tilt is
                       slow, full tilt is fast); d-pad / arrows = 1px tap, then
                       accelerates while held (Shift = 10px, like a design tool).
                       f = { kx, ky } is the d-pad/arrow share on its own.
     stick(x, y, on)   the raw stick position (-1..1), every frame.
     step(dx, dy)      one discrete move (with key-repeat) for grids and menus.
     confirm()         A / right trigger / Enter / Space.
     cancel()          B / Esc: take the move back (the game decides what that means).
     nudge2(dx, dy)    the RIGHT stick, for two-handed games. A game without
     stick2(x, y, on)  nudge2 gets the right stick as a fine-adjust (1/3 speed).

   With no game bound, confirm/back go to Input.menu (set in app.js).
   Pointer play is untouched: this only adds a second way in. */
(function () {
  "use strict";

  const DEAD = 0.2;            // stick deadzone (radial)
  const STICK_SPEED = 320;     // px/s at full tilt (response is squared)
  const HOLD_DELAY = 0.2;      // s before a held d-pad starts to glide
  const NAV_DELAY = 280, NAV_RATE = 110;   // ms, step() repeat

  const KEY_DIR = {
    ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
    KeyA: [-1, 0], KeyD: [1, 0], KeyW: [0, -1], KeyS: [0, 1]
  };

  const Input = {
    mode: "pointer",           // pointer | pad | keys — the last thing touched
    handler: null,             // the bound microgame's handlers
    menu: null,                // { confirm(), back() } for the home / over screens
    _keys: {}, _shift: false,
    twin: false,               // a standard pad is connected: right stick + triggers are usable
    _btn: { a: false, b: false, start: false, rt: false },
    _hold: 0, _holdDir: "",
    _nav: { key: "", next: 0 },
    _last: 0,

    // body[data-bound] tells the page a game is waiting for a lock-in (shows the button)
    bind(h) { this.handler = h || null; document.body.dataset.bound = (h && h.confirm) ? "1" : "0"; },
    clear() { this.handler = null; document.body.dataset.bound = "0"; },

    // Every connected device the browser calls a gamepad. That list often holds
    // things that are NOT the controller in your hands (a headset dongle, a
    // wheel, a virtual device), and they can sit in front of the real one.
    pads() {
      if (!navigator.getGamepads) return [];
      const raw = navigator.getGamepads(), out = [];
      for (let i = 0; i < raw.length; i++) if (raw[i] && raw[i].connected !== false) out.push(raw[i]);
      return out;
    },
    _rest: {},                 // per device: how it looked when first seen (its resting state)
    _use: -1,                  // index of the device being played
    // Is this device being touched? Judged against its resting state, so a
    // throttle parked at -1 or a button that reads "held" forever doesn't count.
    _moved(p) {
      let r = this._rest[p.index];
      if (!r || r.id !== p.id) {
        r = this._rest[p.index] = {
          id: p.id,
          axes: Array.prototype.slice.call(p.axes),
          down: Array.prototype.map.call(p.buttons, (b) => !!(b && b.pressed))
        };
        return false;
      }
      for (let i = 0; i < p.buttons.length; i++) if (!!(p.buttons[i] && p.buttons[i].pressed) !== !!r.down[i]) return true;
      for (let i = 0; i < p.axes.length; i++) if (Math.abs(p.axes[i] - (r.axes[i] || 0)) > 0.5) return true;
      return false;
    },
    // The pad in play: whichever one was touched last (a standard-layout pad
    // wins a tie, and is the default before anything has been touched).
    pad() {
      const list = this.pads();
      if (!list.length) { this._use = -1; return null; }
      let cur = null, live = null;
      for (let i = 0; i < list.length; i++) {
        const p = list[i], moved = this._moved(p);
        if (p.index === this._use) { cur = p; if (moved) return p; }
        if (moved && (!live || (p.mapping === "standard" && live.mapping !== "standard"))) live = p;
      }
      if (live) cur = live;
      if (!cur) {
        cur = list[0];
        for (let i = 0; i < list.length; i++) if (list[i].mapping === "standard") { cur = list[i]; break; }
      }
      this._use = cur.index;
      return cur;
    },

    setMode(m) {
      if (this.mode === m) return;
      this.mode = m;
      document.body.dataset.input = m;
    },

    // all = true from the on-screen Lock in button (a pointer has placed everything already)
    confirm(all) {
      const h = this.handler;
      if (h) { if (h.confirm) h.confirm(all === true); }
      else if (this.menu && this.menu.confirm) this.menu.confirm();
    },
    // B / Esc: in a game it takes your move back; on a menu it goes back.
    back() {
      const h = this.handler;
      if (h) { if (h.cancel) h.cancel(); }
      else if (this.menu && this.menu.back) this.menu.back();
    },

    // Quiet haptics: a tick on a win, a thud on a miss, a long one when you die.
    rumble(kind) {
      const p = this.pad();
      const act = p && p.vibrationActuator;
      if (!act || !act.playEffect) return;
      const fx = kind === "win" ? { duration: 40, weakMagnitude: 0.35, strongMagnitude: 0 }
        : kind === "lose" ? { duration: 180, weakMagnitude: 0.6, strongMagnitude: 0.8 }
        : { duration: 420, weakMagnitude: 0.8, strongMagnitude: 1 };
      fx.startDelay = 0;
      try { const r = act.playEffect("dual-rumble", fx); if (r && r.catch) r.catch(function () {}); }
      catch (_) {}
    },

    frame(now) {
      const dt = Math.min(0.05, (now - this._last) / 1000) || 0;
      this._last = now;

      // ---- read the pad ----
      const p = this.pad();
      let sx = 0, sy = 0, dx = 0, dy = 0, a = false, b = false, start = false;
      let rx = 0, ry = 0, rt = false;
      document.body.dataset.pad = p ? "1" : "0";
      // The right stick and triggers only sit in a known place on "standard"
      // pads (Xbox, PlayStation, Switch Pro). Anything else plays left-stick-only.
      this.twin = !!(p && p.mapping === "standard");
      if (this.twin) {
        const qx = p.axes[2] || 0, qy = p.axes[3] || 0, qm = Math.hypot(qx, qy);
        if (qm > DEAD) {
          const m = Math.min(1, (qm - DEAD) / (1 - DEAD));
          rx = qx / qm * m; ry = qy / qm * m;
        }
        const tr = p.buttons[7];
        rt = !!(tr && (tr.pressed || tr.value > 0.5));
        if (rx || ry || rt) this.setMode("pad");
      }
      if (p) {
        const rx = p.axes[0] || 0, ry = p.axes[1] || 0, mag = Math.hypot(rx, ry);
        if (mag > DEAD) {
          const m = Math.min(1, (mag - DEAD) / (1 - DEAD));
          sx = rx / mag * m; sy = ry / mag * m;
        }
        const on = (i) => !!(p.buttons[i] && p.buttons[i].pressed);
        dx = (on(15) ? 1 : 0) - (on(14) ? 1 : 0);
        dy = (on(13) ? 1 : 0) - (on(12) ? 1 : 0);
        // On a standard pad A is button 0 and B is button 1. Other pads number
        // their face buttons however they like, so any of the four confirms.
        if (this.twin) { a = on(0); b = on(1); }
        else a = on(0) || on(1) || on(2) || on(3);
        start = on(9);
        if (sx || sy || dx || dy || a || b || start) this.setMode("pad");
      }
      // ---- fold in the keyboard ----
      for (const code in this._keys) {
        if (this._keys[code] && KEY_DIR[code]) { dx += KEY_DIR[code][0]; dy += KEY_DIR[code][1]; }
      }
      dx = Math.max(-1, Math.min(1, dx)); dy = Math.max(-1, Math.min(1, dy));

      // ---- buttons (rising edge only) ----
      if (a && !this._btn.a) this.confirm();
      if (start && !this._btn.start) this.confirm();
      if (rt && !this._btn.rt) this.confirm();           // right trigger locks in too
      if (b && !this._btn.b) this.back();
      this._btn.a = a; this._btn.b = b; this._btn.start = start; this._btn.rt = rt;

      const h = this.handler;

      // ---- nudge: digital tap-then-glide + analog stick ----
      let kx = 0, ky = 0;
      const dirKey = dx + "," + dy;
      if (dx || dy) {
        if (dirKey !== this._holdDir) {                  // fresh press: one exact step
          this._holdDir = dirKey; this._hold = 0;
          const stepPx = this._shift ? 10 : 1;
          kx = dx * stepPx; ky = dy * stepPx;
        } else {
          this._hold += dt;
          if (this._hold > HOLD_DELAY) {
            const sp = 90 + Math.min(1, (this._hold - HOLD_DELAY) / 0.6) * 170;
            kx = dx * sp * dt; ky = dy * sp * dt;
          }
        }
      } else { this._holdDir = ""; this._hold = 0; }

      const sm = Math.hypot(sx, sy);
      const sv = sm * sm * STICK_SPEED * dt;
      let ax = sm ? sx / sm * sv : 0, ay = sm ? sy / sm * sv : 0;

      // right stick: its own signal in a two-handed game; everywhere else it is
      // the same move at a third of the speed (a fine-adjust hand).
      const rm = Math.hypot(rx, ry);
      const rv = rm * rm * STICK_SPEED * dt;
      const bx = rm ? rx / rm * rv : 0, by = rm ? ry / rm * rv : 0;
      if (h && !h.nudge2) { ax += bx * 0.35; ay += by * 0.35; }

      if (h) {
        if (h.stick2) h.stick2(rx, ry, rm > 0);
        if (h.nudge2 && (bx || by)) h.nudge2(bx, by);
        if (h.stick) h.stick(sx, sy, sm > 0);
        if (h.nudge && (kx || ky || ax || ay)) h.nudge(kx + ax, ky + ay, { kx: kx, ky: ky });
      }

      // ---- step: discrete moves with repeat (d-pad, arrows, or a stick flick) ----
      let nx = dx, ny = dy;
      if (!nx && !ny && sm > 0.55) {
        if (Math.abs(sx) > Math.abs(sy)) nx = sx > 0 ? 1 : -1; else ny = sy > 0 ? 1 : -1;
      }
      const navKey = nx + "," + ny;
      if (nx || ny) {
        if (navKey !== this._nav.key) {
          this._nav.key = navKey; this._nav.next = now + NAV_DELAY;
          if (h && h.step) h.step(nx, ny);
        } else if (now >= this._nav.next) {
          this._nav.next = now + NAV_RATE;
          if (h && h.step) h.step(nx, ny);
        }
      } else this._nav.key = "";

      requestAnimationFrame((t) => this.frame(t));
    },

    init() {
      document.body.dataset.input = this.mode;
      document.body.dataset.pad = "0";

      window.addEventListener("keydown", (e) => {
        this._shift = e.shiftKey;
        if (KEY_DIR[e.code]) {
          this.setMode("keys");
          this._keys[e.code] = true;
          if (this.handler) e.preventDefault();          // no page scroll mid-game
          return;
        }
        if (e.code === "Enter" || e.code === "Space") {
          if (e.repeat) return;
          if (this.handler) { this.setMode("keys"); e.preventDefault(); this.confirm(); }
          else {
            const ae = document.activeElement;           // a focused button clicks itself
            if (!ae || ae.tagName !== "BUTTON") { this.setMode("keys"); this.confirm(); }
          }
        } else if (e.code === "Escape") this.back();
      });
      window.addEventListener("keyup", (e) => { this._shift = e.shiftKey; this._keys[e.code] = false; });
      window.addEventListener("blur", () => { this._keys = {}; });
      window.addEventListener("pointerdown", () => this.setMode("pointer"), true);

      this._last = performance.now();
      requestAnimationFrame((t) => this.frame(t));
    }
  };

  window.Input = Input;
})();
