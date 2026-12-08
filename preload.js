const { contextBridge, ipcRenderer } = require('electron');

const on = (channel, cb) => ipcRenderer.on(channel, (_e, ...args) => cb(...args));

contextBridge.exposeInMainWorld('browser', {
  // tabs
  newTab: () => ipcRenderer.send('tab:new'),
  closeTab: (id) => ipcRenderer.send('tab:close', id),
  activate: (id) => ipcRenderer.send('tab:activate', id),
  tabMenu: (id) => ipcRenderer.send('tab:menu', id),
  rename: (id, name) => ipcRenderer.send('tab:rename', id, name),
  setColor: (id, color) => ipcRenderer.send('tab:color', id, color),
  focusUi: () => ipcRenderer.send('ui:focus'),
  setOverlay: (on) => ipcRenderer.send('ui:overlay', !!on),

  // navigation
  go: (text) => ipcRenderer.send('nav', 'go', text),
  back: () => ipcRenderer.send('nav', 'back'),
  forward: () => ipcRenderer.send('nav', 'forward'),
  reload: () => ipcRenderer.send('nav', 'reload'),

  // find in page
  find: (text, forward, findNext) => ipcRenderer.send('find', text, forward, findNext),
  findStop: () => ipcRenderer.send('find:stop'),

  // chrome menu + theme
  openChromeMenu: () => ipcRenderer.send('menu:chrome'),
  getTheme: () => ipcRenderer.invoke('theme:get'),
  toggleTheme: () => ipcRenderer.invoke('theme:toggle'),

  // saved sessions (named groups of tabs)
  listSessions: () => ipcRenderer.invoke('sessions:list'),
  saveSession: (name) => ipcRenderer.invoke('sessions:save', name),
  renameSession: (id, name) => ipcRenderer.invoke('sessions:rename', id, name),
  deleteSession: (id) => ipcRenderer.invoke('sessions:delete', id),
  openSession: (id) => ipcRenderer.invoke('sessions:open', id),
  showHome: () => ipcRenderer.send('sessions:home'),

  // events from the main process
  onState: (cb) => on('state', cb),
  onFavicon: (cb) => on('favicon', cb),
  onFocusAddress: (cb) => on('focus-address', cb),
  onRenameTab: (cb) => on('rename-tab', cb),
  onPickColor: (cb) => on('pick-color', cb),
  onPromptSaveSession: (cb) => on('prompt-save-session', cb),
  onRefreshSessions: (cb) => on('refresh-sessions', cb),
  onOpenFind: (cb) => on('open-find', cb),
  onCloseFind: (cb) => on('close-find', cb),
  onFindResult: (cb) => on('find-result', cb),
  onTheme: (cb) => on('theme', cb),
});
