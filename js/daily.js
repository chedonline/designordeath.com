/* DESIGN OR DEATH — Daily Death.
   One shared run a day: nine games, the same for everyone on that date. This
   file decides what the day's run is, remembers results, and writes the text
   people share. It draws nothing (ui.js) and runs no clock (engine.js).

   A day is the player's own calendar date, counted from EPOCH (No. 1). Every
   game in a run gets its own seed, so nothing about one game (or the size of
   the screen it was played on) can change the next. */
(function () {
  "use strict";

  const KEY = "dod_daily";
  const LATE = "dod_late";                       // past days played after the fact
  const EPOCH = Date.UTC(2026, 11, 28);          // No. 1
  const ROUNDS = 9;                              // a 3 × 3 grid: one row per difficulty
  const PASS = 70, SPOT_ON = 90, CLOSE = 40;     // eye score, out of 100
  const MISSES_TO_DIE = 3;
  const SITE = "https://designordeath.com";

  // Which games a day can draw from. Adding a game: append a row that starts on
  // a future day. Never edit an older row, or past days would change.
  const POOLS = [
    { from: 1, ids: ["kern", "align", "center", "pick", "odd", "color-complement",
                     "color-triad", "mix", "halve", "straighten", "lead"] },
    // January 4, 2027: the poster games
    { from: 8, ids: ["typo", "liar", "join", "transplant", "sunset", "lamp", "widow",
                     "register", "balance", "proofread", "impostor", "ghost", "yolk", "weight",
                     "glass", "butterfly", "hang", "pencils", "bounce", "slice", "pump", "chameleon",
                     "movement", "painter", "building", "colorname"] }
  ];
  // Choice games have no "how close", so the daily asks them harder.
  const HARDER = { pick: 2, odd: 2 };

  function mulberry32(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hash(str) {                           // FNV-1a
    let h = 0x811C9DC5;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193);
    return h >>> 0;
  }

  // { "12": { ids: [...], r: [[score, note], ...] }, ... }
  let days = {};
  // The same shape, for days played late. Late play only ever writes here, so it
  // can't touch a real result, the streak or what was shared.
  let late = {};
  function read(key, old) {
    try {
      const v = JSON.parse(localStorage.getItem(key));
      if (v && typeof v === "object" && !Array.isArray(v)) return v;
    } catch (e) { /* private mode: this visit only */ }
    return old;
  }
  function load() { days = read(KEY, days); late = read(LATE, late); }
  function save(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* private mode */ }
  }

  const Daily = {
    ROUNDS: ROUNDS, PASS: PASS,

    today() {
      const d = new Date();
      return Math.max(1, Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - EPOCH) / 864e5) + 1);
    },
    msToNext() {
      const d = new Date();
      return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1) - d;
    },

    // The games in rotation now. The endless run draws from these too; retired
    // ones stay in microgames.js so past days still open.
    pool: () => POOLS[POOLS.length - 1].ids,

    // The day's nine games, in order: [{ id, difficulty, seed }]
    run(day) {
      let pool = POOLS[0].ids;
      POOLS.forEach(p => { if (day >= p.from) pool = p.ids; });
      const ids = pool.slice(), rng = mulberry32(hash("daily-death-" + day));
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const t = ids[i]; ids[i] = ids[j]; ids[j] = t;
      }
      return ids.slice(0, ROUNDS).map((id, i) => ({
        id: id,
        difficulty: 1 + Math.floor(i / 3) + (HARDER[id] || 0),
        seed: hash("daily-death-" + day + "-" + i + "-" + id)
      }));
    },
    rng(game) { return mulberry32(game.seed); },

    date: (day) => new Date(EPOCH + (day - 1) * 864e5),   // read it in UTC

    // Results so far for a day (null = not started). isLate: the late copy, which
    // carries on from wherever the real run was left.
    get(day, isLate) { return (isLate && late[day]) || days[day] || null; },
    all() { return days; },                        // to read only (eye.js)
    isDone(day, isLate) { const rec = this.get(day, isLate); return !!rec && rec.r.length >= ROUNDS; },
    record(day, id, score, note, isLate) {
      const all = isLate ? late : days, old = this.get(day, isLate);
      const rec = all[day] || (all[day] = { ids: old ? old.ids.slice() : [], r: old ? old.r.slice() : [] });
      if (rec.r.length >= ROUNDS) return;
      rec.ids.push(id);
      rec.r.push([score, note || ""]);
      save(isLate ? LATE : KEY, all);
    },

    // One day on the calendar. state: alive | dead | part (left halfway) | open.
    // late: finished, or carried on, after its own date.
    look(day) {
      const isLate = !this.isDone(day) && !!late[day], s = this.summary(day, isLate);
      const done = !!s && s.results.length >= ROUNDS;
      return { day: day, late: isLate, played: s ? s.results.length : 0, eye: done ? s.eye : null,
        state: done ? (s.alive ? "alive" : "dead") : s ? "part" : "open" };
    },

    tier(score) { return score >= SPOT_ON ? "spot" : score >= PASS ? "good" : score >= CLOSE ? "close" : "off"; },
    summary(day, isLate) {
      const rec = this.get(day, isLate);
      if (!rec || !rec.r.length) return null;
      const s = rec.r.map(x => x[0]);
      return {
        day: day, ids: rec.ids, results: rec.r,
        eye: Math.round(s.reduce((a, b) => a + b, 0) / s.length),
        alive: s.filter(x => x < PASS).length < MISSES_TO_DIE
      };
    },

    // Days in a row, ending today, or yesterday while today is still to play.
    streak() {
      let d = this.today(), n = 0;
      if (!this.isDone(d)) d--;
      while (this.isDone(d)) { n++; d--; }
      return n;
    },

    // Scores only: which games came up is never given away.
    shareText(day, isLate) {
      const s = this.summary(day, isLate);
      if (!s) return "";
      const mark = { spot: "🟩", good: "🟨", close: "🟥", off: "💀" };
      const cells = s.results.map(x => mark[this.tier(x[0])]);
      const rows = [];
      for (let i = 0; i < cells.length; i += 3) rows.push(cells.slice(i, i + 3).join(""));
      const streak = day === this.today() ? this.streak() : 0;
      return "Design or Death No. " + day + (isLate ? ", played late" : "") + "\n"
        + (s.alive ? "Alive" : "Dead") + " · Eye " + s.eye + "/100"
        + (streak > 1 ? " · " + streak + " days in a row" : "") + "\n"
        + rows.join("\n") + "\n" + SITE;
    }
  };

  load();
  // Another tab may have played: never overwrite it with an older copy.
  window.addEventListener("storage", (e) => { if (e.key === KEY || e.key === LATE) load(); });

  window.Daily = Daily;
})();
