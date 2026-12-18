// Settings and the last readings, in one JSON file in the app's data folder. No passwords or cookies:
// sign-ins live in each account's own browser storage, which Electron keeps next to it.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function createStore(file) {
  let data = {};
  try { data = JSON.parse(readFileSync(file, "utf8")) || {}; } catch { data = {}; }
  let timer;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 1));
    renameSync(`${file}.tmp`, file); // never leave a half-written file
  };
  return {
    get data() { return data; },
    save() { clearTimeout(timer); timer = setTimeout(flush, 200); },
    flush,
  };
}
