// The panel, looks, pace rules, parsers and page reader are shared with the Chrome extension: copy them in
// (app/shared is not committed), so one fix serves both. Run by `npm start`, `npm test` and the builds.
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const extension = join(root, "..", "chrome-extension");
const target = join(root, "app", "shared");
rmSync(target, { recursive: true, force: true });
mkdirSync(join(target, "icons"), { recursive: true });
for (const file of ["ui.js", "looks.js", "pace.js", "parsers.js", "providers.js", "page-fetch.js"]) {
  cpSync(join(extension, "src", file), join(target, file));
}
cpSync(join(extension, "popup.css"), join(target, "popup.css"));
for (const size of [16, 32, 48, 128]) cpSync(join(extension, "icons", `${size}.png`), join(target, "icons", `${size}.png`));
console.log("Shared panel code copied from chrome-extension/.");
