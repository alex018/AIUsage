// The Chrome extension's panel (shared/ui.js), talking to the desktop app instead of the extension.
import { mountApp } from "./shared/ui.js";

mountApp({
  desktop: true,
  send: message => window.aiusage.send(message),
  subscribe: listener => window.aiusage.onChange(listener),
  expand: () => window.aiusage.expand(),
});
