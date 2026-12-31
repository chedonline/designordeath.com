/* DESIGN OR DEATH — microgame registry.
   Each microgame is a factory:  create(stage, ctx) -> { destroy() }
     stage : the #stage DOM element to render into
     ctx   : { difficulty, rng, content, onDrag, judge(r, note), score(n, note), win(), lose() }
   The ENGINE owns the clock. A microgame renders + wires input, then settles
   exactly once (extra calls are ignored by the engine):
     judge(r, note)  how far off the player was, as a share of what the game
                     allows: 0 is perfect, 1 is the edge of a pass, more is a miss
     score(n, note)  an eye score out of 100, for games you can't be "close" in
     win() / lose()  plain 100 or 0
   `note` is the short reading shown to the player ("3 px off").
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
  // "7 px too low": how far, and which way the bigger part of the slip went.
  const pxOff = (dx, dy) => {
    const v = Math.hypot(dx, dy || 0);
    if (v < 1) return "under 1 px off";
    return Math.round(v) + " px too " + (Math.abs(dx) >= Math.abs(dy || 0)
      ? (dx < 0 ? "far left" : "far right") : (dy < 0 ? "high" : "low"));
  };

  // ---- the player's own answer, kept beside the right one ----
  // Red is where you left it, black is where it belongs. Skipped when the answer
  // was spot on (r under a third scores 90 or more): there is nothing to see.
  const showsMiss = (r) => r > 1 / 3;
  // A red copy of a piece exactly where it stands, behind everything in its
  // block. Call it before the piece moves to its true place.
  function leaveGhost(node) {
    const g = node.cloneNode(true), at = node.getBoundingClientRect();
    g.classList.add("mg-ghost");
    g.setAttribute("aria-hidden", "true");
    g.style.cssText += ";position:absolute;left:0;top:0;transform:none;width:" + at.width + "px;height:" + at.height + "px";
    node.parentNode.insertBefore(g, node);
    const from = g.getBoundingClientRect();
    g.style.left = (at.left - from.left) + "px"; g.style.top = (at.top - from.top) + "px";
    return g;
  }
  // The hint line turns into the key to the answer. Its height is held, so
  // nothing on the stage moves while the player is looking.
  function explain(root, text) {
    const hint = root.querySelector(".mg-hint");
    hint.style.minHeight = hint.offsetHeight + "px";
    hint.textContent = text;
    hint.classList.add("mg-teach");
  }
  // Choice games: the pen rings the right one, and a wrong one gets a skull.
  function markChoice(right, wrong) {
    right.classList.add("mg-right"); right.insertAdjacentHTML("beforeend", Pen.ring());
    if (wrong) { wrong.classList.add("mg-wrong"); wrong.insertAdjacentHTML("beforeend", Pen.miss()); }
    Pen.fit();
  }
  const RED_IS_YOURS = "Red is yours. Black is right.";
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
  // pointer you drag each piece as often as you like, then press Lock in.
  //   o.nodes [a, b] · o.move(i, dx, dy) px · o.reset() · o.finish()
  function twoHands(ctx, o) {
    const both = ctx.twin && ctx.input === "pad";
    const seq = !both && ctx.input !== "pointer";
    let active = 0, touched = false, done = false;
    const focus = (i) => o.nodes.forEach((n, k) => n.classList.toggle("mg-idle", i >= 0 && k !== i));
    if (seq) focus(0);
    const end = () => { if (done) return; done = true; focus(-1); o.finish(); };
    const mv = (i, dx, dy) => { if (done || (!dx && !dy)) return; touched = true; o.move(i, dx, dy); };
    const detach = o.nodes.map((n, i) => {
      let lx = 0, ly = 0;
      return drag2d(n, {
        onMove(dx, dy) { mv(i, dx - lx, dy - ly); lx = dx; ly = dy; },
        onEnd(dx, dy) { mv(i, dx - lx, dy - ly); lx = ly = 0; }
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
      // all = the Lock in button: everything is already placed
      confirm(all) {
        if (done) return;
        if (both || all || active === 1) end(); else { active = 1; focus(1); }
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
  // How different two colors look. OKLab is built so that equal distances look
  // equally far apart, which plain RGB numbers and hue degrees are not.
  function oklab(css) {
    const c = css.match(/[\d.]+/g).map((x) => {
      const k = x / 255;
      return k <= 0.04045 ? k / 12.92 : Math.pow((k + 0.055) / 1.055, 2.4);
    });
    const l = Math.cbrt(0.4122214708 * c[0] + 0.5363325363 * c[1] + 0.0514459929 * c[2]);
    const m = Math.cbrt(0.2119034982 * c[0] + 0.6806995451 * c[1] + 0.1073969566 * c[2]);
    const s = Math.cbrt(0.0883024619 * c[0] + 0.2817188376 * c[1] + 0.6299787005 * c[2]);
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  }
  function looksOff(a, b) {
    const p = oklab(a), q = oklab(b);
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  }
  // hsl(h, 55%, 55%) as "rgb(r,g,b)": the ODD ONE! tiles.
  const tileRgb = (h) => {
    const v = 0.55 + 0.55 * 0.45;
    return hsvRgb(h, 2 * (1 - 0.55 / v), v);
  };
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
        // allowed slip is a share of the type size, so a phone is as hard as a desktop
        const tol = fs * Math.max(0.056, 0.14 - (ctx.difficulty - 1) * 0.021);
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
        wrap.appendChild(el("div", "mg-hint", twoHint(ctx, "Drag both loose letters back into place.", "letter", "set")));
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
            const miss = offs.map(o => Math.hypot(o[0], o[1])), w = miss[0] >= miss[1] ? 0 : 1;
            targets.forEach((t, i) => {
              if (showsMiss(miss[i] / tol)) leaveGhost(t);
              t.style.transform = "translate(0px,0px)"; t.classList.add("kern-fix");
            });
            if (showsMiss(miss[w] / tol)) explain(wrap, RED_IS_YOURS);
            ctx.judge(miss[w] / tol, pxOff(offs[w][0], offs[w][1]));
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
        // four more that stay put, so the edge to match is plain and red reads as the odd one
        // out. Drawn last: the day's puzzle is the same with or without them.
        [0, 2, 4, 5].forEach((at, k) => {
          const bar = el("div", "align-bar");
          if (horiz) bar.style.width = Math.round(rand(ctx.rng, 42, 96)) + "%";
          else bar.style.height = Math.round(rand(ctx.rng, 46, 128)) + "px";
          stack.insertBefore(bar, stack.children[at + k] || null);
        });
        wrap.appendChild(stack);
        wrap.appendChild(el("div", "mg-hint", twoHint(ctx, "Drag the two red bars into line with the black ones.", "red one", "set")));
        stage.appendChild(wrap);

        const show = (i) => { strays[i].style.transform = horiz ? "translateX(" + offs[i] + "px)" : "translateY(" + offs[i] + "px)"; };
        show(0); show(1);
        return twoHands(ctx, {
          nodes: strays,
          move(i, dx, dy) { offs[i] = clamp(offs[i] + (horiz ? dx : dy), -maxWrong * 2, maxWrong * 2); show(i); },
          reset() { offs[0] = start[0]; offs[1] = start[1]; show(0); show(1); },
          finish() {
            const w = Math.abs(offs[0]) >= Math.abs(offs[1]) ? 0 : 1, r = Math.abs(offs[w]) / tol;
            strays.forEach((s, i) => {
              if (showsMiss(Math.abs(offs[i]) / tol)) leaveGhost(s);
              s.style.transform = "translate(0px,0px)"; s.classList.add("align-fix");
            });
            if (showsMiss(r)) explain(wrap, RED_IS_YOURS);
            ctx.judge(r, horiz ? pxOff(offs[w], 0) : pxOff(0, offs[w]));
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
        arena.classList.add("field");                         // the box it is centered in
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
          "Center the badge in the box, then the arrow in the badge.",
          ctx.twin ? "left stick: the badge · right stick: the arrow · RT or Ⓐ to set"
                   : "stick moves the badge · Ⓐ for the arrow · Ⓐ to set",
          "arrows move the badge · Enter for the arrow · Enter to set"));
        arena.appendChild(hint);
        const cross = el("div", "center-cross");
        cross.appendChild(el("div", "center-cross-v"));
        cross.appendChild(el("div", "center-cross-h"));
        arena.appendChild(cross);

        const ghosts = [];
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
            const offOut = Math.hypot(ox, oy), offIn = Math.hypot(mx + cen[0], my + cen[1]);
            const rOut = offOut / tol, rIn = offIn / tolIn;
            const note = rIn > rOut ? "arrow " + pxOff(mx + cen[0], my + cen[1]) : "badge " + pxOff(ox, oy);
            // the badge as it was left, and the arrow as it was left inside the badge
            if (showsMiss(rOut)) {
              const g = badge.cloneNode(false);
              g.classList.add("mg-ghost", "center-ghost");
              arena.insertBefore(g, badge); ghosts.push(g);
            }
            if (showsMiss(rIn)) {
              const g = mark.cloneNode(true);
              g.classList.add("mg-ghost", "center-ghost-mark");
              g.style.transform = "translate(-50%,-50%) translate(" + mx + "px," + my + "px)";
              arena.insertBefore(g, mark); ghosts.push(g);
            }
            if (ghosts.length) explain(arena, "Red is yours. Black and white are right.");
            ox = 0; oy = 0; mx = -cen[0]; my = -cen[1];        // teach: snap both to true center
            badge.classList.add("center-fix");
            mark.classList.add("center-fix");
            place();
            cross.classList.add("show");
            ctx.judge(Math.max(rOut, rIn), note);
          }
        });
        return {
          destroy() { arena.classList.remove("field"); hands.destroy(); badge.remove(); mark.remove(); hint.remove(); cross.remove(); ghosts.forEach(g => g.remove()); },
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
        // Lightness alone doesn't decide what reads: a mid blue can beat a dark
        // yellow. Judge by real contrast with the white type, and deepen the
        // answer until it clearly leads.
        const contrast = (c) => 1.05 / (hslLum(c.h, c.s, c.l) + 0.05);
        const rival = Math.max.apply(null, chips.filter((c, i) => i !== correctIdx).map(contrast));
        while (chips[correctIdx].l > 3 && contrast(chips[correctIdx]) < rival * 1.3) chips[correctIdx].l--;

        const wrap = el("div", "pick-wrap");
        wrap.appendChild(el("div", "mg-hint mg-hint-top", how(ctx,
          "White type on four colors. Tap the one that is easiest to read.",
          "White type on four colors. Move to the easiest one to read · Ⓐ",
          "White type on four colors. Arrows to the easiest one to read · Enter")));
        const row = el("div", "pick-row");
        let answered = false, focus = -1, touched = false;
        function choose(i) {
          if (answered) return; answered = true;
          const won = i === correctIdx;
          setFocus(-1);
          markChoice(row.children[correctIdx], won ? null : row.children[i]);
          // the reason, on the chips themselves: how far each color stands off the white
          chips.forEach((c, k) => { if (k !== i || won) row.children[k].firstChild.nodeValue = contrast(c).toFixed(1); });
          explain(wrap, "The number is contrast with white. The highest reads best.");
          const got = contrast(chips[i]), best = contrast(chips[correctIdx]);
          ctx.score(won ? 100 : Math.round(60 * got / best), got.toFixed(1) + " : 1 contrast");
        }
        function setFocus(i) {
          focus = i;
          for (let k = 0; k < row.children.length; k++) row.children[k].classList.toggle("mg-focus", k === i);
        }
        chips.forEach((c, i) => {
          const chip = el("button", "pick-chip", "Aa");
          chip.tabIndex = -1;
          chip.style.background = "hsl(" + c.h + "," + c.s + "%," + c.l + "%)";
          chip.addEventListener("pointerdown", (e) => { e.preventDefault(); if (!answered) { touched = true; setFocus(i); } });
          row.appendChild(chip);
        });
        wrap.appendChild(row);
        stage.appendChild(wrap);
        if (ctx.input !== "pointer") setFocus(0);
        ctx.controls({
          step(dx, dy) {
            if (answered) return;
            touched = true;
            const d = dx || dy;
            setFocus(focus < 0 ? 0 : (focus + d + n) % n);
          },
          confirm() { if (focus >= 0) choose(focus); }
        });
        return { destroy() {}, timeUp() { if (touched && focus >= 0) choose(focus); } };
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
        // The step is set by how different the two tiles look, not by degrees:
        // 20 degrees is plain to see among blues and nearly invisible among greens.
        const step = Math.max(0.032, 0.125 - (ctx.difficulty - 1) * 0.018);
        const way = sign(ctx.rng);
        let delta = 1;
        while (delta < 120 && looksOff(tileRgb(baseH), tileRgb(baseH + way * delta)) < step) delta++;
        const oddH = baseH + way * delta;

        const wrap = el("div", "odd-wrap");
        wrap.appendChild(el("div", "mg-hint mg-hint-top", how(ctx,
          "Tap the tile that’s different.",
          "move to the tile that's different · Ⓐ",
          "arrows to the tile that's different · Enter")));
        const grid = el("div", "odd-grid");
        grid.style.gridTemplateColumns = "repeat(" + cols + ", 1fr)";
        grid.style.maxWidth = Math.min(340, cols * 78) + "px";
        let answered = false, focus = -1, touched = false;
        function choose(i) {
          if (answered) return; answered = true;
          const won = i === oddIdx;
          setFocus(-1);
          markChoice(grid.children[oddIdx], won ? null : grid.children[i]);
          ctx.score(won ? 100 : 0, won ? delta + "° of hue apart" : "that one matched");
        }
        function setFocus(i) {
          focus = i;
          for (let k = 0; k < grid.children.length; k++) grid.children[k].classList.toggle("mg-focus", k === i);
        }
        for (let i = 0; i < total; i++) {
          const t = el("button", "odd-tile");
          t.tabIndex = -1;
          t.style.background = tileRgb(i === oddIdx ? oddH : baseH);
          t.addEventListener("pointerdown", (e) => { e.preventDefault(); if (!answered) { touched = true; setFocus(i); } });
          grid.appendChild(t);
        }
        wrap.appendChild(grid);
        stage.appendChild(wrap);
        const mid = Math.floor(total / 2);                   // start in the middle: fair to every tile
        if (ctx.input !== "pointer") setFocus(mid);
        ctx.controls({
          step(dx, dy) {
            if (answered) return;
            touched = true;
            if (focus < 0) { setFocus(mid); return; }
            const c = clamp(focus % cols + dx, 0, cols - 1);
            const r = clamp(Math.floor(focus / cols) + dy, 0, cols - 1);
            setFocus(r * cols + c);
          },
          confirm() { if (focus >= 0) choose(focus); }
        });
        return { destroy() {}, timeUp() { if (touched && focus >= 0) choose(focus); } };
      }
    }

  };

  // ---------- COLOR wheel (theory) — COMPLEMENT! / TRIAD! ----------
  // One hue+saturation wheel; the mode changes what you're looking for. The
  // correct spot is never marked — you reason it from color theory. Two-handed:
  //   COMPLEMENT!  left stick = hue + saturation, right stick = brightness
  //   TRIAD!       one picker per stick; find BOTH partners
  // (Pointer: drag on the wheel, brightness is the slider beside it; in TRIAD!
  //  the first touch places one picker, the next the other, then the nearest.
  //  One stick or the keyboard: do one, confirm, do the other, confirm.)
  function colorGame(mode, command, hint) {
    const duo = mode === "triad";
    return {
      id: "color-" + mode,
      command: command,
      create(stage, ctx) {
        const d = ctx.difficulty;
        const VMIN = 0.3;
        const targetH = rand(ctx.rng, 0, 360);
        const targetS = rand(ctx.rng, 0.5, 1);
        const targetV = duo ? 1 : rand(ctx.rng, 0.45, 1);
        const sols = duo
          ? [{ h: targetH + 120, s: targetS }, { h: targetH - 120, s: targetS }]
          : [{ h: targetH + 180, s: targetS }];
        const tol = Math.max(0.054, 0.125 - (d - 1) * 0.017);  // visible difference allowed (looksOff)
        const both = ctx.twin && ctx.input === "pad";          // two sticks in hand

        const wrap = el("div", "color-wrap");
        wrap.appendChild(el("div", "mg-hint mg-hint-top", hint + (duo
          ? how(ctx, ". Place both.",
              ctx.twin ? " · one stick each · RT or Ⓐ to lock" : " · place one, Ⓐ, place the other, Ⓐ",
              " · arrows, Enter, then the other, Enter")
          : how(ctx, ", just as bright.",
              ctx.twin ? " · left stick: color · right stick: brightness · RT or Ⓐ" : " · stick, Ⓐ, then brightness, Ⓐ",
              " · arrows, Enter, then brightness, Enter"))));
        const swatch = el("div", "color-target");
        swatch.style.background = hsvRgb(targetH, targetS, targetV);
        wrap.appendChild(swatch);

        const row = el("div", "color-row");
        const wheel = el("div", "color-wheel");
        // conic hue built from analytic HSV so the visual matches the math
        const stops = [];
        for (let h = 0; h <= 360; h += 30) stops.push(hsvRgb(h, 1, 1) + " " + h + "deg");
        wheel.style.background = "conic-gradient(from 90deg at 50% 50%, " + stops.join(",") + ")";
        wheel.appendChild(el("div", "color-sat"));            // radial white = desaturation
        const shade = el("div", "color-shade");               // black veil = brightness (HSV value)
        wheel.appendChild(shade);
        const pickers = sols.map((_, i) => {
          const p = el("div", "color-picker" + (i ? " color-picker-2" : ""));
          wheel.appendChild(p);
          return p;
        });
        wheel.appendChild(el("div", "color-reach"));           // a press just outside the rim still counts
        const markers = sols.map(() => {                      // teach-on-miss: true answers
          const m = el("div", "color-marker");
          wheel.appendChild(m);
          return m;
        });
        row.appendChild(wheel);
        let slider = null, knob = null, vMark = null;
        if (!duo) {
          slider = el("div", "color-val");
          knob = el("div", "color-val-knob");
          vMark = el("div", "color-val-mark");
          slider.appendChild(vMark); slider.appendChild(knob);
          row.appendChild(slider);
        }
        wrap.appendChild(row);
        stage.appendChild(wrap);

        const R = wheel.clientWidth / 2 || 120;
        const toXY = (h, s) => ({ x: Math.cos(h * DEG) * s * R, y: Math.sin(h * DEG) * s * R });
        const fromXY = (x, y) => {
          const dist = Math.hypot(x, y);
          return { h: ((Math.atan2(y, x) / DEG) + 360) % 360, s: Math.min(1, dist / R) };
        };
        const vPos = (val) => ((1 - val) / (1 - VMIN) * 100) + "%";
        // brightness always starts clearly wrong, so the second hand has a job
        const vStart = duo ? 1 : (targetV > 0.72 ? 0.45 : 1);
        const cur = sols.map(() => ({ h: 0, s: 0 }));
        const placed = sols.map(() => false);
        let v = vStart, active = 0, settled = false, touched = false;
        const draw = () => {
          cur.forEach((c, i) => {
            const p = toXY(c.h, c.s);
            pickers[i].style.transform = "translate(-50%,-50%) translate(" + p.x + "px," + p.y + "px)";
            pickers[i].style.background = hsvRgb(c.h, c.s, v);
          });
          shade.style.opacity = String(1 - v);
          if (knob) knob.style.top = vPos(v);
          wheel.dataset.v = v.toFixed(3);                      // test hook
        };
        draw();
        // test/teach hooks: pixel offset of each correct answer, and the right brightness
        const sx = sols.map(so => toXY(so.h, so.s));
        wheel.dataset.sol = Math.round(sx[0].x) + "," + Math.round(sx[0].y);
        if (duo) wheel.dataset.sol2 = Math.round(sx[1].x) + "," + Math.round(sx[1].y);
        wheel.dataset.solv = targetV.toFixed(3);

        // Judged by how far apart the two colors look. The note names whichever of
        // hue, strength and brightness accounts for most of that.
        const rgb = (c, val) => hsvRgb(c.h, c.s, val);
        const miss = (c, so) => {
          const want = rgb(so, targetV), dh = hueDiff(c.h, so.h), weak = Math.min(c.s, so.s);
          const lab = oklab(want), allowed = Math.min(tol, 0.75 * Math.hypot(lab[1], lab[2]));   // plain grey never passes
          const parts = [
            [looksOff(hsvRgb(c.h, weak, targetV), hsvRgb(so.h, weak, targetV)), "hue " + Math.round(dh) + "° off"],
            [looksOff(hsvRgb(so.h, c.s, targetV), want), c.s < so.s ? "too pale" : "too strong"],
            [looksOff(hsvRgb(so.h, so.s, v), want), v < targetV ? "too dark" : "too bright"]
          ];
          return [looksOff(rgb(c, v), want) / allowed, worstOf(parts)[1]];
        };
        const worstOf = (list) => list.reduce((a, b) => (b[0] > a[0] ? b : a));
        function finish() {
          if (settled) return; settled = true;
          let off, mine = cur;                                 // mine[i] answers sols[i]
          if (duo) {                                           // either picker may take either partner
            const one = worstOf([miss(cur[0], sols[0]), miss(cur[1], sols[1])]);
            const two = worstOf([miss(cur[1], sols[0]), miss(cur[0], sols[1])]);
            if (two[0] < one[0]) mine = [cur[1], cur[0]];
            off = one[0] <= two[0] ? one : two;
          } else off = miss(cur[0], sols[0]);
          markers.forEach((m, i) => {                          // reveal the true answers
            m.style.transform = "translate(-50%,-50%) translate(" + sx[i].x + "px," + sx[i].y + "px)";
            m.classList.add("show");
          });
          if (vMark) { vMark.style.top = vPos(targetV); vMark.classList.add("show"); }
          pickers.forEach(p => p.classList.add(off[0] <= 1 ? "color-good" : "color-bad"));
          if (showsMiss(off[0])) {                             // yours and the answer, either side of the given color
            [["yours", mine, v], ["right", sols, targetV]].forEach(side => {
              const chip = el("div", "color-side color-" + side[0]);
              const fill = el("div", "color-side-fill");
              side[1].forEach(c => { const n = el("i"); n.style.background = rgb(c, side[2]); fill.appendChild(n); });
              chip.appendChild(fill); chip.appendChild(el("span", "", side[0]));
              swatch.appendChild(chip);
            });
            explain(wrap, duo ? "The dashed rings mark the right spots." : "The dashed marks show the right spot and brightness.");
          }
          ctx.judge(off[0], off[1]);
        }
        const setV = (dv) => { if (settled || !dv) return; touched = true; v = clamp(v + dv, VMIN, 1); draw(); };

        // pointer on the wheel: carries a picker. Nothing settles until you lock in.
        let grab = 0;
        function locate(e) {
          const r = wheel.getBoundingClientRect();
          let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
          const dist = Math.hypot(dx, dy);
          if (dist > R) { dx = dx * R / dist; dy = dy * R / dist; }
          return { x: dx, y: dy };
        }
        const put = (e) => { const p = locate(e); cur[grab] = fromXY(p.x, p.y); placed[grab] = true; touched = true; draw(); };
        function down(e) {
          if (settled) return;
          try { wheel.setPointerCapture(e.pointerId); } catch (_) {}
          e.preventDefault();
          grab = 0;
          if (duo) {
            if (!placed[0]) grab = 0;
            else if (!placed[1]) grab = 1;
            else {
              const p = locate(e), a = toXY(cur[0].h, cur[0].s), b = toXY(cur[1].h, cur[1].s);
              grab = Math.hypot(p.x - a.x, p.y - a.y) <= Math.hypot(p.x - b.x, p.y - b.y) ? 0 : 1;
            }
          }
          put(e);
        }
        function move(e) { if (settled || e.buttons === 0) return; put(e); }
        wheel.style.touchAction = "none";
        wheel.addEventListener("pointerdown", down);
        wheel.addEventListener("pointermove", move);
        // pointer on the slider: brightness
        function slide(e) {
          if (settled || (e.type === "pointermove" && e.buttons === 0)) return;
          const r = slider.getBoundingClientRect();
          if (e.type === "pointerdown") { try { slider.setPointerCapture(e.pointerId); } catch (_) {} e.preventDefault(); }
          touched = true;
          v = clamp(1 - (e.clientY - r.top) / r.height * (1 - VMIN), VMIN, 1);
          draw();
        }
        if (slider) { slider.addEventListener("pointerdown", slide); slider.addEventListener("pointermove", slide); }

        // Controller: a stick IS the wheel — direction = hue, tilt = saturation.
        // D-pad / arrows walk the picker a pixel at a time for the fine work.
        const prevMag = [0, 0];
        const point = (which, i, x, y, on) => {
          if (!on) { prevMag[which] = 0; return; }
          const mag = Math.hypot(x, y);
          const letGo = mag < prevMag[which] - 0.08;           // springing back: keep the spot
          prevMag[which] = mag;
          if (letGo) return;
          touched = true; placed[i] = true;
          cur[i] = { h: ((Math.atan2(y, x) / DEG) + 360) % 360, s: Math.min(1, mag) };
          draw();
        };
        ctx.controls({
          stick(x, y, on) {
            if (settled) return;
            if (duo) point(0, both ? 0 : active, x, y, on);
            else if (both || active === 0) point(0, 0, x, y, on);
          },
          stick2(x, y, on) { if (!settled && duo) point(1, 1, x, y, on); },
          nudge(dx, dy, f) {
            if (settled) return;
            if (!duo && active === 1) { setV(-dy / 260); return; }   // one stick / keys: brightness turn
            const kx = f ? f.kx : 0, ky = f ? f.ky : 0;
            if (!kx && !ky) return;
            touched = true;
            const i = duo ? active : 0, p = toXY(cur[i].h, cur[i].s);
            let x = p.x + kx, y = p.y + ky;
            const dist = Math.hypot(x, y);
            if (dist > R) { x = x * R / dist; y = y * R / dist; }
            cur[i] = fromXY(x, y); placed[i] = true;
            draw();
          },
          nudge2(dx, dy) { if (!duo) setV(-dy / 260); },         // right stick: up = brighter
          cancel() {
            if (settled) return;
            cur.forEach((c, i) => { c.h = 0; c.s = 0; placed[i] = false; });
            v = vStart; active = 0; draw();
          },
          // all = the Lock in button. Two sticks do everything at once; one stick / keys take turns
          confirm(all) {
            if (settled) return;
            if (both || all || active === 1) finish(); else active = 1;
          }
        });
        return { timeUp() { if (touched) finish(); }, destroy() {
          wheel.removeEventListener("pointerdown", down);
          wheel.removeEventListener("pointermove", move);
        } };
      }
    };
  }
  const cc = colorGame("complement", "COMPLEMENT!", "Find the color opposite this one on the wheel");
  const ct = colorGame("triad", "TRIAD!", "Find the two colors a third of the wheel away from this one");
  MICROGAMES[cc.id] = cc;
  MICROGAMES[ct.id] = ct;

  // ---------- MIX! — two lights, one per hand; make the colour ----------
  // Two coloured lights and a target. The left hand raises or lowers one light,
  // the right hand the other; they add like light does (red + green = yellow).
  // Your mix sits right under the target, so the only tool is your eye. The
  // lights and the recipe change every round.
  MICROGAMES.mix = {
    id: "mix",
    command: "MIX!",
    create(stage, ctx) {
      const d = ctx.difficulty;
      const H = 200;                                           // bar height, px
      const rgbOf = (h) => hsvRgb(h, 1, 1).match(/\d+/g).map(Number);
      let lights;
      if (d < 2) {                                             // early rounds: two of red / green / blue
        const i = Math.floor(ctx.rng() * 3);
        lights = [rgbOf(i * 120), rgbOf(((i + 1 + Math.floor(ctx.rng() * 2)) % 3) * 120)];
      } else {
        const h = rand(ctx.rng, 0, 360);
        lights = [rgbOf(h), rgbOf(h + rand(ctx.rng, 80, 180))];
      }
      const want = [rand(ctx.rng, 0.25, 1), rand(ctx.rng, 0.25, 1)];
      if (Math.max(want[0], want[1]) < 0.6) want[ctx.rng() < 0.5 ? 0 : 1] = rand(ctx.rng, 0.7, 1);
      const tol = Math.max(0.035, 0.083 - (d - 1) * 0.013);    // visible difference allowed (looksOff)
      const css = (c) => "rgb(" + c.join(",") + ")";
      const mixOf = (lv) => css([0, 1, 2].map(k => Math.min(255, Math.round(lights[0][k] * lv[0] + lights[1][k] * lv[1]))));

      const wrap = el("div", "mix-wrap");
      wrap.appendChild(el("div", "mg-hint mg-hint-top", twoHint(ctx,
        "Slide both lights until the bottom color matches the top.", "light", "lock")));
      const row = el("div", "mix-row");
      const chips = el("div", "mix-chips");
      const target = el("div", "mix-chip"), mine = el("div", "mix-chip");
      target.style.background = mixOf(want);
      chips.appendChild(target); chips.appendChild(mine);
      const bars = lights.map((c) => {
        const bar = el("div", "mix-bar");
        const fill = el("div", "mix-fill"); fill.style.background = css(c);
        bar.appendChild(fill); bar.appendChild(el("div", "mix-mark"));
        return bar;
      });
      row.appendChild(bars[0]); row.appendChild(chips); row.appendChild(bars[1]);
      wrap.appendChild(row);
      stage.appendChild(wrap);

      const level = [0, 0];
      const show = () => {
        bars.forEach((b, i) => {
          b.firstChild.style.height = (level[i] * 100) + "%";
          b.dataset.level = level[i].toFixed(3); b.dataset.sol = want[i].toFixed(3);   // test hooks
        });
        mine.style.background = mixOf(level);
      };
      show();
      return twoHands(ctx, {
        nodes: bars,
        move(i, dx, dy) { level[i] = clamp(level[i] - dy / H, 0, 1); show(); },
        reset() { level[0] = 0; level[1] = 0; show(); },
        finish() {
          const r = looksOff(mixOf(level), mixOf(want)) / tol;
          // name the light that throws the mix off most when it alone is wrong
          const alone = [looksOff(mixOf([level[0], want[1]]), mixOf(want)), looksOff(mixOf([want[0], level[1]]), mixOf(want))];
          const w = alone[0] >= alone[1] ? 0 : 1, gap = Math.round((level[w] - want[w]) * 100);
          bars.forEach((b, i) => {
            b.lastChild.style.bottom = (want[i] * 100) + "%";
            b.lastChild.classList.add("show");
          });
          if (showsMiss(r)) explain(wrap, "Yours is the bottom color. The dashed lines are the right levels.");
          ctx.judge(r, gap ? (w ? "right" : "left") + " light " + Math.abs(gap) + "% too " + (gap > 0 ? "high" : "low") : "no visible difference");
        }
      });
    }
  };

  // ---------- HALVE! — one cut, two equal halves, judged by area ----------
  // No midline, no ruler. Two-handed: the blade has two ends, each on its own
  // upright rail, so an end only goes up or down. Together they set where the cut
  // falls and how it leans. Any line that splits the area
  // evenly wins. The shape and its rotation change every round.
  // (Touch / mouse: drag an end, or the blade itself, then Lock in. One stick or the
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
    create(stage, ctx) {
      const d = ctx.difficulty;
      const names = d < 2 ? ["rect", "circle", "triangle", "trapezoid"] : Object.keys(HALVE_SHAPES);
      const rot = (d < 2 ? pick(ctx.rng, [0, 90, 180, 270]) : rand(ctx.rng, 0, 360)) * DEG;
      const cr = Math.cos(rot), sr = Math.sin(rot);
      const pts = HALVE_SHAPES[pick(ctx.rng, names)].map(p => [p[0] * cr - p[1] * sr, p[0] * sr + p[1] * cr]);
      const tol = Math.max(3, 8 - (d - 1) * 1.25);            // percentage points off 50/50
      const total = polyArea(pts);
      const LIM = 140, RAIL = 132;                             // how far an end travels, and where the rails stand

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
        // where that line meets each rail
        const y = (x) => clamp((t0 - c.nx * x) / c.ny, -LIM, LIM);
        A = [-RAIL, y(-RAIL)]; B = [RAIL, y(RAIL)];
        // a steep line can be flattened by the end of a rail: keep the start clearly off the half
        const off = () => { const k = cutOf(A, B); return frac(k, k.t) - 0.5; };
        for (let i = 0, way = off() < 0 ? -1 : 1; i < 40 && Math.abs(off()) < 0.2; i++) { A = [-RAIL, clamp(A[1] + way * 4, -LIM, LIM)]; B = [RAIL, clamp(B[1] + way * 4, -LIM, LIM)]; }
      })();
      const startA = A, startB = B;

      const wrap = el("div", "halve-wrap");
      const svg = svgEl("svg", { viewBox: "-150 -150 300 300", class: "halve-svg" });
      const shape = svgEl("polygon", { class: "halve-shape", points: ptsAttr(pts) });
      const blade = svgEl("line", { class: "halve-blade" });
      const rails = [-RAIL, RAIL].map(x => svgEl("line", { class: "halve-rail", x1: x, x2: x, y1: -LIM, y2: LIM }));
      const hand = () => { const g = svgEl("g", { class: "halve-hand" }); g.appendChild(svgEl("circle", { r: 14 })); g.appendChild(svgEl("path", { d: "M-5 -5H5M-5 0H5M-5 5H5" })); return g; };
      const handA = hand(), handB = hand();
      rails.forEach(n => svg.appendChild(n));
      svg.appendChild(shape); svg.appendChild(blade); svg.appendChild(handA); svg.appendChild(handB);
      wrap.appendChild(svg);
      const hint = el("div", "mg-hint", how(ctx,
        "Slide each end up or down. Cut the shape into two equal halves.",
        ctx.twin ? "one stick per end · RT or Ⓐ to cut" : "stick up or down moves the blade, sideways tilts it · Ⓐ to cut",
        "up and down move the blade, left and right tilt it · Enter to cut"));
      wrap.appendChild(hint);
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
        blade.setAttribute("x1", A[0]); blade.setAttribute("y1", A[1]);
        blade.setAttribute("x2", B[0]); blade.setAttribute("y2", B[1]);
        handA.setAttribute("transform", "translate(" + A + ")");
        handB.setAttribute("transform", "translate(" + B + ")");
        // test hooks: the ends, the blade's normal, and px still to travel along it
        svg.dataset.a = A[0].toFixed(2) + "," + A[1].toFixed(2);
        svg.dataset.b = B[0].toFixed(2) + "," + B[1].toFixed(2);
        svg.dataset.n = c.nx.toFixed(4) + "," + c.ny.toFixed(4);
        svg.dataset.err = ((halfAt(c) - c.t) / unit).toFixed(2);
      };
      draw();

      let settled = false, touched = false;
      // which: "a" | "b" | "all" (the whole blade, keeping its lean). dy in svg units.
      function moveEnds(which, dy) {
        if (settled || !dy) return;
        if (which === "all") dy = clamp(dy, -LIM - Math.min(A[1], B[1]), LIM - Math.max(A[1], B[1]));
        if (which !== "b") A = [A[0], clamp(A[1] + dy, -LIM, LIM)];
        if (which !== "a") B = [B[0], clamp(B[1] + dy, -LIM, LIM)];
        touched = true;
        draw();
      }
      function finish() {
        if (settled) return; settled = true;
        const c = cutOf(A, B);
        const f = frac(c, c.t), off = Math.abs(f - 0.5) * 100;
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
        if (showsMiss(off / tol)) {
          const truth = svgEl("line", { class: "halve-true" }); lineAt(truth, c, halfAt(c)); svg.appendChild(truth);
          explain(wrap, "The gap is your cut. The dashed line is the even one.");
        }
        blade.style.opacity = "0"; rails.forEach(n => n.remove());
        handA.remove(); handB.remove();
        ctx.judge(off / tol, (f * 100).toFixed(1) + " : " + (100 - f * 100).toFixed(1));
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
        // near a rail takes that end, wherever it is; the middle carries the whole blade
        let which = p[0] < -RAIL / 2 ? "a" : p[0] > RAIL / 2 ? "b" : "all";
        for (const k in grabs) if (grabs[k].which === which) which = which === "a" ? "b" : which === "b" ? "a" : which;
        grabs[e.pointerId] = { which: which, last: p };
        try { svg.setPointerCapture(e.pointerId); } catch (_) {}
        e.preventDefault();
      }
      function move(e) {
        const g = grabs[e.pointerId];
        if (!g) return;
        const p = at(e);
        moveEnds(g.which, p[1] - g.last[1]);
        g.last = p;
      }
      function up(e) { delete grabs[e.pointerId]; }
      svg.addEventListener("pointerdown", down);
      svg.addEventListener("pointermove", move);
      svg.addEventListener("pointerup", up);
      svg.addEventListener("pointercancel", up);

      ctx.controls({
        // two sticks: one for each end. One stick, d-pad or arrows: up and down slide the
        // whole blade, sideways tilts it
        nudge(dx, dy, f) {
          const kx = f ? f.kx : 0, ky = f ? f.ky : 0, whole = ctx.twin ? [kx, ky] : [dx, dy];
          moveEnds("all", whole[1] * unit);
          if (whole[0]) { moveEnds("a", -whole[0] * unit); moveEnds("b", whole[0] * unit); }
          if (ctx.twin) moveEnds("a", (dy - ky) * unit);
        },
        nudge2(dx, dy) { moveEnds("b", dy * unit); },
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
        "Drag either side until it hangs level.",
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
        if (showsMiss(off / tol)) {
          const g = frame.cloneNode(false);
          g.classList.add("mg-ghost"); wrap.insertBefore(g, frame);
          explain(wrap, "The red frame is yours. The black one is level.");
        }
        const low = yr > yl ? "right" : "left";
        frame.classList.add("str-fix");
        yl = yr = (yl + yr) / 2; show();                       // teach: this is level
        ctx.judge(off / tol, off < 0.05 ? "dead level" : off.toFixed(1) + "°, " + low + " side low");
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
        touched = true;
        show();
      }
      function up() { side = ""; }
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
      wrap.appendChild(el("div", "mg-hint", twoHint(ctx, "Drag both marked lines until every gap matches.", "marked line", "set")));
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
          const w = Math.abs(offs[0]) >= Math.abs(offs[1]) ? 0 : 1, r = Math.abs(offs[w]) / tol;
          loose.forEach((n, i) => {
            if (showsMiss(Math.abs(offs[i]) / tol)) leaveGhost(n);
            n.style.transform = "translateY(0px)"; n.classList.add("lead-fix");
          });
          if (showsMiss(r)) explain(wrap, RED_IS_YOURS);
          ctx.judge(r, pxOff(0, offs[w]));
        }
      });
    }
  };

  window.MICROGAMES = MICROGAMES;
})();
