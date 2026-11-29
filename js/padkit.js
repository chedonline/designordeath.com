/* PADKIT — one drop-in controller layer for every game on The Slate.
   No build, no dependencies, works from file://. It does three jobs:

     1. PICKS the controller. The browser's gamepad list can hold devices that
        are not the pad in your hands; PadKit plays whichever one was touched
        last.                                   PadKit.pad()  PadKit.pads()
     2. SHOWS the connection. A small pill, always on screen: lit when a
        controller is connected, hollow when not, and it says so when one
        connects or drops.
     3. TESTS it. A check modal with live sticks, triggers and buttons, plus
        what to try when nothing shows up. Open it by clicking the pill, with
        the View button on the pad, or from your own menu via PadKit.open().

   Use:   <script src="js/padkit.js"></script>
          PadKit.mount();                       // pill + modal + View button
          PadKit.mount({ pill: false });        // modal only (open it from a menu)
          PadKit.mount({ at: "bottom-left" });  // pill corner: top (default), top-left,
                                                //   top-right, bottom-left, bottom-right
          PadKit.mount({ shield: true });       // older game that reads navigator.getGamepads()
                                                //   itself: it sees no pads while the check is open
          PadKit.mount({ viewOpens: false });   // a game that already uses the View button:
                                                //   View only CLOSES the check; open it from
                                                //   the pill or your pause menu (PadKit.open())
          if (PadKit.isOpen) { skip game input this frame }

   Canonical copy: projects/_slate/padkit/padkit.js. Edit there, copy out.
   Theme with CSS variables on :root: --pk-bg --pk-panel --pk-ink --pk-muted
   --pk-line --pk-on --pk-off. */
