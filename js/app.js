/* DESIGN OR DEATH — boot.
   Single IIFE: feature-check, wire the UI, seed the home screen. Mirrors
   citydrawer's app.js guard-chain-then-hand-off pattern. */
(function boot() {
  "use strict";

  // Minimum capability: pointer events + rAF. Every modern browser has these;
  // if not, the page is still readable, it just won't animate.
  const ok = "PointerEvent" in window && "requestAnimationFrame" in window;
  if (!ok) {
    const b = document.getElementById("btn-play");
    if (b) { b.textContent = "Unsupported browser"; b.disabled = true; }
    return;
  }

  UI.init();
  Engine.init();

  // Controller / keyboard: A (or Enter) presses the visible screen's main
  // button, B (or Esc) goes home from the game-over screen.
  Input.menu = {
    confirm() {
      const b = document.querySelector(".screen:not(.hidden) .home-inner .btn-primary");
      if (b) b.click();
    },
    back() {
      const over = document.getElementById("screen-over");
      if (!over.classList.contains("hidden")) document.getElementById("btn-home").click();
    }
  };
  Input.init();
  // Controller status pill + check modal (shared across the Slate games).
  PadKit.mount();
  document.getElementById("btn-pad").addEventListener("click", (e) => { e.currentTarget.blur(); PadKit.open(); });
  // Touch / mouse: the one Lock in button commits whatever game is on screen.
  document.getElementById("btn-lock").addEventListener("click", () => { if (Input.handler) Input.confirm(true); });
  document.getElementById("home-best").textContent = Engine.best;
})();
