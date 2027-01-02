# Design or Death

**WarioWare for design** — rapid-fire microgames, each testing one design instinct in ~5 seconds, at escalating speed. Miss three and you're dead.

The look: black type on paper, marked up in red pen. Three hearts of health, one lost per miss; the skull is kept for the end of a run. No build, no server, no dependencies — pure HTML/CSS/vanilla JS (house Variant A).

## Run it

Double-click `index.html`. It runs from `file://` — data loads as a plain script, so no server is needed. (For a clean localhost run: `python -m http.server 8000` then open `http://localhost:8000`.)

## Two modes

- **Daily Death**: nine games, the same run for everyone on that calendar date, one try. Three rows of rising difficulty, a 3 × 3 result, a streak, and a spoiler-free text to share. Fewer than three misses and you're alive.
- **Endless**: random games, 3 lives, a difficulty tier every 5 rounds. Best score in localStorage (`dod_best_gauntlet`).

Both show an **eye score** after every game: how close you were, out of 100. 70 is the edge of a pass, 90 and up is spot on.

Anything short of spot on shows your own answer beside the right one: red is yours, black is right. A near miss (40 to 69) leans and sounds a slipped note; a wild one shakes.

Fair limits: type games allow a share of the type size, never fixed pixels, so phone and desktop are equally hard. Color games compare how different two colors *look* (`looksOff` in `js/microgames.js`, OKLab distance), not raw RGB or hue degrees.

Someone's very first game on a browser holds its clock until their first touch, key or stick move (`Engine.isNew`, `dod_met` in localStorage). It happens once and never changes a score.

Daily results live in localStorage (`dod_daily`), saved after each game, so leaving halfway keeps your place.

## Past days

Home and the daily result show the last seven days, with one pen stroke under the current streak. **Past days** is a calendar back to No. 1: a finished day opens its result, a missed one can be played late with that day's own nine games. Late play is saved in `dod_late` and never touches `dod_daily`, the streak or the real day's share text; its marks are in pencil (grey) and its scores count towards Your eye, like practice. A day left halfway is finished late from where it stopped.

## Your eye

Scores add up to a reading in four skills (type, color, space, history), a habit when slips keep going one way, and a practice run of the weakest skill. The last five plays of each game count. Daily scores are read from `dod_daily`; endless and practice scores are kept in `dod_eye`. Practice never changes the endless best. A new game needs its id in one skill at the top of `js/eye.js`.

## Structure

```
index.html          6 screens (home / play / over / daily result / your eye / past days) + script order
css/style.css        the red pen look: paper, ink, one red
og.png               the picture a shared link shows, 1200 x 630
art/                 museum objects cut out for the poster games (`ART` and `OBJECTS` in `js/posters.js`; Cleveland Museum of Art Open Access, CC0)
fonts/               Archivo, Reenie Beanie, Young Serif and Playfair Display, self-hosted (OFL)
js/pen.js            the red pen: rings, ticks, hearts and the skulls, all one line width
js/microgames.js     MICROGAMES registry — add a game = one entry, no engine change
js/posters.js        the poster games: full-color posters with one thing wrong
js/engine.js         Engine state machine (owns the clock + scoring)
js/daily.js          Daily Death: the day's run, saved results, streak, share text
js/eye.js            Your eye: four skills read from saved scores, and practice runs
js/ui.js             screens, HUD, command flash, countdown, sound
js/app.js            boot(): feature check → wire UI → seed home
data/content.js      DOD_CONTENT — per-microgame content pools
```

## Adding a poster game

This is the shape new games take. Every one is a single quick gesture: one tap, one drag where letting go is the answer, or a few quick taps (Pump). Handles and sliders (Slice, the color games) wait for every one to be set and let go. No Lock in button, and a short clock (`POSTER_MS` in `js/engine.js`). Games with two things to set get three seconds more (`TWO` in `js/posters.js`), and the clock stops for the beat before an answer settles. Any right answer must be in reach of one drag that starts mid-screen: 150 px at most. Append to `POSTERS` in `js/posters.js` (the comment at the top explains `make`), give it a hint in `how`, and add its id to a new row of `POOLS` in `js/daily.js`.

Pictures: list a game's files in `art`. They load when a run needs them (`Engine.preload`), a failed one is tried again, and the clock waits until they are in. If the seed decides the picture, that must be the first roll in `make`, so it can be fetched ahead.

Style, Painter, Building and Name it test what you know: `STYLES`, `PAINTERS`, `BUILDINGS` and `COLORS` in `js/posters.js`, with their pictures in `art/hist/`. Use only pictures a museum marks as CC0 or public domain, give a clue the player can see, and never offer two answers that could both be right.

## Adding any other microgame

Add an entry to `MICROGAMES` in `js/microgames.js`:

```js
mygame: {
  id: "mygame",
  command: "SNAP!",
  create(stage, ctx) {
    // render into `stage`; settle once with ctx.judge(r, note):
    // r = how far off, as a share of what you allow (0 perfect, 1 edge of a pass).
    // ctx = { difficulty, rng, content, onDrag, judge, score, win, lose }
    return { destroy() { /* cleanup listeners */ } };
  }
}
```
The engine handles the timer, scoring, lives, and juice automatically. Endless and Daily Death both draw from the newest row of `POOLS`: append a row to `POOLS` in `js/daily.js` starting on a future day; never edit an older row, or past days change. Use only `ctx.rng` for chance.

## Deploy

Push to `main` → GitHub Pages (repo `chedonline/designordeath.com`). `CNAME` points at the custom domain.
⚠️ **Domain expires 08/29/2026 — renew before the DNS/custom-domain cutover.**

## Roadmap (M2+)

More microgames (TAP!, MATCH!, REAL?, TYPE!) · boss/themed sets.
