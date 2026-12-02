import { mountApp } from "./ui.js";

mountApp({
  send: message => chrome.runtime.sendMessage(message),
  subscribe: listener => {
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  },
  expand: () => chrome.tabs.create({ url: chrome.runtime.getURL("popup.html?view=dashboard") }),
});