(function () {
  "use strict";

  const NAMES = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "View", "Menu", "L3", "R3", "Up", "Down", "Left", "Right", "Home"];
  const VIEW = 8;              // the "two squares" button: opens / closes the check
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

  const CSS = `
.pk-pill{position:fixed;left:50%;top:8px;transform:translateX(-50%);z-index:9000;display:flex;align-items:center;gap:6px;
  padding:4px 10px;border-radius:999px;border:1px solid var(--pk-line,#26262a);background:var(--pk-panel,#151517);
  color:var(--pk-muted,#8a8a8f);font:600 11px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif;letter-spacing:.02em;
  cursor:pointer;opacity:.75;white-space:nowrap;max-width:86vw;overflow:hidden;text-overflow:ellipsis;transition:opacity .2s,color .2s,border-color .2s}
.pk-pill:hover{opacity:1}
.pk-pill.pk-at-top-left{left:10px;transform:none}
.pk-pill.pk-at-top-right{left:auto;right:10px;transform:none}
.pk-pill.pk-at-bottom-left{left:10px;top:auto;bottom:10px;transform:none}
.pk-pill.pk-at-bottom-right{left:auto;right:10px;top:auto;bottom:10px;transform:none}
.pk-dot{width:8px;height:8px;border-radius:50%;border:1.5px solid var(--pk-muted,#8a8a8f);flex:none;box-sizing:border-box}
.pk-pill.pk-on .pk-dot{background:var(--pk-on,#4cc38a);border-color:var(--pk-on,#4cc38a)}
.pk-pill.pk-say{opacity:1;color:var(--pk-ink,#f2f2f0)}
.pk-pill.pk-say.pk-on{border-color:var(--pk-on,#4cc38a)}
.pk-pill.pk-say:not(.pk-on){border-color:var(--pk-off,#e5484d)}
.pk-veil{position:fixed;inset:0;z-index:9100;background:rgba(0,0,0,.72);display:none;align-items:center;justify-content:center;padding:16px}
.pk-veil.pk-open{display:flex}
.pk-card{width:min(520px,100%);max-height:92vh;overflow:auto;box-sizing:border-box;padding:20px 22px;border-radius:14px;
  background:var(--pk-bg,#0c0c0d);border:1px solid var(--pk-line,#26262a);color:var(--pk-ink,#f2f2f0);
  font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;text-align:left}
.pk-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}
.pk-title{font-size:17px;font-weight:700}
.pk-x{border:0;background:none;color:var(--pk-muted,#8a8a8f);font-size:22px;line-height:1;cursor:pointer;padding:0 4px}
.pk-state{font-size:16px;font-weight:700;margin-bottom:2px}
.pk-state.pk-on{color:var(--pk-on,#4cc38a)}
.pk-sub{color:var(--pk-muted,#8a8a8f);font-size:12.5px;margin-bottom:14px;word-break:break-word}
.pk-rig{display:flex;justify-content:center;align-items:center;gap:18px;margin:6px 0 14px}
.pk-well{position:relative;width:84px;height:84px;border-radius:50%;border:1px solid var(--pk-line,#26262a);background:var(--pk-panel,#151517);flex:none}
.pk-well i{position:absolute;left:50%;top:50%;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:var(--pk-ink,#f2f2f0)}
.pk-well.pk-hit{border-color:var(--pk-on,#4cc38a)}
.pk-well.pk-hit i{background:var(--pk-on,#4cc38a)}
.pk-cap{text-align:center;color:var(--pk-muted,#8a8a8f);font-size:11px;margin-top:4px}
.pk-trig{width:14px;height:84px;border-radius:7px;border:1px solid var(--pk-line,#26262a);background:var(--pk-panel,#151517);position:relative;overflow:hidden;flex:none}
.pk-trig i{position:absolute;left:0;right:0;bottom:0;background:var(--pk-on,#4cc38a)}
.pk-keys{display:flex;flex-wrap:wrap;gap:6px;justify-content:center;margin-bottom:14px}
.pk-key{min-width:30px;padding:3px 8px;border-radius:7px;border:1px solid var(--pk-line,#26262a);color:var(--pk-muted,#8a8a8f);
  font-size:12px;font-weight:600;text-align:center;box-sizing:border-box}
.pk-key.pk-hit{background:var(--pk-on,#4cc38a);border-color:var(--pk-on,#4cc38a);color:#000}
.pk-raw{color:var(--pk-muted,#8a8a8f);font-size:12.5px;font-variant-numeric:tabular-nums;margin-bottom:12px}
.pk-raw b{color:var(--pk-ink,#f2f2f0);font-weight:600}
.pk-tips{margin:8px 0 12px;padding-left:18px;color:var(--pk-muted,#8a8a8f)}
.pk-tips li{margin-bottom:6px}
.pk-tips b{color:var(--pk-ink,#f2f2f0);font-weight:600}
.pk-foot{color:var(--pk-muted,#8a8a8f);font-size:12px;border-top:1px solid var(--pk-line,#26262a);padding-top:10px}
`;

  const PadKit = {
    isOpen: false,
    _rest: {},                 // per device: how it looked when first seen (its resting state)
    _use: -1,                  // index of the device being played
    _pill: null, _veil: null, _body: null,
    _say: "", _sayUntil: 0, _had: false, _view: false, _html: "", _viewOpens: true, _wait: false,

    supported() { return !!navigator.getGamepads; },

    // Every connected device the browser calls a gamepad (it can include a
    // headset dongle, a wheel, a virtual device: not only your controller).
    pads() {
      if (!navigator.getGamepads) return [];
      const raw = this._get ? this._get() : navigator.getGamepads(), out = [];
      for (let i = 0; i < raw.length; i++) if (raw[i] && raw[i].connected !== false) out.push(raw[i]);
      return out;
    },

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

    // "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)" -> "Xbox Wireless Controller"
    name(p) {
      if (!p) return "";
      const n = p.id.replace(/\s*\((STANDARD GAMEPAD\s*)?Vendor:[^)]*\)\s*$/i, "").replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, "").trim();
      return n || "Controller";
    },

    mount(opts) {
      if (this._veil) return this;
      opts = opts || {};
      this._viewOpens = opts.viewOpens !== false;
      // shield: a game that polls navigator.getGamepads() on its own gets an empty
      // list while the check is open, so testing a button never plays the game.
      if (opts.shield && navigator.getGamepads) {
        const real = navigator.getGamepads.bind(navigator);
        this._get = real;
        navigator.getGamepads = () => {
          if (PadKit.isOpen) return [];
          const list = PadKit._get();
          if (PadKit._wait) {                    // just closed: wait until every button is let go,
            for (let i = 0; i < list.length; i++) {   // so the closing press never reaches the game
              const q = list[i];
              if (q) for (let k = 0; k < q.buttons.length; k++) if (q.buttons[k] && q.buttons[k].pressed) return [];
            }
            PadKit._wait = false;
          }
          return list;
        };
      }
      const style = document.createElement("style");
      style.textContent = CSS;
      document.head.appendChild(style);

      if (opts.pill !== false) {
        const pill = this._pill = document.createElement("button");
        pill.type = "button"; pill.className = "pk-pill" + (opts.at && opts.at !== "top" ? " pk-at-" + opts.at : ""); pill.tabIndex = -1;
        pill.setAttribute("aria-label", "Controller status. Open the controller check.");
        pill.innerHTML = '<span class="pk-dot"></span><span class="pk-txt"></span>';
        pill.addEventListener("click", () => this.toggle());
        document.body.appendChild(pill);
      }
      const veil = this._veil = document.createElement("div");
      veil.className = "pk-veil";
      veil.innerHTML = '<div class="pk-card" role="dialog" aria-label="Controller check">' +
        '<div class="pk-head"><span class="pk-title">Controller check</span><button type="button" class="pk-x" aria-label="Close">×</button></div>' +
        '<div class="pk-body"></div>' +
        '<div class="pk-foot">Close: the View button (two squares) on the controller, Esc, or ×.</div></div>';
      veil.addEventListener("pointerdown", (e) => { if (e.target === veil) this.close(); e.stopPropagation(); });
      veil.querySelector(".pk-x").addEventListener("click", () => this.close());
      this._body = veil.querySelector(".pk-body");
      document.body.appendChild(veil);

      // Esc closes the check before the game ever hears it
      window.addEventListener("keydown", (e) => {
        if (!this.isOpen) return;
        e.stopImmediatePropagation();
        if (e.code === "Escape") { e.preventDefault(); this.close(); }
      }, true);
      const said = (text) => { this._say = text; this._sayUntil = performance.now() + 4500; };
      window.addEventListener("gamepadconnected", (e) => said("Connected: " + this.name(e.gamepad)));
      window.addEventListener("gamepaddisconnected", () => said("Controller disconnected"));

      const loop = () => { this._tick(); requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
      return this;
    },

    open() { if (!this._veil) this.mount(); this.isOpen = true; this._veil.classList.add("pk-open"); },
    close() { this.isOpen = false; this._wait = true; if (this._veil) this._veil.classList.remove("pk-open"); },
    toggle() { if (this.isOpen) this.close(); else this.open(); },

    _tick() {
      const p = this.pad(), now = performance.now();
      // the View button toggles the check from the couch (standard pads only)
      const view = !!(p && p.mapping === "standard" && p.buttons[VIEW] && p.buttons[VIEW].pressed);
      if (view && !this._view) { if (this.isOpen) this.close(); else if (this._viewOpens) this.open(); }
      this._view = view;

      document.body.dataset.pkPad = p ? "1" : "0";
      if (this._pill) {
        const saying = now < this._sayUntil;
        // count real controllers only (standard layout), never fewer than the one in play
        const count = p ? Math.max(1, this.pads().filter((q) => q.mapping === "standard").length) : 0;
        const text = !this.supported() ? "No controller support"
          : saying ? this._say
          : p ? (count > 1 ? count + " controllers" : "Controller" + (p.mapping === "standard" ? "" : " (basic)"))
          : "No controller";
        const txt = this._pill.lastChild;
        if (txt.textContent !== text) txt.textContent = text;
        this._pill.classList.toggle("pk-on", !!p);
        this._pill.classList.toggle("pk-say", saying);
      }
      if (this.isOpen) {
        const html = this._render(p);
        if (html !== this._html) { this._html = html; this._body.innerHTML = html; }
      }
    },

    _render(p) {
      if (!this.supported()) {
        return '<div class="pk-state">This browser has no controller support.</div>' +
          '<div class="pk-sub">Try Chrome, Edge, Firefox or Safari on a computer.</div>';
      }
      if (!p) {
        return '<div class="pk-state">No controller seen.</div>' +
          '<div class="pk-sub">The browser only shows a controller after you press a button on it.</div>' +
          '<ol class="pk-tips">' +
          "<li><b>Press any button</b> on the controller while this tab is the one in front.</li>" +
          "<li><b>Is it connected to THIS computer?</b> A controller talks to one device at a time. If it is paired to another computer or a console, it is connected there, not here. Check this computer's Bluetooth list says Connected, or plug it in by cable.</li>" +
          "<li><b>Is it awake?</b> A slowly flashing light means it is searching, not connected. Steady light means connected.</li>" +
          (window.isSecureContext ? "" : "<li><b>This page is plain http.</b> Some browsers hide controllers unless the address is https or localhost.</li>") +
          "<li><b>Still nothing?</b> Reload the tab, then press a button again.</li>" +
          "</ol>";
      }
      const std = p.mapping === "standard";
      const val = (i) => { const b = p.buttons[i]; return b ? (b.pressed ? Math.max(b.value || 0, 1) : (b.value || 0)) : 0; };
      const on = (i) => !!(p.buttons[i] && p.buttons[i].pressed);
      let h = '<div class="pk-state pk-on">Connected: ' + esc(this.name(p)) + "</div>" +
        '<div class="pk-sub">' + (std ? "Standard layout: both sticks and triggers work." :
          "Non-standard layout: the left stick and face buttons work; the right stick and triggers may not.") + "</div>";
      if (std) {
        const well = (ax, btn, cap) => {
          const x = p.axes[ax] || 0, y = p.axes[ax + 1] || 0;
          return '<div><div class="pk-well' + (on(btn) ? " pk-hit" : "") + '"><i style="transform:translate(' +
            (x * 28).toFixed(1) + "px," + (y * 28).toFixed(1) + 'px)"></i></div><div class="pk-cap">' + cap + "</div></div>";
        };
        const trig = (i, cap) => '<div><div class="pk-trig"><i style="height:' + Math.round(val(i) * 100) + '%"></i></div><div class="pk-cap">' + cap + "</div></div>";
        h += '<div class="pk-rig">' + trig(6, "LT") + well(0, 10, "Left stick") + well(2, 11, "Right stick") + trig(7, "RT") + "</div>";
        h += '<div class="pk-keys">';
        [0, 1, 2, 3, 4, 5, 8, 9, 12, 13, 14, 15].forEach((i) => {
          h += '<span class="pk-key' + (on(i) ? " pk-hit" : "") + '">' + NAMES[i] + "</span>";
        });
        h += "</div>";
      } else {
        const down = [], axes = [];
        for (let i = 0; i < p.buttons.length; i++) if (on(i)) down.push(i);
        for (let k = 0; k < p.axes.length; k++) axes.push(k + ": " + (p.axes[k] >= 0 ? "+" : "") + p.axes[k].toFixed(2));
        h += '<div class="pk-raw">buttons held: <b>' + (down.length ? down.join(", ") : "none") + "</b><br>axes: <b>" + axes.join(" &nbsp; ") + "</b></div>";
      }
      const others = this.pads().filter((q) => q.index !== p.index);
      if (others.length) {
        h += '<div class="pk-raw">Also seen, not in use: <b>' + others.map((q) => esc(this.name(q))).join("</b>, <b>") +
          "</b>. Press a button on one to switch to it.</div>";
      }
      return h;
    }
  };

  window.PadKit = PadKit;
})();
