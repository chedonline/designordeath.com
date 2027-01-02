/* DESIGN OR DEATH — engine.
   Object-literal module + a single `state` string, mirroring citydrawer's
   CityMap. The engine runs the round loop, owns the countdown, scores, and
   drives the UI. Two modes: the endless gauntlet, and Daily Death, whose games
   and seeds come from daily.js. */
(function () {
  "use strict";

  // ---------- reused utils (rapscore/js/app.js) ----------
  const store = {
    get(key, fallback) {
      try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); }
      catch (e) { return fallback; }
    },
    set(key, val) {
      try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* private mode */ }
    }
  };

  // Pointer-based drag helper — works mouse + touch uniformly.
  // Shared via ctx so every drag microgame reuses it.
  function onDrag(el, handlers) {
    el.style.touchAction = "none";
    let startX = 0, dragging = false;
    function down(e) {
      dragging = true; startX = e.clientX;
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
    }
    function move(e) { if (dragging) handlers.onMove(e.clientX - startX); }
    function up(e) {
      if (!dragging) return;
      dragging = false;
      handlers.onEnd(e.clientX - startX);
    }
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    return function detach() {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
  }

  // ---------- tuning ----------
  const START_LIVES = 3;
  // Cozy, not frantic (Charles, 2026-11-28): the clock is a long backstop, not the
  // game. You take your time, and you LOCK IN when you are sure.
  const BASE_MS = 30000, STEP_MS = 0, FLOOR_MS = 30000;  // countdown per round
  // The poster games are one quick gesture ("you got to be fast", Charles, 2026-12-30).
  const POSTER_MS = (d) => Math.max(8000, 14000 - d * 2000);
  const TWO_MS = 3000;                                   // extra, when there are two things to set
  const INTRO_MS = 700;                                  // command flash
  // Time to read the verdict. Longer when there is a slip to look at beside the answer.
  const RESOLVE_MS = { gauntlet: [1500, 2200], daily: [1800, 2600] };
  const SPEED_MAX = 50, COMBO_BONUS = 10, BASE_POINTS = 100;

  // Eye score out of 100. r = how far off, as a share of what the game allows:
  // 0 is perfect, 1 is the edge of a pass and always worth exactly Daily.PASS.
  function eyeScore(r) {
    const pass = Daily.PASS;
    return r <= 1 ? Math.round(100 - (100 - pass) * r)
      : Math.min(pass - 1, Math.round(pass * Math.exp(-(r - 1) / 1.5)));
  }

  const Engine = {
    state: "idle",            // idle | intro | playing | resolving | dead
    mode: "gauntlet",
    lives: START_LIVES, maxLives: START_LIVES,
    score: 0, combo: 0, round: 0, best: 0,
    rng: Math.random,
    ahead: null,              // endless: the next game, { id, seed }
    current: null,
    day: 0, games: null,      // Daily Death: which day, and its nine games
    late: false,              // a past day, played after its date
    skill: "", before: null,  // practice: an endless run of one skill, and its score going in
    held: false,              // the first game ever, still waiting for a hand
    loading: false,           // the picture isn't here yet: no clock until it is
    still: false,             // an answer is settling: the clock stops for that beat
    _resolved: false, _raf: null, _wait: null, _deadline: 0, _duration: 0,

    init() { this.best = store.get("dod_best_gauntlet", 0); },

    // Someone's very first game ever, on this browser: the clock waits for their first
    // move, so they can read what a game is. Once only, and it never touches a score.
    met: false,
    isNew() {
      return !this.met && !store.get("dod_met", 0) && !this.best
        && !Object.keys(Daily.all()).length && !store.get("dod_eye", null);
    },
    release() {
      if (!this.held || this.loading) return;
      this.held = false;
      this.met = true;
      store.set("dod_met", 1);
      UI.setHeld(false);
      this.startTimer(this._duration);
    },

    // skill: practice one skill (eye.js). An endless run in every other way, but it
    // never touches the endless best: it draws from fewer games.
    // day: a past day to catch up on. Same games, same seeds, kept apart as late.
    start(mode, skill, day) {
      this.mode = mode || "gauntlet";
      this.skill = skill || "";
      this.before = skill ? Eye.score(skill) : null;
      this.lives = START_LIVES;
      this.score = 0; this.combo = 0; this.round = 0;
      this._resolved = false;
      this.rng = Math.random;
      this.ahead = null;
      if (this.mode === "daily") {
        this.day = day || Daily.today();
        this.late = this.day < Daily.today();
        if (Daily.isDone(this.day, this.late)) { UI.showResult(this.day); return; }
        this.games = Daily.run(this.day);
        const rec = Daily.get(this.day, this.late);
        this.round = rec ? rec.r.length : 0;             // left halfway: carry on from there
      }
      if (this.mode === "daily") this.preload();
      window.PlayLog && PlayLog.add("start", this.mode);
      UI.showPlay();
      UI.updateHUD(this);
      this.next();
    },

    // Fetch the pictures in what is left of today's run, so no game has to wait for one.
    preload() {
      const day = Daily.today(), rec = Daily.get(day);
      if (!window.Posters || Daily.isDone(day)) return;
      Daily.run(day).slice(rec ? rec.r.length : 0).forEach((g) => Posters.preload(g.id, Daily.rng(g)));
    },

    // Endless: any game but the last one, with its own seed, like a daily game.
    draw(last) {
      const ids = (this.skill ? Eye.games(this.skill) : Daily.pool()).filter(x => x !== last);
      const g = { id: ids[Math.floor(Math.random() * ids.length)], seed: Math.floor(Math.random() * 4294967296) };
      if (window.Posters) Posters.preload(g.id, Daily.rng(g));
      return g;
    },

    difficulty() {
      return this.mode === "daily" ? this.games[this.round - 1].difficulty : 1 + Math.floor(this.round / 5);
    },

    // The endless best. Daily Death keeps its own results (daily.js).
    saveBest() {
      if (this.mode !== "gauntlet" || this.skill || this.score <= this.best) return;
      this.best = this.score;
      store.set("dod_best_gauntlet", this.best);
    },

    // Leave mid-run. A daily run keeps every game already locked in; an endless
    // run keeps its score if it's a new best.
    quit() {
      this.saveBest();
      clearTimeout(this._wait);
      this.stopTimer();
      this.held = false;
      UI.setHeld(false);
      this.unmount();
      Input.clear();
      this.state = "idle";
      UI.showHome(this);
    },

    unmount() {
      if (this.current && this.current.api) {
        try { this.current.api.destroy(); } catch (_) {}
        this.current.api = null;
      }
    },

    next() {
      this.round++;
      this._resolved = false;
      Input.clear();
      let id;
      if (this.mode === "daily") {
        const g = this.games[this.round - 1];
        id = g.id;
        this.rng = Daily.rng(g);
      } else {
        const g = this.ahead || this.draw(this.current && this.current.id);
        id = g.id;
        this.rng = Daily.rng(g);
        this.ahead = this.draw(id);              // the one after, so its picture is on its way
      }
      window.PlayLog && PlayLog.add("game", this.round + " " + id);
      this.current = { id: id, game: MICROGAMES[id], api: null };
      this.state = "intro";
      UI.updateHUD(this);
      UI.clearVerdict();
      UI.clearStage();
      UI.showCommand(this.current.game.command, INTRO_MS);
      this._wait = setTimeout(() => this.mountGame(), INTRO_MS);
    },

    mountGame() {
      if (this.state !== "intro") return;
      this.state = "playing";
      this.held = this.isNew();
      this.still = false;
      const ctx = {
        difficulty: this.difficulty(),
        rng: this.rng,
        content: DOD_CONTENT[this.current.id] || {},
        onDrag: onDrag,
        input: Input.mode,                       // pointer | pad | keys (for hint wording)
        twin: Input.twin,                        // a two-stick pad is plugged in
        controls: (h) => Input.bind(this.held ? this.waking(h) : h),   // controller / keyboard handlers
        // after: ms the game plays its answer out before the score shows. It counts at once.
        judge: (r, note, after) => this.onResult(eyeScore(r), note, after),
        score: (n, note) => this.onResult(n, note),
        still: (on) => { this.still = on; },
        win: () => this.onResult(100),
        lose: () => this.onResult(0)
      };
      this.current.api = this.current.game.create(UI.stage(), ctx);
      this._duration = this.current.game.poster ? POSTER_MS(ctx.difficulty) + (this.current.game.two ? TWO_MS : 0) : Math.max(FLOOR_MS, BASE_MS - this.round * STEP_MS);
      this._deadline = performance.now() + this._duration;
      UI.setCountdown(1);
      if (this.held) UI.setHeld(true);
      const api = this.current.api, ready = api && api.ready;
      const go = () => { this.loading = false; if (!this.held) this.startTimer(this._duration); };
      this.loading = !!ready;
      if (ready) ready.then(() => { if (this.state === "playing" && this.current.api === api) go(); });
      else go();
    },

    // The same handlers, except that the first one to do something starts the clock.
    // A stick reports every frame, so it counts only once it is off centre.
    waking(h) {
      const out = Object.assign({}, h);
      ["nudge", "nudge2", "step", "confirm", "stick", "stick2"].forEach((k) => {
        if (h[k]) out[k] = (...a) => { if (k.indexOf("stick") < 0 || a[2]) this.release(); return h[k](...a); };
      });
      return out;
    },

    startTimer(ms) {
      this._deadline = performance.now() + ms;
      let last = performance.now();
      const tick = () => {
        // The clock stops while the tab is away or the controller check is open:
        // a phone call shouldn't cost anyone their one run of the day.
        const now = performance.now(), gap = now - last;
        last = now;
        if (gap > 1000 || this.still || (window.PadKit && PadKit.isOpen)) this._deadline += gap;
        const remain = this._deadline - performance.now();
        UI.setCountdown(Math.max(0, remain / ms));
        if (remain <= 0) {
          // Controller rule: time's up judges where you left it (a game opts in
          // with api.timeUp). If it doesn't call win(), this is a miss.
          const api = this.current && this.current.api;
          if (api && api.timeUp) { try { api.timeUp(); } catch (_) {} }
          this.onResult(0, "the clock ran out");
          return;
        }
        this._raf = requestAnimationFrame(tick);
      };
      this._raf = requestAnimationFrame(tick);
    },

    stopTimer() {
      if (this._raf) cancelAnimationFrame(this._raf);
      this._raf = null;
    },

    onResult(eye, note, after) {
      if (this._resolved || this.state !== "playing") return;
      this.release();                            // answered without a move: that was the first game too
      const daily = this.mode === "daily";
      this._resolved = true;
      window.PlayLog && PlayLog.add("result", (eye >= Daily.PASS ? "pass" : "miss") + ", using " + Input.mode);
      const fracLeft = Math.max(0, (this._deadline - performance.now()) / this._duration);
      this.stopTimer();
      this.state = "resolving";
      Input.clear();

      if (daily) Daily.record(this.day, this.current.id, eye, note, this.late);
      if (!daily || this.late) Eye.record(this.current.id, eye, note);   // late play trains the eye, like practice
      if (after) this._wait = setTimeout(() => this.reveal(eye, note, fracLeft), after);
      else this.reveal(eye, note, fracLeft);
    },

    reveal(eye, note, fracLeft) {
      const daily = this.mode === "daily", win = eye >= Daily.PASS, tier = Daily.tier(eye);
      Input.rumble(win ? "win" : !daily && this.lives <= 1 ? "dead" : tier === "close" ? "close" : "lose");
      UI.showVerdict(eye, note);

      if (win) {
        this.combo++;
        const gained = BASE_POINTS * this.difficulty()
          + Math.round(fracLeft * SPEED_MAX)
          + (this.combo - 1) * COMBO_BONUS;
        this.score += gained;
      } else {
        this.combo = 0;
        if (!daily) this.lives--;
      }
      UI.react(tier);
      UI.updateHUD(this);

      this._wait = setTimeout(() => {
        this.unmount();
        if (daily && this.round >= this.games.length) {
          this.state = "idle";
          UI.showResult(this.day);
        }
        else if (this.lives <= 0) this.die();
        else this.next();
      }, RESOLVE_MS[this.mode][tier === "spot" ? 0 : 1]);
    },

    die() {
      this.state = "dead";
      window.PlayLog && PlayLog.add("over", "after " + this.round);
      this.saveBest();
      UI.sound("dead");
      UI.showGameOver(this);
    }
  };

  window.Engine = Engine;
})();
