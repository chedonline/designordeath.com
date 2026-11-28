/* DESIGN OR DEATH — microgame registry.
   Each microgame is a factory:  create(stage, ctx) -> { destroy() }
     stage : the #stage DOM element to render into
     ctx   : { difficulty, rng, content, onDrag, win(), lose() }
   The ENGINE owns the clock. A microgame renders + wires input, then calls
   ctx.win() or ctx.lose() exactly once (extra calls are ignored by the engine).
   Adding a new microgame = one more entry in MICROGAMES, zero engine changes.

   Design spec (Charles, 2026-07-13): no visible target/guide where possible —
   test JUDGMENT, not mechanical matching. Vary the parameter each round so the
   player can't autopilot. Reward the eye over the ruler. */
(function () {
  "use strict";

  // ---------- tiny shared helpers (private to this module) ----------
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const rand = (rng, lo, hi) => lo + (hi - lo) * rng();
  const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
  const sign = (rng) => (rng() < 0.5 ? -1 : 1);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  // Hint wording follows whatever the player last touched.
  const how = (ctx, pointer, pad, keys) =>
    ctx.input === "pad" ? pad : ctx.input === "keys" ? keys : pointer;

  // ---- polygon maths for HALVE! ----
  const polyArea = (pts) => {
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return Math.abs(a) / 2;
  };
  // Keep the part of the polygon on one side of the line  n·p = t.
  const polyClip = (pts, nx, ny, t, below) => {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      let da = a[0] * nx + a[1] * ny - t, db = b[0] * nx + b[1] * ny - t;
      if (!below) { da = -da; db = -db; }
      if (da <= 0) out.push(a);
      if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
        const k = da / (da - db);
        out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
      }
    }
    return out;
  };
  const SVG_NS = "http://www.w3.org/2000/svg";
  const svgEl = (tag, attrs) => {
    const n = document.createElementNS(SVG_NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  };
  const ptsAttr = (pts) => pts.map(p => p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" ");

  // A 2D pointer drag (the shared ctx.onDrag is horizontal-only). Returns detach.
  function drag2d(node, handlers) {
    node.style.touchAction = "none";
    let sx = 0, sy = 0, on = false;
    function down(e) { on = true; sx = e.clientX; sy = e.clientY;
      try { node.setPointerCapture(e.pointerId); } catch (_) {} e.preventDefault(); }
    function move(e) { if (on) handlers.onMove(e.clientX - sx, e.clientY - sy); }
    function up(e) { if (!on) return; on = false; handlers.onEnd(e.clientX - sx, e.clientY - sy); }
    node.addEventListener("pointerdown", down);
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerup", up);
    node.addEventListener("pointercancel", up);
    return () => {
      node.removeEventListener("pointerdown", down);
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerup", up);
      node.removeEventListener("pointercancel", up);
    };
  }

  // Two loose pieces, two hands. With a two-stick pad the left stick carries
  // piece 0 and the right stick piece 1, and RT / Ⓐ sets both. With one stick or
  // the keyboard you place one, confirm, place the other, confirm. With a
  // pointer you drag each piece; it settles once both have been dropped.
  //   o.nodes [a, b] · o.move(i, dx, dy) px · o.reset() · o.finish()
  function twoHands(ctx, o) {
    const both = ctx.twin && ctx.input === "pad";
    const seq = !both && ctx.input !== "pointer";
    let active = 0, touched = false, done = false;
    const dropped = [false, false];
    const focus = (i) => o.nodes.forEach((n, k) => n.classList.toggle("mg-idle", i >= 0 && k !== i));
    if (seq) focus(0);
    const end = () => { if (done) return; done = true; focus(-1); o.finish(); };
    const mv = (i, dx, dy) => { if (done || (!dx && !dy)) return; touched = true; o.move(i, dx, dy); };
    const detach = o.nodes.map((n, i) => {
      let lx = 0, ly = 0;
      return drag2d(n, {
        onMove(dx, dy) { mv(i, dx - lx, dy - ly); lx = dx; ly = dy; },
        onEnd(dx, dy) {
          mv(i, dx - lx, dy - ly); lx = ly = 0;
          dropped[i] = true;
          if (dropped[0] && dropped[1]) end();
        }
      });
    });
    ctx.controls({
      nudge(dx, dy, f) {
        const kx = f ? f.kx : 0, ky = f ? f.ky : 0;
        if (!ctx.twin) { mv(active, dx, dy); return; }
        mv(active, kx, ky);                                    // d-pad / arrows
        mv(both ? 0 : active, dx - kx, dy - ky);               // left stick
      },
      nudge2(dx, dy) { mv(1, dx, dy); },
      cancel() { if (done) return; active = 0; if (seq) focus(0); o.reset(); },
      confirm() {
        if (done) return;
        if (both || active === 1) end(); else { active = 1; focus(1); }
      }
    });
    return { destroy() { detach.forEach(f => f()); }, timeUp() { if (touched) end(); } };
  }
  const twoHint = (ctx, pointer, what, verb) => how(ctx, pointer,
    ctx.twin ? "one stick per " + what + " · RT or Ⓐ to " + verb : "stick moves one · Ⓐ for the next · Ⓐ to " + verb,
    "arrows move one · Enter for the next · Enter to " + verb);

  // HSL -> contrast vs white (for PICK!).
  function hslLum(h, s, l) {
    s /= 100; l /= 100;
    const k = n => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    const lin = c => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    return 0.2126 * lin(f(0)) + 0.7152 * lin(f(8)) + 0.0722 * lin(f(4));
  }

  // HSV(0..360,0..1,0..1) -> "rgb(r,g,b)" — used by the color wheel.
  function hsvRgb(h, s, v) {
    h = ((h % 360) + 360) % 360;
    const c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c;
    let r, g, b;
    if (h < 60) { r = c; g = x; b = 0; }
    else if (h < 120) { r = x; g = c; b = 0; }
    else if (h < 180) { r = 0; g = c; b = x; }
    else if (h < 240) { r = 0; g = x; b = c; }
    else if (h < 300) { r = x; g = 0; b = c; }
    else { r = c; g = 0; b = x; }
    return "rgb(" + Math.round((r + m) * 255) + "," + Math.round((g + m) * 255) + "," + Math.round((b + m) * 255) + ")";
  }
  const hueDiff = (a, b) => { const d = Math.abs(((a - b) % 360 + 360) % 360); return Math.min(d, 360 - d); };
  const DEG = Math.PI / 180;

  const MICROGAMES = {

    // ---------- KERN! — two loose letters, one per hand; set the type ----------
    // The phrase says what to do ("TOO CLOSE", "MIND THE GAP"). Two of its
    // letters have drifted, sideways and off the baseline; put each back where
    // it belongs. Phrases live in data/content.js:  [X] marks a loose letter,
    // "/" breaks the line.
    kern: {
      id: "kern",
      command: "KERN!",
      time: 1.5,
      create(stage, ctx) {
        const c = ctx.content || {};
        let src = (c.phrases && c.phrases.length) ? pick(ctx.rng, c.phrases) : null;
        if (!src || src.split("[").length !== 3) {             // fallback: one word, two interior letters
          const w = pick(ctx.rng, c.words || ["DESIGN", "LAYOUT"]);
          const i = 1 + Math.floor(ctx.rng() * Math.max(1, w.length - 4));
          const j = Math.min(w.length - 2, i + 2);
          src = w.split("").map((ch, k) => (k === i || k === j) ? "[" + ch + "]" : ch).join("");
        }
        const longest = Math.max.apply(null, src.replace(/[\[\]]/g, "").split("/").map(r => r.length));
        const fs = clamp(Math.min(stage.clientWidth || 360, 560) / (longest * 0.72), 38, 104);
        const k = clamp(fs / 90, 0.55, 1.1);
        const tol = Math.max(4, 10 - (ctx.difficulty - 1) * 1.5);
        const maxWrong = (20 + ctx.difficulty * 5) * k;

        const wrap = el("div", "kern-wrap");
        const block = el("div", "kern-block");
        block.style.fontSize = fs.toFixed(1) + "px";
        const targets = [];
        let row = el("div", "kern-word"), loose = false;
        for (const ch of src) {
          if (ch === "/") { block.appendChild(row); row = el("div", "kern-word"); continue; }
          if (ch === "[") { loose = true; continue; }
          if (ch === "]") continue;
          const s = el("span", "kern-letter", ch === " " ? " " : ch);
          if (loose) { s.classList.add("kern-target"); targets.push(s); loose = false; }
          row.appendChild(s);
        }
        block.appendChild(row);
        wrap.appendChild(block);
        wrap.appendChild(el("div", "mg-hint", twoHint(ctx, "drag both loose letters back into place", "letter", "set")));
        stage.appendChild(wrap);

        const offs = targets.map(() => [
          sign(ctx.rng) * maxWrong * rand(ctx.rng, 0.6, 1),
          sign(ctx.rng) * maxWrong * rand(ctx.rng, 0.25, 0.6)
        ]);
        const start = offs.map(o => o.slice());
        const show = (i) => { targets[i].style.transform = "translate(" + offs[i][0] + "px," + offs[i][1] + "px)"; };
        show(0); show(1);
        const lim = maxWrong * 2.5;
        return twoHands(ctx, {
          nodes: targets,
          move(i, dx, dy) { offs[i][0] = clamp(offs[i][0] + dx, -lim, lim); offs[i][1] = clamp(offs[i][1] + dy, -lim, lim); show(i); },
          reset() { offs.forEach((o, i) => { o[0] = start[i][0]; o[1] = start[i][1]; show(i); }); },
          finish() {
            const ok = offs.map(o => Math.hypot(o[0], o[1]) <= tol);
            targets.forEach((t, i) => { t.style.transform = "translate(0px,0px)"; t.classList.add(ok[i] ? "kern-good" : "kern-fix"); });
            if (ok[0] && ok[1]) ctx.win(); else ctx.lose();
          }
        });
      }
    },

    // ---------- ALIGN! — no guide; read the group's shared edge, join it ----------
    // The group (varying sizes) establishes the alignment; one stray is off.
    // Which edge (left/right/center · top/bottom/middle) varies every round, so
    // the player must SEE the relationship — not chase a line.
    align: {
      id: "align",
      command: "ALIGN!",
      time: 1.5,
      create(stage, ctx) {
        const horiz = ctx.rng() < 0.6;                        // horizontal vs vertical alignment
        const edge = horiz ? pick(ctx.rng, ["flex-start", "flex-end", "center"])
                           : pick(ctx.rng, ["flex-start", "flex-end", "center"]);
        // five bars, two of them strays (one per hand); three stay put and set the edge
        const n = 5;
        const a = Math.floor(ctx.rng() * n);
        const b = (a + 1 + Math.floor(ctx.rng() * (n - 1))) % n;
        const strayIdx = [Math.min(a, b), Math.max(a, b)];
        const tol = Math.max(4, 10 - (ctx.difficulty - 1) * 1.5);
        const maxWrong = 24 + ctx.difficulty * 7;
        const offs = strayIdx.map(() => sign(ctx.rng) * (maxWrong * (0.6 + 0.4 * ctx.rng())));
        const start = offs.slice();

        const wrap = el("div", "align-wrap" + (horiz ? "" : " align-vert"));
        const stack = el("div", "align-stack");
        stack.style.alignItems = edge;                        // establishes the shared edge
        const strays = [];
        for (let i = 0; i < n; i++) {
          const bar = el("div", "align-bar");
          if (horiz) bar.style.width = Math.round(rand(ctx.rng, 42, 96)) + "%";
          else bar.style.height = Math.round(rand(ctx.rng, 46, 128)) + "px";
          if (strayIdx.indexOf(i) >= 0) { bar.classList.add("align-stray"); strays.push(bar); }
          stack.appendChild(bar);
        }
        wrap.appendChild(stack);
        wrap.appendChild(el("div", "mg-hint", twoHint(ctx, "drag both red ones into line with the rest", "red one", "set")));
        stage.appendChild(wrap);

        const show = (i) => { strays[i].style.transform = horiz ? "translateX(" + offs[i] + "px)" : "translateY(" + offs[i] + "px)"; };
        show(0); show(1);
        return twoHands(ctx, {
          nodes: strays,
          move(i, dx, dy) { offs[i] = clamp(offs[i] + (horiz ? dx : dy), -maxWrong * 2, maxWrong * 2); show(i); },
          reset() { offs[0] = start[0]; offs[1] = start[1]; show(0); show(1); },
          finish() {
            const ok = offs.map(o => Math.abs(o) <= tol);
            strays.forEach((s, i) => { s.style.transform = "translate(0px,0px)"; s.classList.add(ok[i] ? "align-good" : "align-fix"); });
            if (ok[0] && ok[1]) ctx.win(); else ctx.lose();
          }
        });
      }
    },

    // ---------- CENTER! — two centers, two hands; the second one is optical ----------
    // Left hand: put the badge dead-center in the bare play field (no frame).
    // Right hand: put the arrow dead-center in the badge. An arrow's weight sits
    // toward its base, so the box-centered position LOOKS off; what is judged is
    // the optical center (the triangle's centroid). Size, proportion and
    // direction change every round.
    center: {
      id: "center",
      command: "CENTER!",
      time: 1.5,
      create(stage, ctx) {
        const arena = stage.parentElement || stage;           // the visible play field
        const d = ctx.difficulty;
        const S = pick(ctx.rng, [104, 124, 148]);             // badge diameter
        const h = S * 0.42, bw = h * pick(ctx.rng, [0.9, 1.05, 1.2]);
        const rot = pick(ctx.rng, [0, 90, 180, 270]) * DEG;
        const cr = Math.cos(rot), sr = Math.sin(rot);
        const turn = (p) => [p[0] * cr - p[1] * sr, p[0] * sr + p[1] * cr];
        const tri = [[-h / 2, -bw / 2], [h / 2, 0], [-h / 2, bw / 2]].map(turn);
        const cen = turn([-h / 6, 0]);                        // centroid, from the arrow's box center
        const tol = Math.max(9, 24 - (d - 1) * 3);            // badge in field
        const tolIn = Math.max(4, 11 - (d - 1) * 2);          // arrow in badge (box-centering stops passing)

        // bound the starting offset so the badge stays fully on-field
        const rect = arena.getBoundingClientRect();
        const bound = Math.max(40, Math.min(rect.width, rect.height) / 2 - S / 2 - 16);
        const maxWrong = Math.min(bound, 50 + d * 10);
        const ang = ctx.rng() * Math.PI * 2;
        const r = maxWrong * (0.6 + 0.4 * ctx.rng());
        let ox = Math.cos(ang) * r, oy = Math.sin(ang) * r;
        // the arrow starts clearly off its optical center, somewhere inside the badge
        const L = S / 2 - h * 0.5;
        const ang2 = ctx.rng() * Math.PI * 2, r2 = rand(ctx.rng, 15, 24);
        let mx = clamp(-cen[0] + Math.cos(ang2) * r2, -L, L), my = clamp(-cen[1] + Math.sin(ang2) * r2, -L, L);
        const start = [ox, oy, mx, my];

        const badge = el("div", "center-obj center-badge" + (ctx.rng() < 0.5 ? " center-badge-sq" : ""));
        badge.style.width = S + "px"; badge.style.height = S + "px";
        const M = Math.ceil(Math.max(h, bw)) + 4;
        const mark = el("div", "center-mark");
        mark.style.width = M + "px"; mark.style.height = M + "px";
        const svg = svgEl("svg", { viewBox: (-M / 2) + " " + (-M / 2) + " " + M + " " + M, width: M, height: M });
        svg.appendChild(svgEl("polygon", { points: ptsAttr(tri) }));
        mark.appendChild(svg);
        const place = () => {
          badge.style.transform = "translate(-50%,-50%) translate(" + ox + "px," + oy + "px)";
          mark.style.transform = "translate(-50%,-50%) translate(" + (ox + mx) + "px," + (oy + my) + "px)";
          // test hook: px the arrow still has to travel to sit on its optical center
          badge.dataset.mark = (-(mx + cen[0])).toFixed(2) + "," + (-(my + cen[1])).toFixed(2);
        };
        place();
        arena.appendChild(badge);
        arena.appendChild(mark);

        const hint = el("div", "mg-hint center-hint", how(ctx,
          "drag the badge dead-center, then the arrow dead-center in it",
          ctx.twin ? "left stick: the badge · right stick: the arrow · RT or Ⓐ to set"
                   : "stick moves the badge · Ⓐ for the arrow · Ⓐ to set",
          "arrows move the badge · Enter for the arrow · Enter to set"));
        arena.appendChild(hint);
        const cross = el("div", "center-cross");
        cross.appendChild(el("div", "center-cross-v"));
        cross.appendChild(el("div", "center-cross-h"));
        arena.appendChild(cross);

        const limX = rect.width / 2 - S / 2, limY = rect.height / 2 - S / 2;
        const hands = twoHands(ctx, {
          nodes: [badge, mark],
          move(i, dx, dy) {
            if (i === 0) { ox = clamp(ox + dx, -limX, limX); oy = clamp(oy + dy, -limY, limY); }
            else { mx = clamp(mx + dx, -L, L); my = clamp(my + dy, -L, L); }
            place();
          },
          reset() { ox = start[0]; oy = start[1]; mx = start[2]; my = start[3]; place(); },
          finish() {
            const won = Math.hypot(ox, oy) <= tol && Math.hypot(mx + cen[0], my + cen[1]) <= tolIn;
            ox = 0; oy = 0; mx = -cen[0]; my = -cen[1];        // teach: snap both to true center
            badge.classList.add(won ? "center-good" : "center-fix");
            mark.classList.add("center-fix");
            place();
            cross.classList.add("show");
            if (won) ctx.win(); else ctx.lose();
          }
        });
        return {
          destroy() { hands.destroy(); badge.remove(); mark.remove(); hint.remove(); cross.remove(); },
          timeUp() { hands.timeUp(); }
        };
      }
    },

    // ---------- PICK! — tap the readable chip (contrast). Always 4 options. ----------
    pick: {
      id: "pick",
      command: "PICK!",
      create(stage, ctx) {
        const n = 4;
        const wrongLo = 60 - Math.min(18, (ctx.difficulty - 1) * 6);
        const wrongHi = 80 - Math.min(20, (ctx.difficulty - 1) * 6);
        const correctIdx = Math.floor(ctx.rng() * n);
        const chips = [];
        for (let i = 0; i < n; i++) {
          const h = Math.round(rand(ctx.rng, 0, 360));
          const s = Math.round(rand(ctx.rng, 30, 70));
          const l = i === correctIdx ? Math.round(rand(ctx.rng, 14, 26))
                                     : Math.round(rand(ctx.rng, wrongLo, wrongHi));
          chips.push({ h, s, l });
        }

        const wrap = el("div", "pick-wrap");
        wrap.appendChild(el("div", "mg-hint mg-hint-top", how(ctx,
          "tap the one you can actually read",
          "move to the one you can actually read · Ⓐ",
          "arrows to the one you can actually read · Enter")));
        const row = el("div", "pick-row");
        let answered = false, focus = -1;
        function choose(i) {
          if (answered) return; answered = true;
          const won = i === correctIdx;
          setFocus(-1);
          row.children[correctIdx].classList.add("pick-answer");
          if (!won) row.children[i].classList.add("pick-wrong");
          if (won) ctx.win(); else ctx.lose();
        }
        function setFocus(i) {
          focus = i;
          for (let k = 0; k < row.children.length; k++) row.children[k].classList.toggle("mg-focus", k === i);
        }
        chips.forEach((c, i) => {
          const chip = el("button", "pick-chip", "Aa");
          chip.tabIndex = -1;
          chip.style.background = "hsl(" + c.h + "," + c.s + "%," + c.l + "%)";
          chip.addEventListener("pointerdown", (e) => { e.preventDefault(); choose(i); });
          row.appendChild(chip);
        });
        wrap.appendChild(row);
        stage.appendChild(wrap);
        if (ctx.input !== "pointer") setFocus(0);
        ctx.controls({
          step(dx, dy) {
            if (answered) return;
            const d = dx || dy;
            setFocus(focus < 0 ? 0 : (focus + d + n) % n);
          },
          confirm() { if (focus >= 0) choose(focus); }
        });
        return { destroy() {} };
      }
    },

    // ---------- ODD ONE! — tap the tile that doesn't match ----------
    odd: {
      id: "odd",
      command: "ODD ONE!",
      create(stage, ctx) {
        const cols = Math.min(5, 3 + Math.floor((ctx.difficulty - 1) / 2));
        const total = cols * cols;
        const oddIdx = Math.floor(ctx.rng() * total);
        const baseH = Math.round(rand(ctx.rng, 0, 360));
        const s = 55, l = 55;
        const delta = Math.max(8, 40 - (ctx.difficulty - 1) * 6);
        const oddH = (baseH + sign(ctx.rng) * delta + 360) % 360;

        const wrap = el("div", "odd-wrap");
        wrap.appendChild(el("div", "mg-hint mg-hint-top", how(ctx,
          "tap the tile that's different",
          "move to the tile that's different · Ⓐ",
          "arrows to the tile that's different · Enter")));
        const grid = el("div", "odd-grid");
        grid.style.gridTemplateColumns = "repeat(" + cols + ", 1fr)";
        grid.style.maxWidth = Math.min(340, cols * 78) + "px";
        let answered = false, focus = -1;
        function choose(i) {
          if (answered) return; answered = true;
          const won = i === oddIdx;
          setFocus(-1);
          grid.children[oddIdx].classList.add("odd-answer");
          if (!won) grid.children[i].classList.add("odd-wrong");
          if (won) ctx.win(); else ctx.lose();
        }
        function setFocus(i) {
          focus = i;
          for (let k = 0; k < grid.children.length; k++) grid.children[k].classList.toggle("mg-focus", k === i);
        }
        for (let i = 0; i < total; i++) {
          const t = el("button", "odd-tile");
          t.tabIndex = -1;
          t.style.background = "hsl(" + (i === oddIdx ? oddH : baseH) + "," + s + "%," + l + "%)";
          t.addEventListener("pointerdown", (e) => { e.preventDefault(); choose(i); });
          grid.appendChild(t);
        }
        wrap.appendChild(grid);
        stage.appendChild(wrap);
        const mid = Math.floor(total / 2);                   // start in the middle: fair to every tile
        if (ctx.input !== "pointer") setFocus(mid);
        ctx.controls({
          step(dx, dy) {
            if (answered) return;
            if (focus < 0) { setFocus(mid); return; }
            const c = clamp(focus % cols + dx, 0, cols - 1);
            const r = clamp(Math.floor(focus / cols) + dy, 0, cols - 1);
            setFocus(r * cols + c);
          },
          confirm() { if (focus >= 0) choose(focus); }
        });
        return { destroy() {} };
      }
    }

  };

  // ---------- COLOR wheel (theory) — MATCH! / COMPLEMENT! / TRIAD! ----------
  // One hue+saturation wheel; the mode changes what you're tapping for. The
  // correct spot is never marked — you reason it from color theory.
  function colorGame(mode, command, hint) {
    return {
      id: "color-" + mode,
      command: command,
      create(stage, ctx) {
        const targetH = rand(ctx.rng, 0, 360);
        const targetS = rand(ctx.rng, 0.5, 1);
        let sols;
        if (mode === "match") sols = [{ h: targetH, s: targetS }];
        else if (mode === "complement") sols = [{ h: targetH + 180, s: targetS }];
        else sols = [{ h: targetH + 120, s: targetS }, { h: targetH - 120, s: targetS }];
        const hTol = Math.max(10, 26 - (ctx.difficulty - 1) * 4);
        const sTol = Math.max(0.12, 0.3 - (ctx.difficulty - 1) * 0.035);

        const wrap = el("div", "color-wrap");
        wrap.appendChild(el("div", "mg-hint mg-hint-top", hint + how(ctx,
          "", " · point the stick, Ⓐ to lock", " · arrows move, Enter to lock")));
        const swatch = el("div", "color-target");
        swatch.style.background = hsvRgb(targetH, targetS, 1);
        wrap.appendChild(swatch);

        const wheel = el("div", "color-wheel");
        // conic hue built from analytic HSV so the visual matches the math
        const stops = [];
        for (let h = 0; h <= 360; h += 30) stops.push(hsvRgb(h, 1, 1) + " " + h + "deg");
        wheel.style.background = "conic-gradient(from 90deg at 50% 50%, " + stops.join(",") + ")";
        wheel.appendChild(el("div", "color-sat"));            // radial white = desaturation
        const picker = el("div", "color-picker");
        wheel.appendChild(picker);
        const marker = el("div", "color-marker");             // teach-on-miss: true answer
        wheel.appendChild(marker);
        wrap.appendChild(wheel);
        stage.appendChild(wrap);

        const R = wheel.clientWidth / 2 || 120;
        const toXY = (h, s) => ({ x: Math.cos(h * DEG) * s * R, y: Math.sin(h * DEG) * s * R });
        const setPicker = (h, s) => {
          const p = toXY(h, s);
          picker.style.transform = "translate(-50%,-50%) translate(" + p.x + "px," + p.y + "px)";
          picker.style.background = hsvRgb(h, s, 1);
        };
        setPicker(0, 0);
        // test/teach hook: pixel offset of the (first) correct answer
        const solXY = toXY(sols[0].h, sols[0].s);
        wheel.dataset.sol = Math.round(solXY.x) + "," + Math.round(solXY.y);

        let cur = { h: 0, s: 0 }, settled = false;
        function locate(e) {
          const r = wheel.getBoundingClientRect();
          let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
          const dist = Math.hypot(dx, dy);
          if (dist > R) { dx = dx * R / dist; dy = dy * R / dist; }
          return { h: ((Math.atan2(dy, dx) / DEG) + 360) % 360, s: Math.min(1, dist / R) };
        }
        function down(e) { if (settled) return; try { wheel.setPointerCapture(e.pointerId); } catch (_) {}
          e.preventDefault(); cur = locate(e); setPicker(cur.h, cur.s); }
        function move(e) { if (settled || e.buttons === 0) return; cur = locate(e); setPicker(cur.h, cur.s); }
        function up(e) {
          if (settled) return;
          cur = locate(e); setPicker(cur.h, cur.s);
          finish();
        }
        function finish() {
          if (settled) return; settled = true;
          const won = sols.some(so => hueDiff(cur.h, so.h) <= hTol && Math.abs(cur.s - so.s) <= sTol);
          const m = toXY(sols[0].h, sols[0].s);              // reveal the true answer
          marker.style.transform = "translate(-50%,-50%) translate(" + m.x + "px," + m.y + "px)";
          marker.classList.add("show");
          picker.classList.add(won ? "color-good" : "color-bad");
          if (won) ctx.win(); else ctx.lose();
        }
        wheel.style.touchAction = "none";
        wheel.addEventListener("pointerdown", down);
        wheel.addEventListener("pointermove", move);
        wheel.addEventListener("pointerup", up);
        wheel.addEventListener("pointercancel", up);

        // Controller: the stick IS the wheel — direction = hue, tilt = saturation.
        // D-pad / arrows walk the picker a pixel at a time for the fine work.
        let touched = false, prevMag = 0;
        ctx.controls({
          stick(x, y, on) {
            if (settled) return;
            if (!on) { prevMag = 0; return; }
            const mag = Math.hypot(x, y);
            const letGo = mag < prevMag - 0.08;              // springing back: keep the spot
            prevMag = mag;
            if (letGo) return;
            touched = true;
            cur = { h: ((Math.atan2(y, x) / DEG) + 360) % 360, s: Math.min(1, mag) };
            setPicker(cur.h, cur.s);
          },
          nudge(dx, dy, f) {
            if (settled || (!f.kx && !f.ky)) return;
            touched = true;
            const p = toXY(cur.h, cur.s);
            let x = p.x + f.kx, y = p.y + f.ky;
            const d = Math.hypot(x, y);
            if (d > R) { x = x * R / d; y = y * R / d; }
            cur = { h: ((Math.atan2(y, x) / DEG) + 360) % 360, s: Math.min(1, Math.hypot(x, y) / R) };
            setPicker(cur.h, cur.s);
          },
          confirm: finish
        });
        return { timeUp() { if (touched) finish(); }, destroy() {
          wheel.removeEventListener("pointerdown", down);
          wheel.removeEventListener("pointermove", move);
          wheel.removeEventListener("pointerup", up);
          wheel.removeEventListener("pointercancel", up);
        } };
      }
    };
  }
  const cm = colorGame("match", "MATCH!", "find this exact color on the wheel");
  const cc = colorGame("complement", "COMPLEMENT!", "find this color's complement");
  const ct = colorGame("triad", "TRIAD!", "find a triad partner of this color");
  MICROGAMES[cm.id] = cm;
  MICROGAMES[cc.id] = cc;
  MICROGAMES[ct.id] = ct;

  // ---------- HALVE! — one cut, two equal halves, judged by area ----------
  // No midline, no ruler. Two-handed: the blade has two ends, the left stick
  // carries one and the right stick the other, each in any direction, so you set
  // both where the cut falls and how it leans. Any line that splits the area
  // evenly wins. The shape and its rotation change every round.
  // (Touch / mouse: drag an end, or the blade itself, then CUT. One stick or the
  // keyboard: slides the whole blade.)
  const HALVE_SHAPES = {
    rect: [[-90, -55], [90, -55], [90, 55], [-90, 55]],
    circle: Array.from({ length: 48 }, (_, i) =>
      [Math.cos(i / 48 * Math.PI * 2) * 85, Math.sin(i / 48 * Math.PI * 2) * 85]),
    triangle: [[0, -95], [100, 80], [-100, 80]],
    trapezoid: [[-50, -70], [50, -70], [105, 70], [-105, 70]],
    house: [[0, -100], [85, -25], [85, 90], [-85, 90], [-85, -25]],
    ell: [[-90, -90], [-10, -90], [-10, 10], [90, 10], [90, 90], [-90, 90]]
  };
  MICROGAMES.halve = {
    id: "halve",
    command: "HALVE!",
    time: 1.5,
    create(stage, ctx) {
      const d = ctx.difficulty;
      const names = d < 2 ? ["rect", "circle", "triangle", "trapezoid"] : Object.keys(HALVE_SHAPES);
      const rot = (d < 2 ? pick(ctx.rng, [0, 90, 180, 270]) : rand(ctx.rng, 0, 360)) * DEG;
      const cr = Math.cos(rot), sr = Math.sin(rot);
      const pts = HALVE_SHAPES[pick(ctx.rng, names)].map(p => [p[0] * cr - p[1] * sr, p[0] * sr + p[1] * cr]);
      const tol = Math.max(3, 8 - (d - 1) * 1.25);            // percentage points off 50/50
      const total = polyArea(pts);
      const LIM = 140, MIN = 40;                               // ends stay on the board, and apart

      // The cut is the whole line through the two ends: A (left hand), B (right hand).
      let A, B;
      const cutOf = (a, b) => {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
        return { nx: nx, ny: ny, t: a[0] * nx + a[1] * ny };
      };
      const frac = (c, t) => polyArea(polyClip(pts, c.nx, c.ny, t, true)) / total;
      const span = (c) => {
        let lo = Infinity, hi = -Infinity;
        pts.forEach(p => { const v = p[0] * c.nx + p[1] * c.ny; lo = Math.min(lo, v); hi = Math.max(hi, v); });
        return [lo, hi];
      };
      const halfAt = (c) => {                                  // bisect: the true half at this lean
        const s = span(c);
        let a = s[0], b = s[1];
        for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (frac(c, m) < 0.5) a = m; else b = m; }
        return (a + b) / 2;
      };

      // start: a leaning blade, clearly off the half. Early rounds lean less.
      (function () {
        const lean = (d < 2 ? rand(ctx.rng, -15, 15) : rand(ctx.rng, -55, 55)) * DEG;
        const ux = Math.cos(lean), uy = Math.sin(lean);
        const c = { nx: -uy, ny: ux }, s = span(c);
        const t0 = clamp(halfAt(c) + sign(ctx.rng) * (s[1] - s[0]) * rand(ctx.rng, 0.26, 0.42), s[0] - 8, s[1] + 8);
        const mx = c.nx * t0, my = c.ny * t0;
        A = [clamp(mx - ux * 115, -LIM, LIM), clamp(my - uy * 115, -LIM, LIM)];
        B = [clamp(mx + ux * 115, -LIM, LIM), clamp(my + uy * 115, -LIM, LIM)];
      })();
      const startA = A, startB = B;

      const wrap = el("div", "halve-wrap");
      const svg = svgEl("svg", { viewBox: "-150 -150 300 300", class: "halve-svg" });
      const shape = svgEl("polygon", { class: "halve-shape", points: ptsAttr(pts) });
      const blade = svgEl("line", { class: "halve-blade" });
      const handA = svgEl("circle", { class: "halve-hand", r: 9 });
      const handB = svgEl("circle", { class: "halve-hand", r: 9 });
      svg.appendChild(shape); svg.appendChild(blade); svg.appendChild(handA); svg.appendChild(handB);
      wrap.appendChild(svg);
      const hint = el("div", "mg-hint", how(ctx,
        "drag each end of the blade — two equal halves",
        ctx.twin ? "one stick per end · RT or Ⓐ to cut" : "stick moves the blade · Ⓐ to cut",
        "arrows move the blade · Enter to cut"));
      wrap.appendChild(hint);
      const cutBtn = el("button", "halve-cut", "CUT");
      cutBtn.type = "button";
      wrap.appendChild(cutBtn);
      stage.appendChild(wrap);

      const unit = 300 / (svg.clientWidth || 300);            // svg units per CSS px
      // draw the line  n·p = t  across the whole board
      const lineAt = (node, c, t) => {
        const px = c.nx * t, py = c.ny * t, dx = c.ny, dy = -c.nx;
        let s0 = -1e9, s1 = 1e9;
        [[px, dx], [py, dy]].forEach(v => {
          if (Math.abs(v[1]) < 1e-6) return;
          const a = (-150 - v[0]) / v[1], b = (150 - v[0]) / v[1];
          s0 = Math.max(s0, Math.min(a, b)); s1 = Math.min(s1, Math.max(a, b));
        });
        if (s0 > s1) s0 = s1 = 0;
        node.setAttribute("x1", px + dx * s0); node.setAttribute("y1", py + dy * s0);
        node.setAttribute("x2", px + dx * s1); node.setAttribute("y2", py + dy * s1);
      };
      const draw = () => {
        const c = cutOf(A, B);
        lineAt(blade, c, c.t);
        handA.setAttribute("cx", A[0]); handA.setAttribute("cy", A[1]);
        handB.setAttribute("cx", B[0]); handB.setAttribute("cy", B[1]);
        // test hooks: the ends, the blade's normal, and px still to travel along it
        svg.dataset.a = A[0].toFixed(2) + "," + A[1].toFixed(2);
        svg.dataset.b = B[0].toFixed(2) + "," + B[1].toFixed(2);
        svg.dataset.n = c.nx.toFixed(4) + "," + c.ny.toFixed(4);
        svg.dataset.err = ((halfAt(c) - c.t) / unit).toFixed(2);
      };
      draw();

      let settled = false, touched = false;
      // which: "a" | "b" | "all" (the whole blade, keeping its lean). Deltas in svg units.
      function moveEnds(which, dx, dy) {
        if (settled) return;
        let na = A, nb = B;
        if (which === "all") {
          dx = clamp(dx, -LIM - Math.min(A[0], B[0]), LIM - Math.max(A[0], B[0]));
          dy = clamp(dy, -LIM - Math.min(A[1], B[1]), LIM - Math.max(A[1], B[1]));
          na = [A[0] + dx, A[1] + dy]; nb = [B[0] + dx, B[1] + dy];
        } else {
          const p = which === "a" ? A : B;
          const q = [clamp(p[0] + dx, -LIM, LIM), clamp(p[1] + dy, -LIM, LIM)];
          if (which === "a") na = q; else nb = q;
        }
        if (Math.hypot(nb[0] - na[0], nb[1] - na[1]) < MIN) return;
        A = na; B = nb; touched = true;
        draw();
      }
      function finish() {
        if (settled) return; settled = true;
        const c = cutOf(A, B);
        const f = frac(c, c.t), pctA = Math.round(f * 100);
        const won = Math.abs(f - 0.5) * 100 <= tol;
        // the cut: two real pieces drift apart, and the split is read out
        shape.remove();
        [[true, -1], [false, 1]].forEach(side => {
          const piece = polyClip(pts, c.nx, c.ny, c.t, side[0]);
          if (piece.length < 3) return;
          const node = svgEl("polygon", { class: "halve-piece", points: ptsAttr(piece) });
          svg.insertBefore(node, blade);
          requestAnimationFrame(() => {
            node.style.transform = "translate(" + (c.nx * 7 * side[1]) + "px," + (c.ny * 7 * side[1]) + "px)";
          });
        });
        if (won) wrap.classList.add("halve-good");
        else { const truth = svgEl("line", { class: "halve-true" }); lineAt(truth, c, halfAt(c)); svg.appendChild(truth); }
        blade.style.opacity = "0";
        handA.remove(); handB.remove(); cutBtn.remove();
        hint.textContent = pctA + " : " + (100 - pctA);
        if (won) ctx.win(); else ctx.lose();
      }

      // pointer: each finger (or the mouse) takes the nearest end; away from both
      // ends it carries the whole blade. Two fingers can hold both ends at once.
      const grabs = {};
      const at = (e) => {
        const r = svg.getBoundingClientRect();
        return [(e.clientX - r.left) / r.width * 300 - 150, (e.clientY - r.top) / r.height * 300 - 150];
      };
      function down(e) {
        if (settled) return;
        const p = at(e);
        const da = Math.hypot(p[0] - A[0], p[1] - A[1]), db = Math.hypot(p[0] - B[0], p[1] - B[1]);
        let which = Math.min(da, db) > 55 ? "all" : da < db ? "a" : "b";
        for (const k in grabs) if (grabs[k].which === which) which = which === "a" ? "b" : which === "b" ? "a" : which;
        grabs[e.pointerId] = { which: which, last: p };
        try { svg.setPointerCapture(e.pointerId); } catch (_) {}
        e.preventDefault();
      }
      function move(e) {
        const g = grabs[e.pointerId];
        if (!g) return;
        const p = at(e);
        moveEnds(g.which, p[0] - g.last[0], p[1] - g.last[1]);
        g.last = p;
      }
      function up(e) { delete grabs[e.pointerId]; }
      svg.addEventListener("pointerdown", down);
      svg.addEventListener("pointermove", move);
      svg.addEventListener("pointerup", up);
      svg.addEventListener("pointercancel", up);
      cutBtn.addEventListener("click", finish);

      ctx.controls({
        // two sticks: left stick carries the left end, d-pad / arrows slide the whole blade
        nudge(dx, dy, f) {
          const kx = f ? f.kx : 0, ky = f ? f.ky : 0;
          if (!ctx.twin) { moveEnds("all", dx * unit, dy * unit); return; }
          if (kx || ky) moveEnds("all", kx * unit, ky * unit);
          if (dx - kx || dy - ky) moveEnds("a", (dx - kx) * unit, (dy - ky) * unit);
        },
        nudge2(dx, dy) { moveEnds("b", dx * unit, dy * unit); },
        cancel() { if (settled) return; A = startA; B = startB; draw(); },
        confirm: finish
      });
      return {
        timeUp() { if (touched) finish(); },
        destroy() {
          svg.removeEventListener("pointerdown", down);
          svg.removeEventListener("pointermove", move);
          svg.removeEventListener("pointerup", up);
          svg.removeEventListener("pointercancel", up);
        }
      };
    }
  };

  // ---------- STRAIGHTEN! — hang it level, one hand per side ----------
  // Two-handed: the left stick lifts or drops the left end of the frame, the
  // right stick the right end. Only LEVEL is judged; there is no horizon line,
  // so the eye does the work. Frame proportions and tilt change every round.
  // (Touch / mouse: drag either side. One stick or the keyboard: tilts it.)
  MICROGAMES.straighten = {
    id: "straighten",
    command: "STRAIGHTEN!",
    time: 1.5,
    create(stage, ctx) {
      const d = ctx.difficulty;
      const form = pick(ctx.rng, [[200, 130], [130, 180], [240, 90], [160, 160]]);
      const W = form[0], H = form[1], LIM = 70;
      const tol = Math.max(0.8, 2.4 - (d - 1) * 0.35);        // degrees off level
      const tilt = sign(ctx.rng) * rand(ctx.rng, 5, 13) * DEG;
      const base = rand(ctx.rng, -10, 10);
      let yl = base - Math.tan(tilt) * W / 2, yr = base + Math.tan(tilt) * W / 2;
      const startL = yl, startR = yr;

      const wrap = el("div", "str-wrap");
      const frame = el("div", "str-frame");
      frame.style.width = W + "px"; frame.style.height = H + "px";
      frame.appendChild(el("div", "str-art" + (ctx.rng() < 0.5 ? " str-art-round" : "")));
      wrap.appendChild(frame);
      const hint = el("div", "mg-hint str-hint", how(ctx,
        "drag one side up or down until it hangs level",
        ctx.twin ? "one stick per side · RT or Ⓐ to hang it" : "stick tilts it · Ⓐ to hang it",
        "up / down tilts it · Enter to hang it"));
      wrap.appendChild(hint);
      stage.appendChild(wrap);

      const angle = () => Math.atan2(yr - yl, W);
      const show = () => {
        frame.style.transform = "translate(-50%,-50%) translateY(" + ((yl + yr) / 2) + "px) rotate(" + angle() + "rad)";
        wrap.dataset.yl = yl.toFixed(2); wrap.dataset.yr = yr.toFixed(2);   // test hook
      };
      show();

      let settled = false, touched = false;
      function finish() {
        if (settled) return; settled = true;
        const off = Math.abs(angle() / DEG);
        const won = off <= tol;
        frame.classList.add(won ? "str-good" : "str-fix");
        yl = yr = (yl + yr) / 2; show();                       // teach: this is level
        hint.textContent = off.toFixed(1) + "° off";
        if (won) ctx.win(); else ctx.lose();
      }

      // pointer: grab whichever half you pressed, move that end
      let side = "", sy = 0, from = 0;
      function down(e) {
        if (settled) return;
        const r = wrap.getBoundingClientRect();
        side = e.clientX < r.left + r.width / 2 ? "l" : "r";
        sy = e.clientY; from = side === "l" ? yl : yr;
        try { wrap.setPointerCapture(e.pointerId); } catch (_) {}
        e.preventDefault();
      }
      function move(e) {
        if (settled || !side) return;
        const v = clamp(from + e.clientY - sy, -LIM, LIM);
        if (side === "l") yl = v; else yr = v;
        show();
      }
      function up() { if (!side) return; side = ""; finish(); }
      wrap.addEventListener("pointerdown", down);
      wrap.addEventListener("pointermove", move);
      wrap.addEventListener("pointerup", up);
      wrap.addEventListener("pointercancel", up);

      ctx.controls({
        nudge(dx, dy) { if (settled) return; touched = true; yl = clamp(yl + dy, -LIM, LIM); show(); },
        nudge2(dx, dy) { if (settled) return; touched = true; yr = clamp(yr + dy, -LIM, LIM); show(); },
        cancel() { if (settled) return; yl = startL; yr = startR; show(); },
        confirm: finish
      });
      return {
        timeUp() { if (touched) finish(); },
        destroy() {
          wrap.removeEventListener("pointerdown", down);
          wrap.removeEventListener("pointermove", move);
          wrap.removeEventListener("pointerup", up);
          wrap.removeEventListener("pointercancel", up);
        }
      };
    }
  };

  // ---------- LEAD! — even out the leading, one loose line per hand ----------
  // Five lines of type. Three hold still and set the rhythm; two have slipped up
  // or down. Put each back so every gap matches. No baseline grid is shown; type
  // size, leading and face change every round. Texts live in data/content.js.
  MICROGAMES.lead = {
    id: "lead",
    command: "LEAD!",
    time: 1.5,
    create(stage, ctx) {
      const d = ctx.difficulty;
      const texts = (ctx.content && ctx.content.texts) ||
        [["White space", "is not empty.", "It is the pause", "that lets the", "words breathe."]];
      const lines = pick(ctx.rng, texts);
      const fs = pick(ctx.rng, [22, 26, 30]);
      const lh = Math.round(fs * rand(ctx.rng, 1.25, 1.6));
      const tol = Math.max(2, 5 - (d - 1) * 0.75);
      const lim = lh * 0.9;

      const wrap = el("div", "lead-wrap");
      const block = el("div", "lead-block" + (ctx.rng() < 0.5 ? " lead-serif" : ""));
      block.style.fontSize = fs + "px"; block.style.lineHeight = lh + "px";
      const loose = [];
      lines.forEach((t, i) => {
        const row = el("div", "lead-line", t);
        if (i === 1 || i === 3) { row.classList.add("lead-loose"); loose.push(row); }
        block.appendChild(row);
      });
      wrap.appendChild(block);
      wrap.appendChild(el("div", "mg-hint", twoHint(ctx, "drag both marked lines until every gap matches", "marked line", "set")));
      stage.appendChild(wrap);

      const offs = loose.map(() => sign(ctx.rng) * lh * rand(ctx.rng, 0.28, 0.45));
      const start = offs.slice();
      const show = (i) => { loose[i].style.transform = "translateY(" + offs[i] + "px)"; };
      show(0); show(1);
      return twoHands(ctx, {
        nodes: loose,
        move(i, dx, dy) { offs[i] = clamp(offs[i] + dy, -lim, lim); show(i); },
        reset() { offs[0] = start[0]; offs[1] = start[1]; show(0); show(1); },
        finish() {
          const ok = offs.map(o => Math.abs(o) <= tol);
          loose.forEach((n, i) => { n.style.transform = "translateY(0px)"; n.classList.add(ok[i] ? "lead-good" : "lead-fix"); });
          if (ok[0] && ok[1]) ctx.win(); else ctx.lose();
        }
      });
    }
  };

  window.MICROGAMES = MICROGAMES;
})();
