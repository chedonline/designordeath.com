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
  let resultLate = false;       // and whether it was played late
  let pastDay = 0, pastToday = 0;   // the day picked on the calendar, and the date it was drawn

  const fmt = (o) => new Intl.DateTimeFormat("en", Object.assign({ timeZone: "UTC" }, o));
  const LONG = fmt({ weekday: "long", month: "long", day: "numeric" });
  const SHORT = fmt({ month: "long", day: "numeric" });
  const MONTH = fmt({ month: "long", year: "numeric" });

  // What happened on a day, in words. The marks say it to the eye, this to a screen reader.
  function dayWords(d) {
    const today = d.day === Daily.today();
    if (d.state === "open") return today ? "Today's run, still to play" : "Not played";
    if (d.state === "part") return d.played + " of " + Daily.ROUNDS + " games played" + (d.late ? ", late" : "");
    return (d.state === "alive" ? "Alive" : "Dead") + ", eye " + d.eye + "/100" + (d.late ? ", played late" : "");
  }
  // A day as a button: a label, then its mark. Late marks are in pencil, not pen.
  function dayButton(day, label) {
    const d = Daily.look(day), b = document.createElement("button"), top = document.createElement("span"), m = document.createElement("i");
    b.type = "button";
    b.className = "day";
    b.dataset.day = day;
    b.dataset.state = d.state;
    if (d.late) b.dataset.late = "1";
    if (day === Daily.today()) b.dataset.today = "1";
    b.setAttribute("aria-label", "No. " + day + ", " + SHORT.format(Daily.date(day)) + ". " + dayWords(d));
    top.textContent = label;
    if (d.state === "part") m.textContent = d.played + "/" + Daily.ROUNDS;
    else m.innerHTML = d.state === "alive" ? Pen.tick() : d.state === "dead" ? Pen.miss() : "";
    b.append(top, m);
    return b;
  }
  // A finished day opens its result, today's run starts, and a day still open is offered on the calendar.
  function openDay(day) {
    const d = Daily.look(day);
    if (d.eye !== null) UI.showResult(day);
    else if (day === Daily.today()) Engine.start("daily");
    else UI.showPast(day);
  }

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
      else line += rec ? " · " + rec.r.length + " of " + Daily.ROUNDS + " done" : Object.keys(Daily.all()).length ? "" : " · nine games, the same for everyone today";
      if (streak > 1 || (streak && !done)) line += " · " + streak + (streak > 1 ? " days in a row" : " day in");
      $("daily-line").textContent = line;
      // Nothing to look back on yet: a first visit stays clean.
      const some = Object.keys(Daily.all()).length > 0;
      $("home-week").classList.toggle("hidden", !some);
      if (some) this.drawWeek($("home-week"));
    },

    // ---------- the last seven days ----------
    drawWeek(el) {
      const today = Daily.today(), from = Math.max(1, today - 6), streak = Daily.streak();
      el.innerHTML = "";
      for (let d = from; d <= today; d++) el.append(dayButton(d, "MTWTFSS"[(d - 1) % 7]));   // No. 1 was a Monday
      if (streak > 1) {
        const last = Daily.isDone(today) ? today : today - 1, first = Math.max(from, last - streak + 1), n = last - first + 1;
        const u = document.createElement("i");
        u.className = "week-run";
        u.style.gridColumn = (first - from + 1) + " / span " + n;
        u.innerHTML = Pen.run(n);
        el.append(u);
      }
      Pen.fit();
    },

    // ---------- past days: a calendar back to No. 1 ----------
    showPast(day) {
      const today = Daily.today(), cal = $("past-cal");
      pastToday = today;
      let open = 0, on = 0, box = null, month = "";
      cal.innerHTML = "";
      for (let d = 1; d <= today; d++) {
        const date = Daily.date(d), m = MONTH.format(date);
        if (m !== month) {                       // newest month on top
          month = m;
          const sec = document.createElement("section"), h = document.createElement("h2");
          h.textContent = m;
          box = document.createElement("div");
          box.className = "month";
          sec.append(h, box);
          cal.prepend(sec);
        }
        const b = dayButton(d, date.getUTCDate()), at = Daily.look(d);
        b.style.gridColumn = (d - 1) % 7 + 1;
        box.append(b);
        if (Daily.isDone(d)) on++;
        else if (d < today && at.eye === null) open = d;
      }
      $("past-count").textContent = !on ? "Every run since No. 1, ready to play." : on + " of " + today + (today === 1 ? " day" : " days") + " played on the day";
      show("screen-past");
      $("screen-past").scrollTop = 0;
      // picked for you: the newest day still to catch up on
      this.pickDay(day || open || today);
      const b = cal.querySelector("[aria-pressed=true]");
      if (b) b.scrollIntoView({ block: "nearest" });
    },
    pickDay(day) {
      pastDay = day;
      const d = Daily.look(day), today = day === Daily.today();
      $("past-cal").querySelectorAll(".day").forEach(b => b.setAttribute("aria-pressed", String(+b.dataset.day === day)));
      $("past-day").textContent = "No. " + day + ", " + LONG.format(Daily.date(day));
      $("past-what").textContent = d.eye !== null ? dayWords(d) + "."
        : today ? dayWords(d) + "."
        : (d.state === "part" ? dayWords(d) + ". Finish it" : "Play it") + " late, just for practice. Your streak stays as it is.";
      $("btn-past-go").textContent = d.eye !== null ? "See the result"
        : (d.state === "part" ? "Finish" : "Play") + " No. " + day + (today ? "" : " late");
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
        const rec = Daily.get(e.day, e.late), r = rec ? rec.r : [];
        this.drawHealth(r.filter(x => x[0] < Daily.PASS).length);
        let pips = "";
        for (let i = 0; i < Daily.ROUNDS; i++) {
          pips += '<i class="pip"' + (i < r.length ? ' data-tier="' + Daily.tier(r[i][0]) + '"' : i === e.round - 1 ? ' data-now="1"' : "") + "></i>";
        }
        $("pips").innerHTML = e.late ? '<span class="late-tag">No. ' + e.day + ", played late</span>" : pips;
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
      const late = !Daily.isDone(day), s = Daily.summary(day, late);
      if (!s) { this.showHome(Engine); return; }
      resultDay = day;
      resultLate = late;
      $("result-day").textContent = "Daily Death No. " + day + (day === Daily.today() ? "" : ", " + SHORT.format(Daily.date(day)));
      $("result-late").classList.toggle("hidden", !late);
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
      $("result-skills").textContent = Eye.dayLine(day, late);
      $("share-box").classList.add("hidden");
      $("btn-share").textContent = this.canShare() ? "Share result" : "Copy result";
      show("screen-result");
      $("screen-result").scrollTop = 0;
      this.refreshResult();
    },
    // Runs on a slow clock too: at midnight the page offers the new day.
    refreshResult() {
      const today = Daily.today(), fresh = today !== resultDay && !Daily.isDone(today);
      $("btn-next").classList.toggle("hidden", !fresh);
      $("btn-next").textContent = (Daily.get(today) ? "Finish No. " : "Play No. ") + today;
      $("btn-share").classList.toggle("btn-primary", !fresh);
      const streak = Daily.streak(), mins = Math.ceil(Daily.msToNext() / 60000);
      const h = Math.floor(mins / 60), m = mins % 60;
      $("result-next").textContent = (streak > 1 ? streak + " days in a row · " : "")
        + (fresh ? "Today's run is ready" : "No. " + (today + 1) + " in " + (h ? h + "h " : "") + m + "m");
      this.drawWeek($("result-week"));
    },
    canShare() { return !!navigator.share && matchMedia("(pointer: coarse)").matches; },
    share() {
      const text = Daily.shareText(resultDay, resultLate), b = $("btn-share");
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
        if (!$("screen-past").classList.contains("hidden") && pastToday !== Daily.today()) UI.showPast(pastDay);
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
      // Past days. A tap picks a day; with keys or a controller, moving picks and A opens.
      ["home-week", "result-week"].forEach(id => $(id).addEventListener("click", (e) => {
        const b = e.target.closest(".day");
        if (b) openDay(+b.dataset.day);
      }));
      $("past-cal").addEventListener("click", (e) => {
        const b = e.target.closest(".day");
        if (!b) return;
        if (e.detail) UI.pickDay(+b.dataset.day); else openPast();
      });
      $("past-cal").addEventListener("focusin", (e) => { if (e.target.dataset.day) UI.pickDay(+e.target.dataset.day); });
      const openPast = () => { if (Daily.look(pastDay).eye !== null) UI.showResult(pastDay); else Engine.start("daily", "", pastDay); };
      $("btn-past-go").addEventListener("click", openPast);
      ["btn-past", "btn-result-past"].forEach(id => $(id).addEventListener("click", () => UI.showPast()));
      $("btn-past-home").addEventListener("click", () => UI.showHome(Engine));
      $("btn-home").addEventListener("click", () => UI.showHome(Engine));
      $("btn-mute").addEventListener("click", () => Sound.toggle());
    }
  };

  window.UI = UI;
})();
