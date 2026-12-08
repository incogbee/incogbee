const { app, BaseWindow, WebContentsView, ipcMain, Menu, clipboard, net, nativeTheme } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

app.setName('IncogBee');

const CHROME_HEIGHT = 68; // tab strip (32) + toolbar (36)
const ICON = path.join(__dirname, 'assets', 'icon.png');
const PREFS_PATH = () => path.join(app.getPath('userData'), 'prefs.json');
const SESSIONS_PATH = () => path.join(app.getPath('userData'), 'sessions.json');

function loadPrefs() {
  try {
    return JSON.parse(fs.readFileSync(PREFS_PATH(), 'utf8'));
  } catch {
    return {};
  }
}

function savePrefs(patch) {
  const next = { ...loadPrefs(), ...patch };
  try {
    fs.writeFileSync(PREFS_PATH(), JSON.stringify(next));
  } catch {
    /* prefs are best-effort */
  }
  return next;
}

function loadSessions() {
  try {
    const data = JSON.parse(fs.readFileSync(SESSIONS_PATH(), 'utf8'));
    return { sessions: Array.isArray(data.sessions) ? data.sessions : [] };
  } catch {
    return { sessions: [] };
  }
}

function writeSessions(data) {
  try {
    fs.writeFileSync(SESSIONS_PATH(), JSON.stringify({ sessions: data.sessions || [] }));
  } catch {
    /* sessions are best-effort */
  }
}

function isBlankUrl(url) {
  return !url || url === 'about:blank';
}

function activeIsBlank() {
  const wc = activeWebContents();
  if (!wc) return true;
  return isBlankUrl(wc.getURL());
}

function captureOpenTabs() {
  return [...tabs.values()]
    .map((t) => {
      const url = t.view.webContents.getURL();
      return {
        url,
        name: t.name || '',
        color: t.color,
      };
    })
    .filter((t) => /^https?:/i.test(t.url));
}

function listSavedSessions() {
  return loadSessions().sessions;
}

function saveOpenTabsAs(name) {
  const tabList = captureOpenTabs();
  if (!tabList.length) return { ok: false, error: 'no-tabs' };
  const data = loadSessions();
  const session = {
    id: crypto.randomUUID(),
    name: String(name ?? '').trim().slice(0, 48) || 'Saved session',
    createdAt: Date.now(),
    tabs: tabList,
  };
  data.sessions.unshift(session);
  writeSessions(data);
  return { ok: true, session };
}

function renameSavedSession(id, name) {
  const data = loadSessions();
  const session = data.sessions.find((s) => s.id === id);
  if (!session) return { ok: false, error: 'missing' };
  session.name = String(name ?? '').trim().slice(0, 48) || session.name;
  writeSessions(data);
  return { ok: true, session };
}

function deleteSavedSession(id) {
  const data = loadSessions();
  const next = data.sessions.filter((s) => s.id !== id);
  if (next.length === data.sessions.length) return { ok: false, error: 'missing' };
  writeSessions({ sessions: next });
  return { ok: true };
}

function openSavedSession(id) {
  const session = loadSessions().sessions.find((s) => s.id === id);
  if (!session) return { ok: false, error: 'missing' };
  const entries = (session.tabs || []).filter((t) => t && /^https?:/i.test(t.url));
  if (!entries.length) return { ok: false, error: 'empty' };

  const blankIds = [...tabs.entries()]
    .filter(([, t]) => isBlankUrl(t.view.webContents.getURL()))
    .map(([tabId]) => tabId);
  const hadRealTabs = [...tabs.values()].some((t) => !isBlankUrl(t.view.webContents.getURL()));

  for (const entry of entries) {
    createTab(entry.url, { name: entry.name || '', color: entry.color });
  }

  // Drop leftover welcome blanks when they were the only tabs before restore.
  if (!hadRealTabs) {
    for (const blankId of blankIds) closeTab(blankId);
  }

  return { ok: true };
}

