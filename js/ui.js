/* DESIGN OR DEATH — UI layer.
   Screens (home / play / over / daily result), HUD, command flash, countdown, juice, and a
   tiny WebAudio blip kit. All DOM lives in index.html; UI just drives it. */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  function show(id) {
    const screens = document.querySelectorAll(".screen");
    for (let i = 0; i < screens.length; i++) screens[i].classList.add("hidden");
    $(id).classList.remove("hidden");
    Pen.fit();
  }

  // ---------- tiny sound kit (quiet, refined) ----------
  const Sound = {
    ctx: null, muted: false,
    ensure() {
      if (this.muted) return null;
      if (!this.ctx) {
        try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); }
        catch (e) { this.ctx = null; }
      }
      if (this.ctx && this.ctx.state === "suspended") this.ctx.resume();
      return this.ctx;
    },
    blip(freq, dur, type, gain, wait) {
      const ac = this.ensure();
      if (!ac) return;
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = type || "sine";
      o.frequency.value = freq;
      g.gain.value = 0.0001;
      o.connect(g); g.connect(ac.destination);
      const t = ac.currentTime + (wait || 0);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gain || 0.05, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (dur || 0.12));
      o.start(t); o.stop(t + (dur || 0.12) + 0.02);
    },
    play(kind) {
      if (kind === "win") this.blip(660, 0.10, "sine", 0.045);
      else if (kind === "spot") { this.blip(660, 0.10, "sine", 0.045); this.blip(990, 0.16, "sine", 0.04, 0.08); }
      // so close: the winning note, then a slip just under it
      else if (kind === "close") { this.blip(660, 0.09, "sine", 0.045); this.blip(587, 0.22, "sine", 0.045, 0.1); }
      else if (kind === "lock") this.blip(1250, 0.05, "triangle", 0.05);
      else if (kind === "lose") this.blip(150, 0.16, "triangle", 0.06);
      else if (kind === "dead") { this.blip(120, 0.30, "sawtooth", 0.05); }
    },
    toggle() {
      this.muted = !this.muted;
      const b = $("btn-mute");
      if (b) { b.textContent = this.muted ? "Sound off" : "Sound on"; b.setAttribute("aria-pressed", String(this.muted)); }
      return this.muted;
    }
  };

  // "ODD ONE!" -> "Odd one"
  const gameName = (id) => {
    const c = (MICROGAMES[id] ? MICROGAMES[id].command : id).replace("!", "");
    return c.charAt(0) + c.slice(1).toLowerCase();
  };
  const WORDS = { spot: "spot on", good: "good eye", close: "so close", off: "see me" };
  let misses = 0;               // hearts already lost this run
  let resultDay = 0;            // the day on the result screen

  // Copy without the share sheet. Resolves true only if the text really got there.
  function copyText(text) {
    const old = () => {
      const t = document.createElement("textarea");
      t.value = text; t.style.cssText = "position:fixed;opacity:0";
      document.body.appendChild(t); t.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      t.remove();
      return ok;
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(() => true, old);
    }
    return Promise.resolve(old());
  }

  const UI = {
    stage() { return $("stage"); },
    clearStage() { $("stage").innerHTML = ""; },

    showHome(engine) {
      if (engine) $("home-best").textContent = engine.best;
      show("screen-home");
      this.refreshHome();
    },
    refreshHome() {
      const day = Daily.today(), rec = Daily.get(day), done = Daily.isDone(day), streak = Daily.streak();
      $("btn-daily").textContent = done ? "See today's result"
        : rec ? "Finish today's run" : "Play Daily Death";
      let line = "No. " + day;
      if (done) line += " · Eye " + Daily.summary(day).eye + "/100";
      else line += rec ? " · " + rec.r.length + " of " + Daily.ROUNDS + " done" : " · nine games, the same for everyone today";
      if (streak > 1 || (streak && !done)) line += " · " + streak + (streak > 1 ? " days in a row" : " day in");
      $("daily-line").textContent = line;
    },
    showPlay() { show("screen-play"); },

    showCommand(text, ms) {
      const c = $("command");
      c.textContent = text;
      c.classList.remove("show");
      void c.offsetWidth;            // restart the animation
      c.classList.add("show");
      setTimeout(() => c.classList.remove("show"), ms);
    },

    setCountdown(frac) {
      const bar = $("bar");
      bar.style.transform = "scaleX(" + frac + ")";
      bar.classList.toggle("low", frac < 0.3);
    },

    // The first game ever: the clock is full and waiting, and the pen says so.
    setHeld(on) { $("screen-play").classList.toggle("held", on); if (on) Pen.fit(); },

    // How close it was, in the Lock in button's place while the answer shows
    showVerdict(eye, note) {
      const v = $("verdict"), tier = Daily.tier(eye);
      v.innerHTML = "";
      [["b", eye], ["strong", WORDS[tier]], ["span", note || ""]].forEach(p => {
        const n = document.createElement(p[0]); n.textContent = p[1]; v.appendChild(n);
      });
      if (tier === "spot") v.firstChild.insertAdjacentHTML("beforeend", Pen.ring());
      v.dataset.tier = tier;
      $("screen-play").classList.add("judged");
      Pen.fit();
    },
    clearVerdict() { $("screen-play").classList.remove("judged"); $("verdict").textContent = ""; },

    // Health: three hearts, one gone per miss. None left is dead.
    drawHealth(n) {
      $("health").innerHTML = Pen.hearts(n, n > misses);
      misses = n;
      Pen.fit();
    },

    updateHUD(e) {
      if (e.mode === "daily") {
        const rec = Daily.get(e.day), r = rec ? rec.r : [];
        this.drawHealth(r.filter(x => x[0] < Daily.PASS).length);
        let pips = "";
        for (let i = 0; i < Daily.ROUNDS; i++) {
          pips += '<i class="pip"' + (i < r.length ? ' data-tier="' + Daily.tier(r[i][0]) + '"' : i === e.round - 1 ? ' data-now="1"' : "") + "></i>";
        }
        $("pips").innerHTML = pips;
        $("combo").textContent = "";
        $("score").textContent = Math.max(1, e.round) + "/" + Daily.ROUNDS;
        return;
      }
      $("score").textContent = e.score;
      $("combo").textContent = e.combo > 1 ? "×" + e.combo : "";
      $("pips").textContent = "";
      this.drawHealth(e.maxLives - e.lives);
    },

    // Four ways to land, by eye-score tier. A near miss leans once and settles;
    // a wild one shakes.
    react(tier) {
      Sound.play({ spot: "spot", good: "win", close: "close", off: "lose" }[tier]);
      const arena = $("stage").parentElement, cls = { close: "lean", off: "shake" }[tier];
      if (!cls) return;
      arena.classList.add(cls);
      setTimeout(() => arena.classList.remove(cls), 520);
    },

    showGameOver(e) {
      $("final-score").textContent = e.score;
      $("final-best").textContent = e.best;
      // practice: what the run did to that skill, in place of the endless best
      const now = e.skill ? Eye.score(e.skill) : null;
      $("over-best").classList.toggle("hidden", !!e.skill);
      $("over-skill").classList.toggle("hidden", now === null);
      if (now !== null) {
        const was = e.before;
        $("over-skill").textContent = "Your " + Eye.name(e.skill).toLowerCase() + " eye: " + now + "/100"
          + (was === null ? "" : was === now ? ", same as before" : (now > was ? ", up" : ", down") + " from " + was);
      }
      $("btn-again").textContent = e.skill ? "Practice again" : "Play again";
      $("over-skull").innerHTML = Pen.skull(3, "all");
      show("screen-over");
    },

    // ---------- Your eye ----------
    showEye() {
      const e = Eye.read(gameName), enough = e.skills.some(s => s.score !== null);
      const node = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls; n.textContent = text; return n; };
      $("eye-grade").classList.toggle("hidden", !enough);
      $("eye-score").textContent = e.eye;
      $("eye-ring").innerHTML = Pen.ring();
      const list = $("eye-skills");
      list.innerHTML = "";
      e.skills.forEach(s => {
        const li = node("li", "eye-skill", ""), weak = !!e.weakest && e.weakest.id === s.id;
        li.append(node("span", "eye-name", s.name), node("b", "eye-num", s.score === null ? "–" : s.score));
        if (weak) li.dataset.weak = "1";
        const bar = node("i", "eye-bar", ""), fill = node("i", "", "");
        fill.style.width = (s.score || 0) + "%";
        bar.append(fill);
        li.append(bar, node("small", "", s.score === null
          ? s.count ? "One more game to read it" : s.about
          : "Best: " + s.best.name + " " + s.best.score + (s.worst ? " · Worst: " + s.worst.name + " " + s.worst.score : "")));
        list.append(li);
      });
      $("eye-habit").classList.toggle("hidden", !e.habit);
      if (e.habit) {
        $("eye-habit-text").textContent = e.habit.text;
        $("eye-habit-why").textContent = e.habit.most + " of " + e.habit.all + " slips went that way";
      }
      // Something to practice, or the fastest way to get read at all
      const done = Daily.isDone(Daily.today()), b = $("btn-train");
      b.dataset.skill = e.weakest ? e.weakest.id : "";
      b.textContent = e.weakest ? "Practice " + e.weakest.name.toLowerCase() : done ? "Play endless" : $("btn-daily").textContent;
      $("eye-from").textContent = !enough ? "Play a few games and this page tells you what your eye is good at, and what slips past it."
        : "From " + e.total + " answers: your last five in each game.";
      show("screen-eye");
      $("screen-eye").scrollTop = 0;
    },

    // ---------- Daily Death result ----------
    showResult(day) {
      const s = Daily.summary(day);
      if (!s) { this.showHome(Engine); return; }
      resultDay = day;
      $("result-day").textContent = "Daily Death No. " + day;
      const w = $("result-word");
      w.textContent = s.alive ? "Alive." : "Dead.";
      w.parentNode.classList.toggle("is-dead", !s.alive);
      $("result-ring").innerHTML = Pen.ring();
      $("result-skull").innerHTML = s.alive ? "" : Pen.skull(3, "all");
      $("result-eye").textContent = s.eye;
      const grid = $("result-grid");
      grid.innerHTML = "";
      s.results.forEach((r, i) => {
        const cell = document.createElement("li");
        cell.className = "cell";
        cell.dataset.tier = Daily.tier(r[0]);
        [["span", gameName(s.ids[i])], ["b", r[0]], ["small", r[1]]].forEach(p => {
          const n = document.createElement(p[0]); n.textContent = p[1]; cell.appendChild(n);
        });
        cell.querySelector("b").insertAdjacentHTML("beforeend", r[0] >= Daily.PASS ? Pen.tick() : Pen.miss());
        grid.appendChild(cell);
      });
      $("result-skills").textContent = Eye.dayLine(day);
      $("share-box").classList.add("hidden");
      $("btn-share").textContent = this.canShare() ? "Share result" : "Copy result";
      show("screen-result");
      $("screen-result").scrollTop = 0;
      this.refreshResult();
    },
    // Runs on a slow clock too: at midnight the page offers the new day.
    refreshResult() {
      const fresh = Daily.today() !== resultDay;
      $("btn-next").classList.toggle("hidden", !fresh);
      $("btn-next").textContent = "Play No. " + Daily.today();
      $("btn-share").classList.toggle("btn-primary", !fresh);
      const streak = Daily.streak(), mins = Math.ceil(Daily.msToNext() / 60000);
      const h = Math.floor(mins / 60), m = mins % 60;
      $("result-next").textContent = (streak > 1 ? streak + " days in a row · " : "")
        + (fresh ? "A new run is ready" : "No. " + (resultDay + 1) + " in " + (h ? h + "h " : "") + m + "m");
    },
    canShare() { return !!navigator.share && matchMedia("(pointer: coarse)").matches; },
    share() {
      const text = Daily.shareText(resultDay), b = $("btn-share");
      const copy = () => copyText(text).then((ok) => {
        if (ok) {
          const label = this.canShare() ? "Share result" : "Copy result";
          b.textContent = "Copied. Paste it to a friend";
          setTimeout(() => { b.textContent = label; }, 2200);
        } else {                                // the browser said no: hand over the text itself
          const box = $("share-box");
          box.value = text; box.classList.remove("hidden"); box.focus(); box.select();
        }
      });
      if (!this.canShare()) { copy(); return; }
      navigator.share({ text: text }).catch((e) => { if (!e || e.name !== "AbortError") copy(); });
    },

    sound(kind) { Sound.play(kind); },

    // The title screen's mistake can be fixed: lift the "a" back onto the line.
    initTitle() {
      $("title-ring").innerHTML = Pen.ring();
      const a = $("title-a"), note = $("title-note");
      let on = false, sx = 0, sy = 0, fixed = false, at = null;
      const put = (x, y) => { a.style.transform = "translate(" + x + "px," + y + "px)"; };
      const pos = (e) => [e.clientX - sx, e.clientY - sy];
      a.addEventListener("pointerdown", (e) => {
        if (fixed) return;
        // starts 0.09em below the line, as set in the css; after that, wherever it was dropped
        if (!at) at = [0, 0.09 * parseFloat(getComputedStyle(a).fontSize)];
        on = true; sx = e.clientX - at[0]; sy = e.clientY - at[1];
        try { a.setPointerCapture(e.pointerId); } catch (_) {}
        e.preventDefault();
      });
      a.addEventListener("pointermove", (e) => {
        if (on) put(...pos(e));
      });
      const drop = (e) => {
        if (!on) return;
        on = false;
        at = pos(e);
        const [x, y] = at;
        fixed = Math.hypot(x, y) <= 6;
        if (fixed) { put(0, 0); a.classList.add("fixed"); }
        note.textContent = fixed ? "better!" : y < -6 ? "too far" : "nearly";
        if (fixed) Sound.play("win");
      };
      a.addEventListener("pointerup", drop);
      a.addEventListener("pointercancel", drop);
    },

    init() {
      this.initTitle();
      $("btn-play").addEventListener("click", () => Engine.start("gauntlet"));
      $("btn-daily").addEventListener("click", () => Engine.start("daily"));
      $("btn-next").addEventListener("click", () => Engine.start("daily"));
      $("btn-share").addEventListener("click", () => UI.share());
      $("btn-endless").addEventListener("click", () => Engine.start("gauntlet"));
      $("btn-result-home").addEventListener("click", () => UI.showHome(Engine));
      $("btn-quit").addEventListener("click", () => Engine.quit());
      // a first touch anywhere on the game starts a waiting clock
      document.querySelector(".arena").addEventListener("pointerdown", () => Engine.release(), true);
      const refresh = () => {
        if (!$("screen-home").classList.contains("hidden")) UI.refreshHome();
        if (!$("screen-result").classList.contains("hidden")) UI.refreshResult();
      };
      setInterval(refresh, 20000);
      document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
      $("btn-again").addEventListener("click", () => Engine.start("gauntlet", Engine.skill));
      ["btn-eye", "btn-over-eye", "btn-result-eye"].forEach(id => $(id).addEventListener("click", () => UI.showEye()));
      $("btn-eye-home").addEventListener("click", () => UI.showHome(Engine));
      $("btn-train").addEventListener("click", (e) => {
        const skill = e.currentTarget.dataset.skill;
        if (skill || Daily.isDone(Daily.today())) Engine.start("gauntlet", skill); else Engine.start("daily");
      });
      $("btn-home").addEventListener("click", () => UI.showHome(Engine));
      $("btn-mute").addEventListener("click", () => Sound.toggle());
    }
  };

  window.UI = UI;
})();
