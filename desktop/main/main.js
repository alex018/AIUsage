// AIUsage for Windows (and Mac): a tray icon with the same panel as the Chrome extension. Each account signs in
// on the real site in its own browser storage, so several accounts of one service can be shown at once.
import { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, screen, shell } from "electron";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createStore } from "./store.js";
import { createController } from "./controller.js";
import { signIn, fetchUsage, clearAccount } from "./site.js";
import { sampleData } from "./sample.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const smoke = process.argv.includes("--smoke"); // test run: sample numbers, pictures of the panel, then quit
const startHidden = process.argv.includes("--hidden"); // started with Windows: stay in the tray
const icon = join(root, "build", "icon.png");

if (smoke) app.setPath("userData", mkdtempSync(join(tmpdir(), "aiusage-smoke-")));
if (!smoke && !app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId("app.aiusage.desktop");

let tray, panel, dashboard, controller, store;
const panels = () => [panel, dashboard].filter(win => win && !win.isDestroyed());
const notify = () => panels().forEach(win => win.webContents.send("aiusage:changed"));

function setBadge({ text, title }) {
  if (!tray) return;
  tray.setToolTip(title);
  if (process.platform === "darwin") tray.setTitle(text ? ` ${text}` : "");
}

function makeWindow({ dashboardView = false } = {}) {
  const win = new BrowserWindow({
    width: dashboardView ? 1080 : 400, height: dashboardView ? 820 : 580, useContentSize: true, show: false, icon,
    resizable: dashboardView, maximizable: dashboardView, fullscreenable: false, autoHideMenuBar: true,
    title: "AIUsage", backgroundColor: "#101518",
    webPreferences: { preload: join(root, "main", "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.setMenuBarVisibility(false);
  // The panel never navigates away or opens pages; links go to the real browser.
  win.webContents.on("will-navigate", event => event.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.loadFile(join(root, "app", "index.html"), dashboardView ? { query: { view: "dashboard" } } : undefined);
  return win;
}

function showPanel() {
  if (!panel || panel.isDestroyed()) {
    panel = makeWindow();
    panel.on("close", event => {
      // Closing the panel keeps AIUsage in the tray.
      if (!app.isQuitting) { event.preventDefault(); panel.hide(); }
    });
  }
  // Next to the tray icon when there is one (bottom right on Windows, top right on a Mac).
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const [width, height] = panel.getSize();
  const bounds = tray?.getBounds();
  const x = bounds?.width ? Math.round(bounds.x + bounds.width / 2 - width / 2) : area.x + area.width - width - 12;
  const y = bounds?.width && bounds.y < area.y + area.height / 2 ? area.y + 8 : area.y + area.height - height - 8;
  panel.setPosition(Math.max(area.x, Math.min(x, area.x + area.width - width)), y);
  panel.show();
  panel.focus();
}

function togglePanel() {
  if (panel && !panel.isDestroyed() && panel.isVisible() && panel.isFocused()) panel.hide();
  else showPanel();
}

function showDashboard() {
  if (!dashboard || dashboard.isDestroyed()) {
    dashboard = makeWindow({ dashboardView: true });
    dashboard.once("ready-to-show", () => dashboard.show());
  } else {
    dashboard.show();
    dashboard.focus();
  }
}

function trayMenu() {
  const startsWithSystem = app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin;
  return Menu.buildFromTemplate([
    { label: "Open AIUsage", click: showPanel },
    { label: "Open dashboard", click: showDashboard },
    { label: "Refresh all", click: () => controller.refresh().catch(() => {}) },
    { type: "separator" },
    { label: process.platform === "darwin" ? "Open at login" : "Start with Windows", type: "checkbox", checked: startsWithSystem,
      click: item => { app.setLoginItemSettings({ openAtLogin: item.checked, args: ["--hidden"] }); tray.setContextMenu(trayMenu()); } },
    { type: "separator" },
    { label: "Quit AIUsage", click: () => { app.isQuitting = true; app.quit(); } },
  ]);
}

/** Only our own panel pages may send commands. */
function fromPanel(event) {
  return event.senderFrame?.url?.startsWith("file://") && panels().some(win => win.webContents === event.sender);
}

async function runSmoke() {
  // Sample numbers only (clearly labelled), no network: check that the panel, the dashboard and the IPC work.
  const out = process.env.AIUSAGE_SMOKE_OUT || app.getPath("temp");
  showPanel();
  showDashboard();
  await new Promise(resolve => setTimeout(resolve, 2500));
  for (const [name, win] of [["panel", panel], ["dashboard", dashboard]]) {
    const image = await win.webContents.capturePage();
    writeFileSync(join(out, `aiusage-${name}.png`), image.toPNG());
  }
  const text = await panel.webContents.executeJavaScript("document.body.innerText");
  writeFileSync(join(out, "aiusage-panel.txt"), text);
  console.log(`Smoke pictures in ${out}`);
  app.isQuitting = true;
  app.quit();
}

app.whenReady().then(async () => {
  store = createStore(join(app.getPath("userData"), "aiusage.json"));
  if (smoke) Object.assign(store.data, sampleData(Date.now()));
  controller = createController({
    store, version: app.getVersion(), notify, setBadge,
    signIn: (id, options) => signIn(id, { ...options, icon }),
    clearAccount,
    fetchUsage: smoke ? async () => ({ status: 0 }) : (provider, id) => fetchUsage(provider, id),
  });
  ipcMain.handle("aiusage:send", async (event, message) => {
    if (!fromPanel(event)) return { ok: false, error: "Not allowed" };
    try { return await controller.handle(message); }
    catch (error) { return { ok: false, error: error.message }; }
  });
  ipcMain.handle("aiusage:expand", event => { if (fromPanel(event)) showDashboard(); });

  // Mac: a one-colour menu bar icon (tray.png and tray@2x.png). Windows: the app icon, small.
  const trayImage = process.platform === "darwin"
    ? nativeImage.createFromPath(join(root, "build", "tray.png"))
    : nativeImage.createFromPath(icon).resize({ width: 16, height: 16, quality: "best" });
  if (process.platform === "darwin") trayImage.setTemplateImage(true);
  tray = new Tray(trayImage);
  tray.setContextMenu(trayMenu());
  // Windows: a click opens the panel, a right-click the menu. A Mac shows the menu on click.
  tray.on("click", togglePanel);
  controller.badge();

  if (smoke) return runSmoke();
  if (!startHidden) showPanel();
  // Read everything now, then every 15 minutes (accounts that need a new sign-in wait for it).
  const tick = () => controller.refresh(controller.due(), { automatic: true }).catch(() => {});
  setTimeout(tick, 3000);
  setInterval(tick, 60_000 * 5); // each account is read when its 15 minutes are up
});

app.on("second-instance", () => showPanel());
app.on("activate", () => showPanel());
// Keep running in the tray when every window is closed.
app.on("window-all-closed", () => {});
app.on("before-quit", () => { app.isQuitting = true; store?.flush(); });
