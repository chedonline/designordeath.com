/* Copies the website's game into app/www, so the site and the app share one game.
   Run: npm run www */
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, ".."), out = join(here, "www");
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const d of ["css", "js", "data", "fonts", "art"]) {
  if (existsSync(join(root, d))) cpSync(join(root, d), join(out, d), { recursive: true });
}
cpSync(join(here, "app.css"), join(out, "css/app.css"));

const page = readFileSync(join(root, "index.html"), "utf8");
const sheet = '<link rel="stylesheet" href="css/style.css">';
if (!page.includes(sheet)) throw new Error("index.html changed: can't find the stylesheet line");
writeFileSync(join(out, "index.html"), page
  .replace(sheet, sheet + '\n  <link rel="stylesheet" href="css/app.css">')
  .replace(/\n\s*<meta name="description"[^>]*>/, ""));
console.log("app/www is ready");
