const { contextBridge, ipcRenderer } = require('electron');

const on = (channel, cb) => ipcRenderer.on(channel, (_e, ...args) => cb(...args));

contextBridge.exposeInMainWorld('browser', {
  // tabs
  newTab: () => ipcRenderer.send('tab:new'),
  newSharedTab: () => ipcRenderer.send('tab:new-shared'),
  closeTab: (id) => ipcRenderer.send('tab:close', id),
  activate: (id) => ipcRenderer.send('tab:activate', id),
  tabMenu: (id) => ipcRenderer.send('tab:menu', id),
  reorderTab: (fromId, toId) => ipcRenderer.send('tab:reorder', fromId, toId),
  reorderTabTo: (fromId, toIndex) => ipcRenderer.send('tab:reorder-to', fromId, toIndex),
  reopenTab: () => ipcRenderer.send('tab:reopen'),
  rename: (id, name) => ipcRenderer.send('tab:rename', id, name),
  setColor: (id, color) => ipcRenderer.send('tab:color', id, color),
  setKeep: (id, kept) => ipcRenderer.send('tab:keep', id, kept),
  focusUi: () => ipcRenderer.send('ui:focus'),
  setOverlay: (on) => ipcRenderer.send('ui:overlay', !!on),
  setDownloadsPanel: (on) => ipcRenderer.send('ui:downloads-panel', !!on),
  setSuggestOpen: (on) => ipcRenderer.send('ui:suggest', !!on),
  noteActivity: () => ipcRenderer.send('ui:activity'),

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

  // permissions / downloads / proxy / panic
  respondPermission: (tabId, allow) => ipcRenderer.send('permission:respond', tabId, allow),
  cancelDownload: (id) => ipcRenderer.send('download:cancel', id),
  showDownload: (id) => ipcRenderer.send('download:show', id),
  openDownload: (id) => ipcRenderer.send('download:open', id),
  clearDownloads: () => ipcRenderer.send('download:clear'),
  setProxy: (tabId, proxy) => ipcRenderer.invoke('proxy:set', tabId, proxy),
  confirmPanic: (eraseKept) => ipcRenderer.invoke('panic:confirm', eraseKept),

  // saved sessions (named groups of tabs)
  listSessions: () => ipcRenderer.invoke('sessions:list'),
  saveSession: (name, color) => ipcRenderer.invoke('sessions:save', name, color),
  saveCurrentSession: (name, color) => ipcRenderer.invoke('sessions:save-current', name, color),
  renameSession: (id, name) => ipcRenderer.invoke('sessions:rename', id, name),
  deleteSession: (id) => ipcRenderer.invoke('sessions:delete', id),
  openSession: (id) => ipcRenderer.invoke('sessions:open', id),
  importSessions: () => ipcRenderer.invoke('sessions:import'),
  exportSessions: () => ipcRenderer.invoke('sessions:export'),
  promptSave: (mode) => ipcRenderer.send('sessions:prompt', mode),
  showHome: () => ipcRenderer.send('sessions:home'),
  listHistory: () => ipcRenderer.invoke('history:list'),
  clearHistory: () => ipcRenderer.send('history:clear'),

  // bookmarks
  listBookmarks: () => ipcRenderer.invoke('bookmarks:list'),
  toggleBookmark: () => ipcRenderer.invoke('bookmarks:toggle'),
  removeBookmark: (id) => ipcRenderer.invoke('bookmarks:remove', id),
  openBookmark: (id) => ipcRenderer.invoke('bookmarks:open', id),
  importBookmarks: () => ipcRenderer.invoke('bookmarks:import'),
  exportBookmarks: () => ipcRenderer.invoke('bookmarks:export'),

  // events from the main process
  onState: (cb) => on('state', cb),
  onFavicon: (cb) => on('favicon', cb),
  onFocusAddress: (cb) => on('focus-address', cb),
  onRenameTab: (cb) => on('rename-tab', cb),
  onPickColor: (cb) => on('pick-color', cb),
  onPromptSaveSession: (cb) => on('prompt-save-session', cb),
  onPromptProxy: (cb) => on('prompt-proxy', cb),
  onPromptPanic: (cb) => on('prompt-panic', cb),
  onPermission: (cb) => on('permission', cb),
  onDownloads: (cb) => on('downloads', cb),
  onDownloadsOpen: (cb) => on('downloads-open', cb),
  onDownloadsFloat: (cb) => on('downloads-float', cb),
  onToast: (cb) => on('toast', cb),
  onRefreshSessions: (cb) => on('refresh-sessions', cb),
  onRefreshBookmarks: (cb) => on('refresh-bookmarks', cb),
  onRefreshHistory: (cb) => on('refresh-history', cb),
  onCloseSuggest: (cb) => on('close-suggest', cb),
  onDownloadsClose: (cb) => on('downloads-close', cb),
  onOpenFind: (cb) => on('open-find', cb),
  onCloseFind: (cb) => on('close-find', cb),
  onFindResult: (cb) => on('find-result', cb),
  onTheme: (cb) => on('theme', cb),
});
