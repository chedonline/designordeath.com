/* Test pictures only: opens the app on one screen. Never part of the app. */
(function () {
  const scene = window.SCENE;
  localStorage.setItem("dod_met", "1");   // not a first visit, so no "the clock waits" note
  const sheet = ["home", "result", "past"].includes(scene);
  if (scene === "result" || scene === "past") {
    const day = Daily.today(), marks = [96, 88, 100, 74, 91, 52, 83, 97, 79];
    Daily.run(day).forEach((g, i) => Daily.record(day, g.id, marks[i], ""));
  } else if (!sheet) {
    window.addEventListener("load", () => { Engine.draw = () => ({ id: scene, seed: 7 }); });
  }
  window.addEventListener("load", () => setTimeout(() => {
    if (scene === "result") document.getElementById("btn-daily").click();
    else if (scene === "past") document.getElementById("btn-past").click();
    else if (!sheet) {
      document.getElementById("btn-play").click();
      setTimeout(() => Engine.stopTimer(), 3500);   // hold the clock, so a slow simulator can't run it out
    }
  }, 1500));
})();
