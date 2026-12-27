const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktopFiles", {
  saveImage: (payload) => ipcRenderer.invoke("cover:image:save", payload),
  getActiveDocument: () => ipcRenderer.invoke("workspace:active-document:get"),
  onActiveDocumentChanged(callback) {
    if (typeof callback !== "function") throw new TypeError("onActiveDocumentChanged 需要回调函数。");
    const listener = (_event, value) => callback(value || null);
    ipcRenderer.on("cover:active-document-changed", listener);
    return () => ipcRenderer.removeListener("cover:active-document-changed", listener);
  },
});
