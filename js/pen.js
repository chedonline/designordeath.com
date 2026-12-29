/* DESIGN OR DEATH — the red pen.
   Every hand-drawn mark in the game, as inline SVG strokes: the teacher's ring,
   tick and cross, and the skull that gets one part per miss. Marks draw
   themselves in (css: .pen path). They never appear on a puzzle being played. */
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

  window.Pen = {
    ring: () => svg("0 0 120 88", ["M58 6C22 8 3 24 4 46c1 25 27 38 60 36 33-2 54-17 52-41C114 17 88 2 50 9"], "pen-ring"),
    tick: () => svg("0 0 40 36", ["M5 20c4 3 7 7 9 12C19 20 27 10 36 4"], "pen-tick"),
    cross: () => svg("0 0 36 36", ["M6 5c8 8 16 17 25 26", "M30 5C22 13 13 22 5 31"], "pen-cross"),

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
})();
