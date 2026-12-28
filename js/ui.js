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
    blip(freq, dur, type, gain) {
      const ac = this.ensure();
      if (!ac) return;
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = type || "sine";
      o.frequency.value = freq;
      g.gain.value = 0.0001;
      o.connect(g); g.connect(ac.destination);
      const t = ac.currentTime;
      g.gain.exponentialRampToValueAtTime(gain || 0.05, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (dur || 0.12));
      o.start(t); o.stop(t + (dur || 0.12) + 0.02);
    },
    play(kind) {
      if (kind === "win") this.blip(660, 0.10, "sine", 0.045);
      else if (kind === "lose") this.blip(150, 0.16, "triangle", 0.06);
      else if (kind === "dead") { this.blip(120, 0.30, "sawtooth", 0.05); }
    },
    toggle() {
      this.muted = !this.muted;
      const b = $("btn-mute");
      if (b) { b.textContent = this.muted ? "♪̷" : "♪"; b.classList.toggle("off", this.muted); }
      return this.muted;
    }
  };

  // "ODD ONE!" -> "Odd one"
  const gameName = (id) => {
    const c = (MICROGAMES[id] ? MICROGAMES[id].command : id).replace("!", "");
    return c.charAt(0) + c.slice(1).toLowerCase();
  };
  const WORDS = { spot: "Spot on", good: "Good eye", close: "Close", off: "Way off" };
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

    // How close it was, in the Lock in button's place while the answer shows
    showVerdict(eye, note) {
      const v = $("verdict"), tier = Daily.tier(eye);
      v.innerHTML = "";
      [["b", eye], ["strong", WORDS[tier]], ["span", note || ""]].forEach(p => {
        const n = document.createElement(p[0]); n.textContent = p[1]; v.appendChild(n);
      });
      v.dataset.tier = tier;
      $("screen-play").classList.add("judged");
    },
    clearVerdict() { $("screen-play").classList.remove("judged"); $("verdict").textContent = ""; },

    updateHUD(e) {
      if (e.mode === "daily") {
        const rec = Daily.get(e.day), r = rec ? rec.r : [];
        let pips = "";
        for (let i = 0; i < Daily.ROUNDS; i++) {
          pips += '<i class="pip"' + (i < r.length ? ' data-tier="' + Daily.tier(r[i][0]) + '"' : i === e.round - 1 ? ' data-now="1"' : "") + "></i>";
        }
        $("hearts").innerHTML = pips;
        $("combo").textContent = "";
        $("score").textContent = Math.max(1, e.round) + "/" + Daily.ROUNDS;
        return;
      }
      $("score").textContent = e.score;
      $("combo").textContent = e.combo > 1 ? "×" + e.combo : "";
      let hearts = "";
      for (let i = 0; i < e.maxLives; i++) hearts += (i < e.lives ? "♥" : "♡");
      $("hearts").textContent = hearts;
    },

    flash(win) {
      const f = $("flash"), st = $("stage");
      f.classList.remove("win", "lose"); void f.offsetWidth;
      f.classList.add(win ? "win" : "lose");
      if (!win) { st.classList.remove("shake"); void st.offsetWidth; st.classList.add("shake"); }
      setTimeout(() => { f.classList.remove("win", "lose"); st.classList.remove("shake"); }, 420);
    },

    showGameOver(e) {
      $("final-score").textContent = e.score;
      $("final-best").textContent = e.best;
      show("screen-over");
    },

    // ---------- Daily Death result ----------
    showResult(day) {
      const s = Daily.summary(day);
      if (!s) { this.showHome(Engine); return; }
      resultDay = day;
      $("result-day").textContent = "Daily Death No. " + day;
      const w = $("result-word");
      w.textContent = s.alive ? "ALIVE." : "DEAD.";
      w.className = s.alive ? "wm-alive" : "wm-death";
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
        grid.appendChild(cell);
      });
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

    init() {
      $("btn-play").addEventListener("click", () => Engine.start("gauntlet"));
      $("btn-daily").addEventListener("click", () => Engine.start("daily"));
      $("btn-next").addEventListener("click", () => Engine.start("daily"));
      $("btn-share").addEventListener("click", () => UI.share());
      $("btn-endless").addEventListener("click", () => Engine.start("gauntlet"));
      $("btn-result-home").addEventListener("click", () => UI.showHome(Engine));
      $("btn-quit").addEventListener("click", () => Engine.quit());
      const refresh = () => {
        if (!$("screen-home").classList.contains("hidden")) UI.refreshHome();
        if (!$("screen-result").classList.contains("hidden")) UI.refreshResult();
      };
      setInterval(refresh, 20000);
      document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
      $("btn-again").addEventListener("click", () => Engine.start("gauntlet"));
      $("btn-home").addEventListener("click", () => UI.showHome(Engine));
      $("btn-mute").addEventListener("click", () => Sound.toggle());
    }
  };

  window.UI = UI;
})();
