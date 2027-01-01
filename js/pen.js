/* DESIGN OR DEATH — the red pen.
   Every hand-drawn mark in the game, as inline SVG strokes: the teacher's ring
   and tick, three hearts of health that go one per miss, and the skull, kept for
   the end of a run. In the answers a miss is a small skull,
   never an X: beside a number an X reads as "times". Marks draw themselves in
   (css: .pen path). They never appear on a puzzle being played.

   It is one pen, so every mark has the same line, WIDTH px on screen, whatever
   size it is drawn at. Call Pen.fit() after putting marks on the page. */
(function () {
  "use strict";

  const svg = (box, paths, cls) =>
    '<svg class="pen ' + (cls || "") + '" viewBox="' + box + '" aria-hidden="true">'
    + paths.map((d, i) => '<path pathLength="1" style="--i:' + i + '" d="' + d + '"/>').join("") + "</svg>";

  // The skull, in the order it gets drawn: head, face, teeth.
  const SKULL = [
    ["M31 79C13 71 6 54 9 38 13 17 32 6 52 7 75 8 92 24 91 46 90 63 83 72 70 80"],
    ["M37 41c-9-2-16 5-13 13 2 8 14 9 18 2 3-7 0-13-7-15",
     "M67 40c-9-1-15 6-12 14 3 7 14 7 18-1 2-7-2-12-9-13",
     "M50 62l-5 9c3 2 7 2 10 0z"],
    ["M31 79l1 22c12 4 26 4 38 0l0-21", "M44 86l0 17", "M57 86l1 17"]
  ];

  const WIDTH = 2.5;

  window.Pen = {
    // Undo each drawing's own scaling, so the line comes out WIDTH px wide.
    fit() {
      document.querySelectorAll("svg.pen").forEach((s) => {
        const box = s.getBoundingClientRect(), v = s.viewBox.baseVal;
        if (!s.clientWidth && !box.width) return;                  // on a hidden screen
        const w = s.clientWidth || box.width, h = s.clientHeight || box.height;
        s.style.setProperty("--pen", (WIDTH / Math.min(w / v.width, h / v.height)).toFixed(2));
      });
    },
    ring: () => svg("0 0 120 88", ["M58 6C22 8 3 24 4 46c1 25 27 38 60 36 33-2 54-17 52-41C114 17 88 2 50 9"], "pen-ring"),
    tick: () => svg("0 0 40 36", ["M5 20c4 3 7 7 9 12C19 20 27 10 36 4"], "pen-tick"),
    // A miss, small enough to sit beside a number: head, two eyes, two teeth.
    miss: () => svg("0 0 48 52", ["M15 38C6 34 3 26 4 19 6 9 15 3 25 4 36 4 44 12 44 22 44 30 40 35 34 38l0 10c-6 2-13 2-19 0z",
      "M16 21l1 4", "M32 21l0 4", "M25 41l0 7"], "pen-miss"),

    // One stroke under a run of days, n of 7 wide.
    run: (n) => svg("0 0 " + n * 50 + " 10", ["M5 6C" + n * 14 + " 2 " + n * 32 + " 9 " + (n * 50 - 6) + " 4"], "pen-run"),

    // Health: three hearts, one gone per miss, from the right. fresh: drain the newest.
    hearts(misses, fresh) {
      const left = 3 - Math.min(3, misses);
      return '<span role="img" aria-label="' + left + ' of 3 hearts left">' + [0, 1, 2].map((k) =>
        svg("0 0 44 40", ["M22 36C14 29 4 22 4 13 4 3 18 1 22 12 27 1 41 3 40 14 39 23 29 29 22 36z"],
          "pen-heart" + (k < left ? "" : fresh && k === left ? " gone fresh" : " gone"))).join("") + "</span>";
    },

    // misses: 0 to 3 parts in red over a faint outline. fresh: draw the newest in.
    skull(misses, fresh) {
      const n = Math.min(3, misses);
      let s = '<svg class="pen pen-skull" viewBox="0 0 100 110" role="img" aria-label="' + n + ' of 3 misses">';
      SKULL.forEach((part, k) => part.forEach((d, i) => {
        const cls = k >= n ? "ghost" : fresh === "all" ? "draw" : fresh && k === n - 1 ? "draw" : "";
        s += '<path pathLength="1" class="' + cls + '" style="--i:' + (fresh === "all" ? k * 3 + i : i) + '" d="' + d + '"/>';
      }));
      return s + "</svg>";
    }
  };
  window.addEventListener("resize", () => window.Pen.fit());
})();