function showWelcome() {
  for (const [id, t] of tabs) {
    if (isBlankUrl(t.view.webContents.getURL())) {
      if (id === activeId) {
        layout();
        push();
        ui.webContents.focus();
        toUi('focus-address');
        toUi('refresh-sessions');
      } else {
        activate(id);
      }
      return;
    }
  }
  createTab();
}

function setChromeOverlay(on) {
  chromeOverlay = !!on;
  layout();
}

function promptSaveSession() {
  setChromeOverlay(true);
  ui.webContents.focus();
  toUi('prompt-save-session', captureOpenTabs().length);
}

function newTabOrFocus() {
  // Alone on the welcome blank → focus the address bar instead of stacking blanks.
  if (tabs.size === 1 && activeIsBlank()) {
    ui.webContents.focus();
    toUi('focus-address');
    return;
  }
  createTab();
}

function applyTheme(source) {
  const theme = source === 'light' ? 'light' : 'dark';
  nativeTheme.themeSource = theme;
  savePrefs({ theme });
  if (win && !win.isDestroyed()) {
    win.setBackgroundColor(theme === 'dark' ? '#1a1e24' : '#f0f2f5');
  }
  toUi('theme', theme);
  return theme;
}

function toggleTheme() {
  return applyTheme(nativeTheme.shouldUseDarkColors ? 'light' : 'dark');
}

// Default palette for new tabs. People can pick any RGB colour afterwards.
const COLORS = ['#3d7be8', '#ef6a55', '#e0a010', '#2fa66a', '#8b5cf6', '#e0569b', '#1aa7b8', '#6b7a8c'];

let win = null;
let ui = null; // the view that draws the tab strip and address bar
const tabs = new Map(); // id -> { id, view, title, name, color, faviconUrl }
let activeId = null;
let nextId = 1;
let chromeOverlay = false; // full-window chrome while a modal is open

// ---------- helpers ----------

function toUrl(input) {
  const text = input.trim();
  if (!text) return 'about:blank';
  if (/^https?:\/\//i.test(text)) return text;
  if (/^localhost(:\d+)?(\/.*)?$/i.test(text)) return 'http://' + text;
  if (/^[^\s/]+\.[^\s/]{2,}(\/\S*)?$/.test(text)) return 'https://' + text;
  return 'https://duckduckgo.com/?q=' + encodeURIComponent(text);
}

function normalizeColor(input) {
  const raw = String(input ?? '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`.toLowerCase();
  }
  return null;
}

function pickColor() {
  const used = new Set([...tabs.values()].map((t) => t.color.toLowerCase()));
  const free = COLORS.find((hex) => !used.has(hex.toLowerCase()));
  return free || COLORS[tabs.size % COLORS.length];
}

function snapshot() {
  return {
    activeId,
    tabs: [...tabs.values()].map((t) => {
      const wc = t.view.webContents;
      return {
        id: t.id,
        name: t.name,
        title: t.title,
        url: wc.getURL(),
        loading: wc.isLoading(),
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward(),
        color: t.color,
      };
    }),
  };
}

function toUi(channel, ...args) {
  if (ui && !ui.webContents.isDestroyed()) ui.webContents.send(channel, ...args);
}

function push() {
  layout();
  toUi('state', snapshot());
}

function layout() {
  if (!win || win.isDestroyed() || !ui) return;
  // Use contentView bounds (not window outer/content bounds) — child
  // WebContentsView coords are relative to contentView. Also required on
  // Linux where 'resize' can report stale getContentBounds() values.
  const { width, height } = win.contentView.getBounds();
  // Welcome and modals both need the chrome view to cover the page area.
  const expand = chromeOverlay || activeIsBlank();
  if (expand) {
    ui.setBounds({ x: 0, y: 0, width, height });
    for (const t of tabs.values()) {
      t.view.setVisible(false);
      t.view.setBounds({
        x: 0,
        y: CHROME_HEIGHT,
        width,
        height: Math.max(0, height - CHROME_HEIGHT),
      });
    }
  } else {
    ui.setBounds({ x: 0, y: 0, width, height: CHROME_HEIGHT });
    for (const t of tabs.values()) {
      t.view.setVisible(t.id === activeId);
      t.view.setBounds({
        x: 0,
        y: CHROME_HEIGHT,
        width,
        height: Math.max(0, height - CHROME_HEIGHT),
      });
    }
  }
}

function activeWebContents() {
  return tabs.get(activeId)?.view.webContents ?? null;
}

// ---------- favicons ----------
// Fetched here, without cookies, and handed to the UI as a data URL.
// If the UI view loaded favicon URLs itself, a site could set a cookie on its
// favicon response and use it to link two tabs together.

const faviconCache = new Map();

async function loadFavicon(url) {
  if (!/^https?:/i.test(url)) return '';
  if (faviconCache.has(url)) return faviconCache.get(url);
  let data = '';
  try {
    const res = await net.fetch(url, { credentials: 'omit' });
    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (res.ok && /^image\/(png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon|svg\+xml)$/.test(type)) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length <= 100_000) data = `data:${type};base64,${buf.toString('base64')}`;
    }
  } catch {
    /* no favicon, that's fine */
  }
  faviconCache.set(url, data);
  return data;
}

