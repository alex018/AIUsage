// The only bridge between the panel page and the app: send a message, hear about changes, open the dashboard.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("aiusage", {
  send: message => ipcRenderer.invoke("aiusage:send", message),
  expand: () => ipcRenderer.invoke("aiusage:expand"),
  onChange: listener => {
    const handler = () => listener();
    ipcRenderer.on("aiusage:changed", handler);
    return () => ipcRenderer.removeListener("aiusage:changed", handler);
  },
});
