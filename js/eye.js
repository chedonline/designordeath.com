/* DESIGN OR DEATH — your eye.
   Turns saved scores into a reading of the player: which skill is sharp, which
   is not, and which way the hand slips. It only reads and does sums; ui.js draws
   it. Daily scores come from daily.js and are never changed here. Endless and
   practice scores live in their own key. Nothing leaves the browser.

   Adding a game: put its id in one skill below, or it won't count. */
(function () {
  "use strict";

  const KEY = "dod_eye";       // { "typo": [[day, score, note], ...], ... }
  const KEEP = 20;             // plays saved per game
  const RECENT = 5;            // plays per game that count, so practice shows
  const ENOUGH = 2;            // scores in a skill before saying anything about it
  const SLIPS = 4, LEAN = 0.7; // a habit: this many slips of a kind, this share one way

  const SKILLS = [
    { id: "type", name: "Type", about: "Kerning, weight, a sharp read",
      games: ["typo", "transplant", "widow", "impostor", "weight", "hang", "proofread", "pump",
              "kern", "lead"] },
    { id: "color", name: "Color", about: "Matching, mixing, contrast",
      games: ["liar", "sunset", "ghost", "glass", "pencils", "chameleon", "colorname",
              "pick", "odd", "color-complement", "color-triad", "mix"] },
    { id: "space", name: "Space", about: "Balance, position, proportion",
      games: ["join", "register", "lamp", "balance", "yolk", "butterfly", "bounce", "slice",
              "align", "center", "straighten", "halve"] },
    { id: "history", name: "History", about: "Styles, painters, buildings",
      games: ["movement", "painter", "building"] }
  ];
  const skillOf = {};
  SKILLS.forEach(s => s.games.forEach(id => { skillOf[id] = s.id; }));

  // The notes under each score already say which way it went. Opposites, and how
  // the pen puts it when one side keeps winning.
  const HABITS = [
    [/too far left/, "You drift left.", /too far right/, "You drift right."],
    [/px too high/, "You sit things too high.", /px too low/, "You sit things too low."],
    [/too tight/, "You kern too tight.", /too loose/, "You kern too loose."],
    [/too small/, "You size too small.", /too big/, "You size too big."],
    [/too thin/, "You go too thin.", /too thick/, "You go too thick."],
    [/too dark/, "You go too dark.", /too light/, "You go too light."],
    [/beat early/, "You tap too early.", /beat late/, "You tap too late."]
  ];

  let own = {};
  function load() {
    own = {};
    try {
      const v = JSON.parse(localStorage.getItem(KEY));
      if (v && typeof v === "object" && !Array.isArray(v)) own = v;
    } catch (e) { /* private mode: this visit only */ }
  }

  const mean = (list) => Math.round(list.reduce((a, p) => a + p.score, 0) / list.length);
  const usable = (r) => Array.isArray(r) && typeof r[r.length - 2] === "number";

  // Every play that counts, oldest first: the last few of each game.
  function plays() {
    const by = {};
    const add = (id, day, score, note) => { if (skillOf[id]) (by[id] || (by[id] = [])).push({ id, day, score, note: String(note || "") }); };
    const days = Daily.all();
    Object.keys(days).forEach(d => {
      const rec = days[d];
      if (rec && rec.ids && rec.r) rec.r.forEach((r, i) => { if (usable(r)) add(rec.ids[i], +d, r[0], r[1]); });
    });
    Object.keys(own).forEach(id => {
      if (Array.isArray(own[id])) own[id].forEach(r => { if (usable(r)) add(id, r[0], r[1], r[2]); });
    });
    return [].concat(...Object.keys(by).map(id => by[id].sort((a, b) => a.day - b.day).slice(-RECENT)));
  }

  // Skills from best to worst; only those with at least `least` scores.
  function rank(list, least) {
    return SKILLS.map(s => ({ skill: s, list: list.filter(p => skillOf[p.id] === s.id) }))
      .filter(x => x.list.length >= least)
      .map(x => ({ id: x.skill.id, name: x.skill.name, score: mean(x.list) }))
      .sort((a, b) => b.score - a.score);
  }

  function habit(list) {
    let best = null;
    // Spot on is spot on: only answers with a real slip in them say anything.
    // MIX! notes are about a light level, not a place on the page.
    const slips = list.filter(p => p.score < 90 && p.id !== "mix");
    HABITS.forEach(h => {
      const a = slips.filter(p => h[0].test(p.note)).length, b = slips.filter(p => h[2].test(p.note)).length;
      const all = a + b, most = Math.max(a, b);
      if (all < SLIPS || most / all < LEAN) return;
      if (!best || most > best.most) best = { text: a > b ? h[1] : h[3], most: most, all: all };
    });
    return best;
  }

  const Eye = {
    // An endless or practice answer. Daily Death saves its own.
    record(id, score, note) {
      load();                                    // another tab may have played
      const list = Array.isArray(own[id]) ? own[id] : [];
      list.push([Daily.today(), score, note || ""]);
      own[id] = list.slice(-KEEP);
      try { localStorage.setItem(KEY, JSON.stringify(own)); } catch (e) { /* private mode */ }
    },

    // The games in rotation that train one skill
    games(skill) { return Daily.pool().filter(id => skillOf[id] === skill); },
    name(skill) { return SKILLS.find(s => s.id === skill).name; },

    // { total, eye, skills: [{ id, name, about, count, score, best, worst }], weakest, habit }
    // score is null until there is enough to go on.
    read(nameOf) {
      const list = plays(), ranked = rank(list, ENOUGH);
      const skills = SKILLS.map(s => {
        const mine = list.filter(p => skillOf[p.id] === s.id), names = {};
        // by name: two games are called Kern, and a player only knows one
        mine.forEach(p => { const n = nameOf(p.id); (names[n] || (names[n] = [])).push(p); });
        const games = Object.keys(names).map(n => ({ name: n, score: mean(names[n]) })).sort((a, b) => b.score - a.score);
        const known = mine.length >= ENOUGH;
        return { id: s.id, name: s.name, about: s.about, count: mine.length,
          score: known ? mean(mine) : null,
          best: known ? games[0] : null,
          worst: known && games.length > 1 ? games[games.length - 1] : null };
      });
      return {
        total: list.length, eye: list.length ? mean(list) : 0, skills: skills,
        // one skill alone, or a dead heat, has no weakest
        weakest: ranked.length > 1 && ranked[0].score > ranked[ranked.length - 1].score ? ranked[ranked.length - 1] : null,
        habit: habit(list)
      };
    },
    score(skill) {
      const r = rank(plays(), ENOUGH).find(s => s.id === skill);
      return r ? r.score : null;
    },

    // One line about one day: its sharpest and weakest skill.
    dayLine(day, isLate) {
      const s = Daily.summary(day, isLate), today = day === Daily.today() ? " today" : "";
      if (!s) return "";
      const list = s.results.map((r, i) => ({ id: s.ids[i], score: r[0] }));
      const r = rank(list, ENOUGH);              // the same bar as the Your eye page, so the two agree
      if (r.length < 2) return "";
      const top = r[0], low = r[r.length - 1];
      return top.score === low.score ? "Dead even across the board" + today + "."
        : "Sharpest" + today + ":\u00a0" + top.name.toLowerCase() + ",\u00a0" + top.score + ". Weakest:\u00a0" + low.name.toLowerCase() + ",\u00a0" + low.score + ".";
    }
  };

  load();
  window.Eye = Eye;
})();