// ---------- tabs ----------

function createTab(url = 'about:blank', { name = '', color = '' } = {}) {
  const id = nextId++;
  const colorHex = normalizeColor(color) || pickColor();

  const view = new WebContentsView({
    webPreferences: {
      // No "persist:" prefix, so this session lives in memory only.
      // Each tab gets its own partition = its own cookies, localStorage,
      // IndexedDB, cache and service workers.
      partition: `tab-${id}`,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // No preload on purpose: remote pages get no access to your IPC.
    },
  });

  const wc = view.webContents;
  const tab = { id, view, title: '', name, color: colorHex, faviconUrl: '' };
  tabs.set(id, tab);

  // Deny camera, mic, location, notifications, etc. by default.
  wc.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));

  // Links that open a new window become a new isolated tab.
  wc.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/i.test(target)) createTab(target);
    return { action: 'deny' };
  });

  // Only http(s) navigations are allowed (blocks file://, etc.).
  const guard = (event, target) => {
    if (!/^https?:/i.test(target)) event.preventDefault();
  };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', guard);

  wc.on('page-title-updated', (_e, title) => {
    tab.title = title;
    push();
  });
  for (const evt of ['did-navigate', 'did-navigate-in-page', 'did-start-loading', 'did-stop-loading']) {
    wc.on(evt, push);
  }

  // Favicons
  wc.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      tab.faviconUrl = '';
      toUi('favicon', id, '');
    }
  });
  wc.on('page-favicon-updated', async (_e, favicons) => {
    const url = favicons[0];
    if (!url) return;
    tab.faviconUrl = url;
    const data = await loadFavicon(url);
    if (tabs.has(id) && tab.faviconUrl === url) toUi('favicon', id, data);
  });

  // Find in page results
  wc.on('found-in-page', (_e, result) => {
    if (id === activeId) toUi('find-result', { active: result.activeMatchOrdinal, total: result.matches });
  });

  // Right-click menu inside pages (follows nativeTheme for dark/light chrome)
  wc.on('context-menu', (_e, p) => {
    const items = [];
    if (/^https?:/i.test(p.linkURL)) {
      items.push(
        { label: 'Open in new session', click: () => createTab(p.linkURL) },
        { label: 'Copy link', click: () => clipboard.writeText(p.linkURL) },
        { type: 'separator' }
      );
    }
    if (p.isEditable) {
      items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' });
    } else if (p.selectionText) {
      items.push(
        { role: 'copy' },
        {
          label: 'Search for “' + p.selectionText.trim().slice(0, 28) + (p.selectionText.trim().length > 28 ? '…' : '') + '”',
          click: () => createTab('https://duckduckgo.com/?q=' + encodeURIComponent(p.selectionText.trim())),
        },
        { type: 'separator' }
      );
    }
    items.push(
      { label: 'Back', accelerator: 'Alt+Left', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: 'Forward', accelerator: 'Alt+Right', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => wc.reload() },
      { type: 'separator' },
      { label: 'Inspect element', click: () => wc.inspectElement(p.x, p.y) }
    );
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  win.contentView.addChildView(view);
  if (url !== 'about:blank') wc.loadURL(url).catch(() => {});
  activate(id);
  return id;
}

function activate(id) {
  if (!tabs.has(id) || id === activeId) return;

  // Clear find highlights on the tab we are leaving.
  activeWebContents()?.stopFindInPage('clearSelection');
  toUi('close-find');

  activeId = id;
  // Visibility is finalized in layout() (hides content under welcome).
  layout();
  toUi('state', snapshot());

  const wc = tabs.get(id).view.webContents;
  if (isBlankUrl(wc.getURL())) {
    ui.webContents.focus();
    toUi('focus-address');
  } else {
    wc.focus();
  }
}

function closeTab(id) {
  const tab = tabs.get(id);
  if (!tab) return;

  const ids = [...tabs.keys()];
  const idx = ids.indexOf(id);
  tabs.delete(id);
  win.contentView.removeChildView(tab.view);

  // Wipe everything the tab stored, then destroy it.
  const wc = tab.view.webContents;
  const ses = wc.session;
  ses
    .clearStorageData()
    .then(() => ses.clearCache())
    .catch(() => {})
    .finally(() => {
      if (!wc.isDestroyed()) wc.close();
    });

  if (tabs.size === 0) {
    activeId = null;
    createTab();
  } else if (activeId === id) {
    activeId = null; // force activate() to switch
    activate(ids[idx + 1] ?? ids[idx - 1]);
  } else {
    push();
  }
}

function cycleTab(step) {
  const ids = [...tabs.keys()];
  const i = ids.indexOf(activeId);
  activate(ids[(i + step + ids.length) % ids.length]);
}

function selectTab(n) {
  const ids = [...tabs.keys()];
  activate(n === 9 ? ids[ids.length - 1] : ids[n - 1]);
}

function requestRename(id) {
  ui.webContents.focus();
  toUi('rename-tab', id);
}

function requestColorPick(id) {
  const tab = tabs.get(id);
  if (!tab) return;
  ui.webContents.focus();
  toUi('pick-color', id, tab.color);
}

function setTabColor(id, color) {
  const tab = tabs.get(id);
  const hex = normalizeColor(color);
  if (!tab || !hex) return;
  tab.color = hex;
  push();
}

function showTabMenu(id) {
  const tab = tabs.get(id);
  if (!tab) return;
  Menu.buildFromTemplate([
    { label: 'Rename session', accelerator: 'F2', click: () => requestRename(id) },
    { label: 'Change colour…', click: () => requestColorPick(id) },
    { type: 'separator' },
    {
      label: 'Duplicate in new session',
      click: () => {
        const url = tab.view.webContents.getURL();
        createTab(url || 'about:blank');
      },
    },
    {
      label: 'Close other sessions',
      click: () => {
        for (const other of [...tabs.keys()]) if (other !== id) closeTab(other);
        activate(id);
      },
    },
    { type: 'separator' },
    { label: 'Close', accelerator: 'CmdOrCtrl+W', click: () => closeTab(id) },
  ]).popup({ window: win });
}

function zoom(delta) {
  const wc = activeWebContents();
  if (!wc) return;
  wc.setZoomLevel(delta === 0 ? 0 : Math.max(-3, Math.min(5, wc.getZoomLevel() + delta)));
}

function openFind() {
  ui.webContents.focus();
  toUi('open-find');
}

function showChromeMenu() {
  const dark = nativeTheme.shouldUseDarkColors;
  const savable = captureOpenTabs().length > 0;
  Menu.buildFromTemplate([
    { label: 'New tab', accelerator: 'CmdOrCtrl+T', click: () => newTabOrFocus() },
    { label: 'Rename session', accelerator: 'F2', click: () => activeId && requestRename(activeId) },
    { type: 'separator' },
    {
      label: 'Save open tabs as…',
      accelerator: 'CmdOrCtrl+Shift+S',
      enabled: savable,
      click: () => promptSaveSession(),
    },
    { label: 'Saved sessions', click: () => showWelcome() },
    { type: 'separator' },
    { label: 'Find in page', accelerator: 'CmdOrCtrl+F', click: () => openFind() },
    { type: 'separator' },
    { label: 'Zoom in', accelerator: 'CmdOrCtrl+Plus', click: () => zoom(0.5) },
    { label: 'Zoom out', accelerator: 'CmdOrCtrl+-', click: () => zoom(-0.5) },
    { label: 'Actual size', accelerator: 'CmdOrCtrl+0', click: () => zoom(0) },
    { type: 'separator' },
    { label: dark ? 'Light theme' : 'Dark theme', click: () => toggleTheme() },
  ]).popup({ window: win });
}

// ---------- IPC (only accepted from the browser UI view) ----------

const fromUi = (e) => ui && e.sender === ui.webContents;

ipcMain.on('tab:new', (e) => fromUi(e) && newTabOrFocus());
ipcMain.on('tab:close', (e, id) => fromUi(e) && closeTab(id));
ipcMain.on('tab:activate', (e, id) => fromUi(e) && activate(id));
ipcMain.on('tab:menu', (e, id) => fromUi(e) && showTabMenu(id));
ipcMain.on('tab:rename', (e, id, name) => {
  if (!fromUi(e)) return;
  const tab = tabs.get(id);
  if (!tab) return;
  tab.name = String(name ?? '').trim().slice(0, 24);
  push();
});
ipcMain.on('tab:color', (e, id, color) => fromUi(e) && setTabColor(id, color));
ipcMain.on('ui:focus', (e) => fromUi(e) && ui.webContents.focus());
ipcMain.on('menu:chrome', (e) => fromUi(e) && showChromeMenu());
ipcMain.handle('theme:get', () => (nativeTheme.shouldUseDarkColors ? 'dark' : 'light'));
ipcMain.handle('theme:toggle', (e) => (fromUi(e) ? toggleTheme() : nativeTheme.shouldUseDarkColors ? 'dark' : 'light'));

ipcMain.handle('sessions:list', (e) => (fromUi(e) ? listSavedSessions() : []));
ipcMain.handle('sessions:save', (e, name) => (fromUi(e) ? saveOpenTabsAs(name) : { ok: false }));
ipcMain.handle('sessions:rename', (e, id, name) => (fromUi(e) ? renameSavedSession(id, name) : { ok: false }));
ipcMain.handle('sessions:delete', (e, id) => (fromUi(e) ? deleteSavedSession(id) : { ok: false }));
ipcMain.handle('sessions:open', (e, id) => (fromUi(e) ? openSavedSession(id) : { ok: false }));
ipcMain.on('sessions:home', (e) => fromUi(e) && showWelcome());
ipcMain.on('ui:overlay', (e, on) => {
  if (!fromUi(e)) return;
  setChromeOverlay(!!on);
});

ipcMain.on('find', (e, text, forward, findNext) => {
  if (!fromUi(e)) return;
  const wc = activeWebContents();
  if (!wc) return;
  if (!text) {
    wc.stopFindInPage('clearSelection');
    toUi('find-result', { active: 0, total: 0 });
  } else {
    wc.findInPage(String(text), { forward: !!forward, findNext: !!findNext });
  }
});
ipcMain.on('find:stop', (e) => fromUi(e) && activeWebContents()?.stopFindInPage('clearSelection'));

ipcMain.on('nav', (e, action, value) => {
  if (!fromUi(e)) return;
  const wc = activeWebContents();
  if (!wc) return;
  switch (action) {
    case 'go':
      wc.loadURL(toUrl(String(value))).catch(() => {});
      wc.focus();
      break;
    case 'back':
      wc.navigationHistory.goBack();
      break;
    case 'forward':
      wc.navigationHistory.goForward();
      break;
    case 'reload':
      wc.isLoading() ? wc.stop() : wc.reload();
      break;
  }
});

// ---------- app ----------

function buildMenu() {
  // Hidden items exist only to register extra keyboard shortcuts.
  const hidden = (accelerator, click) => ({ label: accelerator, accelerator, click, visible: false });
  const isMac = process.platform === 'darwin';

  // On Linux/Windows the menu bar is hidden; items still register accelerators.
  // On macOS keep a minimal app/edit menu for system conventions.
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'Tab',
      submenu: [
        { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: () => newTabOrFocus() },
        { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => activeId && closeTab(activeId) },
        { label: 'Rename Session', accelerator: 'F2', click: () => activeId && requestRename(activeId) },
        {
          label: 'Focus Address Bar',
          accelerator: 'CmdOrCtrl+L',
          click: () => {
            ui.webContents.focus();
            toUi('focus-address');
          },
        },
        { label: 'Find in Page', accelerator: 'CmdOrCtrl+F', click: () => openFind() },
        { type: 'separator' },
        {
          label: 'Save Open Tabs As…',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => promptSaveSession(),
        },
        { label: 'Saved Sessions', click: () => showWelcome() },
        { type: 'separator' },
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => activeWebContents()?.reload() },
        { label: 'Back', accelerator: 'Alt+Left', click: () => activeWebContents()?.navigationHistory.goBack() },
        { label: 'Forward', accelerator: 'Alt+Right', click: () => activeWebContents()?.navigationHistory.goForward() },
        { type: 'separator' },
        { label: 'Next Tab', accelerator: 'Ctrl+Tab', click: () => cycleTab(1) },
        { label: 'Previous Tab', accelerator: 'Ctrl+Shift+Tab', click: () => cycleTab(-1) },
        ...Array.from({ length: 9 }, (_, i) => hidden(`CmdOrCtrl+${i + 1}`, () => selectTab(i + 1))),
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', click: () => zoom(0.5) },
        hidden('CmdOrCtrl+=', () => zoom(0.5)),
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => zoom(-0.5) },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => zoom(0) },
      ],
    },
    ...(isMac ? [{ role: 'editMenu' }] : [{ role: 'editMenu', visible: false }]),
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  const prefs = loadPrefs();
  applyTheme(prefs.theme === 'light' ? 'light' : 'dark');

  const isMac = process.platform === 'darwin';
  const dark = nativeTheme.shouldUseDarkColors;
  win = new BaseWindow({
    width: 1280,
    height: 820,
    minWidth: 600,
    minHeight: 400,
    title: 'IncogBee',
    icon: ICON,
    autoHideMenuBar: !isMac,
    darkTheme: dark,
    backgroundColor: dark ? '#1a1e24' : '#f0f2f5',
  });
  if (isMac) app.dock?.setIcon(ICON);

  ui = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  win.contentView.addChildView(ui);
  ui.webContents.loadFile(path.join(__dirname, 'index.html'));
  ui.webContents.once('did-finish-load', () => {
    toUi('theme', nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
    createTab();
  });

  buildMenu();
  if (!isMac) win.setMenuBarVisibility(false);
  win.on('resize', layout);
  win.contentView.on('bounds-changed', layout);
  layout();
  win.on('closed', () => app.quit());
});

app.on('window-all-closed', () => app.quit());
