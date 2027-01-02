/* DESIGN OR DEATH — boot.
   Single IIFE: feature-check, wire the UI, seed the home screen. Mirrors
   citydrawer's app.js guard-chain-then-hand-off pattern. */
(function boot() {
  "use strict";

  // Minimum capability: pointer events + rAF. Every modern browser has these;
  // if not, the page is still readable, it just won't animate.
  const ok = "PointerEvent" in window && "requestAnimationFrame" in window;
  if (!ok) {
    const b = document.getElementById("btn-daily");
    if (b) { b.textContent = "Unsupported browser"; b.disabled = true; }
    return;
  }

  UI.init();
  Engine.init();

  // Controller / keyboard: up / down walks the visible screen's buttons, A (or
  // Enter) presses the one in hand, or the main one, and B (or Esc) goes home.
  const here = (sel) => Array.from(document.querySelectorAll(".screen:not(.hidden) .home-inner " + sel))
    .filter(n => n.offsetParent);
  Input.menu = {
    confirm() {
      const held = here("button").indexOf(document.activeElement) >= 0 ? document.activeElement : null;
      const b = held || here(".btn-primary")[0];
      if (b) b.click();
    },
    back() {
      if (Engine.state === "idle" || Engine.state === "dead") UI.showHome(Engine);
    },
    step(dx, dy) {
      const all = here("button");
      if (!all.length) return;
      let i = all.indexOf(document.activeElement);
      if (i < 0) i = all.indexOf(here(".btn-primary")[0]);
      all[(i + (dx + dy > 0 ? 1 : -1) + all.length) % all.length].focus();
    }
  };
  Input.init();
  // Controller status pill + check modal (shared across the Slate games).
  PadKit.mount();
  document.getElementById("btn-pad").addEventListener("click", (e) => { e.currentTarget.blur(); PadKit.open(); });
  // Touch / mouse: the one Lock in button commits whatever game is on screen.
  document.getElementById("btn-lock").addEventListener("click", () => { if (Input.handler) Input.confirm(true); });
  UI.showHome(Engine);
  // Today's pictures, once the page itself is done loading.
  if (document.readyState === "complete") Engine.preload(); else window.addEventListener("load", () => Engine.preload());
})();
