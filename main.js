const {
  app,
  BaseWindow,
  WebContentsView,
  ipcMain,
  Menu,
  clipboard,
  net,
  nativeTheme,
  shell,
  dialog,
  session,
} = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

app.setName('IncogBee');

const BASE_CHROME_HEIGHT = 68; // tab strip (32) + toolbar (36)
const PERM_BAR_HEIGHT = 36;
const ICON = path.join(__dirname, 'assets', 'icon.png');
const PREFS_PATH = () => path.join(app.getPath('userData'), 'prefs.json');
const SESSIONS_PATH = () => path.join(app.getPath('userData'), 'sessions.json');
const KEPT_PATH = () => path.join(app.getPath('userData'), 'kept-sessions.json');
const BOOKMARKS_PATH = () => path.join(app.getPath('userData'), 'bookmarks.json');
const HISTORY_PATH = () => path.join(app.getPath('userData'), 'url-history.json');

const COLORS = ['#3d7be8', '#ef6a55', '#e0a010', '#2fa66a', '#8b5cf6', '#e0569b', '#1aa7b8', '#6b7a8c'];
const CLOSED_STACK_MAX = 25;
const HISTORY_MAX = 80;
const PERMISSION_LABELS = {
  media: 'Camera & microphone',
  mediaKeySystem: 'Protected media',
  geolocation: 'Location',
  notifications: 'Notifications',
  midi: 'MIDI devices',
  midiSysex: 'MIDI System Exclusive',
  pointerLock: 'Pointer lock',
  fullscreen: 'Fullscreen',
  openExternal: 'Open external app',
  'clipboard-sanitized-write': 'Clipboard',
  'clipboard-read': 'Clipboard read',
  'display-capture': 'Screen sharing',
  'idle-detection': 'Idle detection',
  'speaker-selection': 'Speaker selection',
  'storage-access': 'Storage access',
  'top-level-storage-access': 'Storage access',
  'window-management': 'Window management',
};

function loadJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, data) {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data));
  } catch {
    /* best-effort */
  }
}

function loadPrefs() {
  return loadJson(PREFS_PATH(), {});
}

function savePrefs(patch) {
  const next = { ...loadPrefs(), ...patch };
  writeJson(PREFS_PATH(), next);
  return next;
}

function loadSessions() {
  const data = loadJson(SESSIONS_PATH(), { sessions: [] });
  return { sessions: Array.isArray(data.sessions) ? data.sessions : [] };
}

function writeSessions(data) {
  writeJson(SESSIONS_PATH(), { sessions: data.sessions || [] });
}

function loadKept() {
  const data = loadJson(KEPT_PATH(), { sessions: [] });
  return { sessions: Array.isArray(data.sessions) ? data.sessions : [] };
}

function writeKept(data) {
  writeJson(KEPT_PATH(), { sessions: data.sessions || [] });
}

function loadBookmarks() {
  const data = loadJson(BOOKMARKS_PATH(), { bookmarks: [] });
  return { bookmarks: Array.isArray(data.bookmarks) ? data.bookmarks : [] };
}

function loadHistory() {
  const data = loadJson(HISTORY_PATH(), { urls: [] });
  return Array.isArray(data.urls) ? data.urls.filter((e) => e && /^https?:/i.test(e.url)) : [];
}

function writeHistory(urls) {
  writeJson(HISTORY_PATH(), { urls: urls.slice(0, HISTORY_MAX) });
}

function listHistory() {
  return loadHistory();
}

function canonicalUrl(url) {
  try {
    return new URL(url).href;
  } catch {
    return String(url || '');
  }
}

function rememberUrl(raw, title = '') {
  const url = canonicalUrl(toUrl(String(raw || '')));
  if (!/^https?:/i.test(url)) return;
  const next = loadHistory().filter((e) => canonicalUrl(e.url) !== url);
  next.unshift({
    url,
    title: String(title || '').trim().slice(0, 120),
    at: Date.now(),
  });
  writeHistory(next);
  toUi('refresh-history');
}

function updateHistoryTitle(url, title) {
  const href = canonicalUrl(url);
  if (!/^https?:/i.test(href) || !title) return;
  const urls = loadHistory();
  const hit = urls.find((e) => canonicalUrl(e.url) === href);
  if (!hit || hit.title === title) return;
  hit.title = String(title).trim().slice(0, 120);
  writeHistory(urls);
  toUi('refresh-history');
}

function clearHistory() {
  writeHistory([]);
  toUi('refresh-history');
  toUi('toast', 'Remembered URLs cleared');
}

function writeBookmarks(data) {
  writeJson(BOOKMARKS_PATH(), { bookmarks: data.bookmarks || [] });
}

function isBlankUrl(url) {
  return !url || url === 'about:blank';
}

function activeIsBlank() {
  const wc = activeWebContents();
  if (!wc) return true;
  return isBlankUrl(wc.getURL());
}

function partitionName(sessionKey, kept) {
  return kept ? `persist:kept-${sessionKey}` : `mem-${sessionKey}`;
}

function getSessionMeta(sessionKey) {
  let meta = sessionMeta.get(sessionKey);
  if (!meta) {
    meta = { kept: false, proxy: null, permissions: new Map(), downloadHooked: false };
    sessionMeta.set(sessionKey, meta);
  }
  return meta;
}

function countTabsForSession(sessionKey) {
  let n = 0;
  for (const t of tabs.values()) if (t.sessionKey === sessionKey) n++;
  return n;
}

function orderedTabs() {
  return tabOrder.map((id) => tabs.get(id)).filter(Boolean);
}

function captureOpenTabs() {
  return orderedTabs()
    .map((t) => {
      const url = t.view.webContents.getURL();
      return { url, name: t.name || '', color: t.color };
    })
    .filter((t) => /^https?:/i.test(t.url));
}

function listSavedSessions() {
  return loadSessions().sessions;
}

function saveOpenTabsAs(name, color) {
  const tabList = captureOpenTabs();
  if (!tabList.length) return { ok: false, error: 'no-tabs' };
  const data = loadSessions();
  const session = {
    id: crypto.randomUUID(),
    name: String(name ?? '').trim().slice(0, 48) || 'Saved session',
    color: normalizeColor(color) || tabList[0]?.color || pickColor(),
    createdAt: Date.now(),
    tabs: tabList,
  };
  data.sessions.unshift(session);
  writeSessions(data);
  return { ok: true, session };
}

function saveCurrentTabAs(name, color) {
  const tab = tabs.get(activeId);
  if (!tab) return { ok: false, error: 'no-tabs' };
  const url = tab.view.webContents.getURL();
  if (!/^https?:/i.test(url)) return { ok: false, error: 'no-tabs' };
  const data = loadSessions();
  const hex = normalizeColor(color) || tab.color;
  const session = {
    id: crypto.randomUUID(),
    name: String(name ?? '').trim().slice(0, 48) || tab.name || 'Preset',
    color: hex,
    createdAt: Date.now(),
    tabs: [{ url, name: tab.name || '', color: hex }],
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

function sanitizePresetTabs(tabs) {
  return (Array.isArray(tabs) ? tabs : [])
    .map((t) => ({
      url: String(t?.url || ''),
      name: String(t?.name || '').trim().slice(0, 24),
      color: normalizeColor(t?.color) || '',
    }))
    .filter((t) => /^https?:/i.test(t.url));
}

function serializePresetsForExport(sessions) {
  return (Array.isArray(sessions) ? sessions : [])
    .map((s) => {
      const tabs = sanitizePresetTabs(s.tabs);
      if (!tabs.length) return null;
      return {
        name: String(s.name || '').trim().slice(0, 48) || 'Saved session',
        color: normalizeColor(s.color) || tabs[0].color || '',
        tabs,
      };
    })
    .filter(Boolean);
}

async function exportSessions() {
  const presets = serializePresetsForExport(loadSessions().sessions);
  if (!presets.length) return { ok: false, error: 'empty' };
  const result = await dialog.showSaveDialog(win, {
    title: 'Export sessions',
    defaultPath: 'incogbee-sessions.json',
    filters: [
      { name: 'IncogBee sessions', extensions: ['json'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (result.canceled || !result.filePath) return { ok: false, error: 'cancelled' };
  const payload = {
    format: 'incogbee-sessions',
    version: 1,
    exportedAt: Date.now(),
    sessions: presets,
  };
  try {
    fs.writeFileSync(result.filePath, JSON.stringify(payload, null, 2));
  } catch {
    return { ok: false, error: 'write' };
  }
  toUi('toast', `Exported ${presets.length} session${presets.length === 1 ? '' : 's'}`);
  return { ok: true, exported: presets.length };
}

async function importSessions() {
  const result = await dialog.showOpenDialog(win, {
    title: 'Import sessions',
    filters: [
      { name: 'IncogBee sessions', extensions: ['json'] },
      { name: 'All files', extensions: ['*'] },
    ],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths[0]) return { ok: false, error: 'cancelled' };
  let raw = '';
  try {
    raw = fs.readFileSync(result.filePaths[0], 'utf8');
  } catch {
    return { ok: false, error: 'read' };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'invalid' };
  }
  if (!parsed || parsed.format !== 'incogbee-sessions' || Number(parsed.version) !== 1) {
    return { ok: false, error: 'format' };
  }
  if (!Array.isArray(parsed.sessions)) return { ok: false, error: 'format' };

  const incoming = serializePresetsForExport(parsed.sessions);
  if (!incoming.length) return { ok: false, error: 'empty' };

  const data = loadSessions();
  let added = 0;
  for (const preset of incoming) {
    data.sessions.push({
      id: crypto.randomUUID(),
      name: preset.name,
      color: preset.color,
      createdAt: Date.now(),
      tabs: preset.tabs,
    });
    added++;
  }
  writeSessions(data);
  toUi('refresh-sessions');
  toUi('toast', `Imported ${added} session${added === 1 ? '' : 's'}`);
  return { ok: true, added };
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
    createTab(entry.url, {
      name: entry.name || '',
      color: entry.color || session.color,
    });
  }

  if (!hadRealTabs) {
    for (const blankId of blankIds) closeTab(blankId, { skipClosedStack: true });
  }

  return { ok: true };
}

function upsertKeptRecord(tab) {
  const meta = getSessionMeta(tab.sessionKey);
  if (!meta.kept) return;
  const url = tab.view.webContents.getURL();
  const data = loadKept();
  const existing = data.sessions.find((s) => s.sessionKey === tab.sessionKey);
  const record = {
    sessionKey: tab.sessionKey,
    name: tab.name || '',
    color: tab.color,
    lastUrl: /^https?:/i.test(url) ? url : existing?.lastUrl || '',
    proxy: meta.proxy || null,
    updatedAt: Date.now(),
  };
  if (existing) Object.assign(existing, record);
  else data.sessions.unshift(record);
  writeKept(data);
}

function removeKeptRecord(sessionKey) {
  const data = loadKept();
  data.sessions = data.sessions.filter((s) => s.sessionKey !== sessionKey);
  writeKept(data);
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
        toUi('refresh-bookmarks');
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
  if (chromeOverlay && suggestOpen) {
    suggestOpen = false;
    toUi('close-suggest');
  }
  layout();
}

function promptSaveSession(mode = 'all') {
  setChromeOverlay(true);
  ui.webContents.focus();
  toUi('prompt-save-session', { count: captureOpenTabs().length, mode });
}

function newTabOrFocus() {
  if (tabs.size === 1 && activeIsBlank()) {
    ui.webContents.focus();
    toUi('focus-address');
    return;
  }
  createTab();
}

function newSharedTab(fromId = activeId) {
  const tab = tabs.get(fromId);
  if (!tab) {
    createTab();
    return;
  }
  const url = tab.view.webContents.getURL();
  createTab(url && !isBlankUrl(url) ? url : 'about:blank', {
    name: tab.name,
    color: tab.color,
    sessionKey: tab.sessionKey,
    kept: getSessionMeta(tab.sessionKey).kept,
    afterId: tab.id,
  });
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

let win = null;
let ui = null;
const tabs = new Map(); // id -> tab
let tabOrder = [];
let activeId = null;
let nextId = 1;
let chromeOverlay = false;
let permBarVisible = false;
let downloadsPanelOpen = false;
let suggestOpen = false;
const closedStack = [];
const sessionMeta = new Map();
const downloads = new Map();
let nextDownloadId = 1;
const pendingPermission = new Map(); // tabId -> { permission, origin, callback }
let idleTimer = null;
let lastActivity = Date.now();
const hookedSessions = new WeakSet();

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

function chromeHeight() {
  return BASE_CHROME_HEIGHT + (permBarVisible ? PERM_BAR_HEIGHT : 0);
}

function setDownloadsPanelOpen(on) {
  downloadsPanelOpen = !!on;
  if (downloadsPanelOpen && suggestOpen) {
    suggestOpen = false;
    toUi('close-suggest');
  }
  layout();
}

function setSuggestOpen(on) {
  suggestOpen = !!on;
  if (suggestOpen && downloadsPanelOpen) {
    downloadsPanelOpen = false;
    toUi('downloads-close');
  }
  layout();
}

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

function permissionLabel(permission) {
  return PERMISSION_LABELS[permission] || permission || 'Permission';
}

function snapshot() {
  const sharedCounts = new Map();
  for (const t of tabs.values()) {
    sharedCounts.set(t.sessionKey, (sharedCounts.get(t.sessionKey) || 0) + 1);
  }
  return {
    activeId,
    tabs: orderedTabs().map((t) => {
      const wc = t.view.webContents;
      const meta = getSessionMeta(t.sessionKey);
      return {
        id: t.id,
        name: t.name,
        title: t.title,
        url: t.pendingUrl || wc.getURL(),
        loading: wc.isLoading() || !!t.pendingUrl,
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward(),
        color: t.color,
        kept: !!meta.kept,
        shared: (sharedCounts.get(t.sessionKey) || 0) > 1,
        hasProxy: !!meta.proxy,
        sessionKey: t.sessionKey,
      };
    }),
    downloads: serializeDownloads(),
    canReopen: closedStack.length > 0,
    savable: captureOpenTabs().length > 0,
    idleMinutes: Number(loadPrefs().idleMinutes) || 0,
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
  const { width, height } = win.contentView.getBounds();
  const ch = chromeHeight();
  const expand = chromeOverlay || activeIsBlank();
  const floatOverlay = (downloadsPanelOpen || suggestOpen) && !expand;

  if (expand) {
    ui.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#1a1e24' : '#f0f2f5');
    ui.setBounds({ x: 0, y: 0, width, height });
    for (const t of tabs.values()) {
      t.view.setVisible(false);
      t.view.setBounds({
        x: 0,
        y: ch,
        width,
        height: Math.max(0, height - ch),
      });
    }
    toUi('downloads-float', false);
  } else if (floatOverlay) {
    // Float chrome + overlay panel over the page (no empty chrome band).
    // Page stays put; a scrim in the UI captures clicks outside the panel.
    ui.setBackgroundColor('#00000000');
    ui.setBounds({ x: 0, y: 0, width, height });
    for (const t of tabs.values()) {
      t.view.setVisible(t.id === activeId);
      t.view.setBounds({
        x: 0,
        y: ch,
        width,
        height: Math.max(0, height - ch),
      });
    }
    win.contentView.addChildView(ui);
    toUi('downloads-float', true);
  } else {
    ui.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#1a1e24' : '#f0f2f5');
    ui.setBounds({ x: 0, y: 0, width, height: ch });
    for (const t of tabs.values()) {
      t.view.setVisible(t.id === activeId);
      t.view.setBounds({
        x: 0,
        y: ch,
        width,
        height: Math.max(0, height - ch),
      });
      if (t.id === activeId) win.contentView.addChildView(t.view);
    }
    toUi('downloads-float', false);
  }
}

function activeWebContents() {
  return tabs.get(activeId)?.view.webContents ?? null;
}

function noteActivity() {
  lastActivity = Date.now();
  scheduleIdleTimer();
}

function scheduleIdleTimer() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  const mins = Number(loadPrefs().idleMinutes) || 0;
  if (mins <= 0) return;
  idleTimer = setTimeout(() => {
    idleCloseEphemeral();
  }, mins * 60 * 1000);
}

function idleCloseEphemeral() {
  const toClose = orderedTabs().filter((t) => !getSessionMeta(t.sessionKey).kept);
  if (!toClose.length) {
    scheduleIdleTimer();
    return;
  }
  for (const t of toClose) closeTab(t.id);
  toUi('toast', `Closed ${toClose.length} idle session${toClose.length === 1 ? '' : 's'}`);
  scheduleIdleTimer();
}

// ---------- favicons ----------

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
    /* no favicon */
  }
  faviconCache.set(url, data);
  return data;
}

// ---------- downloads ----------
// Keep DownloadItem objects out of IPC payloads — cloning them freezes the chrome UI.

const downloadItems = new Map(); // id -> DownloadItem
let downloadPushTimer = null;

function uniqueSavePath(dir, filename) {
  const safe = String(filename || 'download').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
  let candidate = path.join(dir, safe);
  if (!fs.existsSync(candidate)) return { filename: safe, savePath: candidate };
  const ext = path.extname(safe);
  const base = path.basename(safe, ext);
  let i = 1;
  while (fs.existsSync(candidate)) {
    const name = `${base} (${i})${ext}`;
    candidate = path.join(dir, name);
    if (!fs.existsSync(candidate)) return { filename: name, savePath: candidate };
    i += 1;
  }
  return { filename: safe, savePath: candidate };
}

function serializeDownloads() {
  return [...downloads.values()].map((d) => ({
    id: d.id,
    filename: d.filename,
    url: d.url,
    path: d.path,
    received: d.received,
    total: d.total,
    state: d.state,
    speed: d.speed || 0,
  }));
}

function flushDownloads(openPanel = false) {
  downloadPushDirty = false;
  toUi('downloads', serializeDownloads());
  if (openPanel) toUi('downloads-open');
}

let downloadPushDirty = false;

function pushDownloads(opts = {}) {
  const { immediate = false, openPanel = false } = opts;
  if (openPanel || immediate) {
    if (downloadPushTimer) {
      clearTimeout(downloadPushTimer);
      downloadPushTimer = null;
    }
    flushDownloads(openPanel);
    return;
  }
  downloadPushDirty = true;
  if (downloadPushTimer) return;
  downloadPushTimer = setTimeout(() => {
    downloadPushTimer = null;
    if (downloadPushDirty) flushDownloads(false);
  }, 250);
}

function attachDownloadHandler(ses) {
  if (hookedSessions.has(ses)) return;
  hookedSessions.add(ses);
  ses.on('will-download', (_e, item) => {
    const id = nextDownloadId++;
    const dir = app.getPath('downloads');
    const { filename, savePath } = uniqueSavePath(dir, item.getFilename());
    try {
      item.setSavePath(savePath);
    } catch {
      /* path may still work via default */
    }

    const record = {
      id,
      filename,
      url: item.getURL(),
      path: savePath,
      received: 0,
      total: item.getTotalBytes() || 0,
      state: 'progressing',
      speed: 0,
      startedAt: Date.now(),
      lastBytes: 0,
      lastAt: Date.now(),
    };
    downloads.set(id, record);
    downloadItems.set(id, item);
    pushDownloads({ immediate: true, openPanel: true });

    item.on('updated', (_ev, state) => {
      const now = Date.now();
      const received = item.getReceivedBytes();
      const elapsed = Math.max(1, now - (record.lastAt || now));
      if (now - (record.lastAt || 0) >= 200) {
        record.speed = Math.max(0, ((received - (record.lastBytes || 0)) * 1000) / elapsed);
        record.lastBytes = received;
        record.lastAt = now;
      }
      record.received = received;
      record.total = item.getTotalBytes() || record.total || 0;
      record.state = state || 'progressing';
      pushDownloads();
    });

    item.once('done', (_ev, state) => {
      record.received = item.getReceivedBytes();
      record.total = item.getTotalBytes() || record.total || record.received;
      record.state = state || 'completed';
      record.speed = 0;
      downloadItems.delete(id);
      pushDownloads({ immediate: true });
    });
  });
}

function cancelDownload(id) {
  const item = downloadItems.get(id);
  if (!item) return;
  try {
    item.cancel();
  } catch {
    /* already done */
  }
}

function showDownload(id) {
  const d = downloads.get(id);
  if (!d?.path) return;
  shell.showItemInFolder(d.path);
}

function openDownload(id) {
  const d = downloads.get(id);
  if (!d?.path || d.state !== 'completed') return;
  shell.openPath(d.path);
}

function clearFinishedDownloads() {
  for (const [id, d] of downloads) {
    if (d.state === 'progressing' || d.state === 'interrupted') continue;
    downloads.delete(id);
    downloadItems.delete(id);
  }
  pushDownloads({ immediate: true });
}

// ---------- permissions ----------

function resolvePermission(tabId, allow) {
  const pending = pendingPermission.get(tabId);
  if (!pending) return;
  pendingPermission.delete(tabId);
  const tab = tabs.get(tabId);
  if (tab) {
    const meta = getSessionMeta(tab.sessionKey);
    let byOrigin = meta.permissions.get(pending.origin);
    if (!byOrigin) {
      byOrigin = new Map();
      meta.permissions.set(pending.origin, byOrigin);
    }
    byOrigin.set(pending.permission, !!allow);
  }
  try {
    pending.callback(!!allow);
  } catch {
    /* callback may be stale */
  }
  if (tabId === activeId) updatePermissionBar();
}

function updatePermissionBar() {
  const pending = pendingPermission.get(activeId);
  if (pending) {
    permBarVisible = true;
    toUi('permission', {
      tabId: activeId,
      permission: pending.permission,
      label: permissionLabel(pending.permission),
      origin: pending.origin,
    });
  } else {
    permBarVisible = false;
    toUi('permission', null);
  }
  layout();
}

const AUTO_ALLOW_PERMISSIONS = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write']);
const SENSITIVE_PERMISSIONS = new Set([
  'media',
  'mediaKeySystem',
  'geolocation',
  'notifications',
  'midi',
  'midiSysex',
  'openExternal',
  'clipboard-read',
  'display-capture',
  'idle-detection',
  'speaker-selection',
  'storage-access',
  'top-level-storage-access',
  'window-management',
]);

function setupPermissions(tab) {
  const wc = tab.view.webContents;
  const ses = wc.session;

  ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
    if (AUTO_ALLOW_PERMISSIONS.has(permission)) {
      callback(true);
      return;
    }

    const requestingUrl = details?.requestingUrl || wc.getURL();
    const origin = originOf(requestingUrl) || originOf(wc.getURL());
    const meta = getSessionMeta(tab.sessionKey);
    const prior = meta.permissions.get(origin)?.get(permission);
    if (prior === true) {
      callback(true);
      return;
    }
    if (prior === false) {
      callback(false);
      return;
    }

    // Unknown / non-sensitive: deny quietly. Sensitive: prompt once per origin.
    if (!SENSITIVE_PERMISSIONS.has(permission)) {
      callback(false);
      return;
    }

    // One pending prompt per tab; deny newer ones until answered.
    if (pendingPermission.has(tab.id)) {
      callback(false);
      return;
    }

    pendingPermission.set(tab.id, { permission, origin, callback });
    if (tab.id !== activeId) activate(tab.id);
    else updatePermissionBar();
    noteActivity();
  });

  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
    if (AUTO_ALLOW_PERMISSIONS.has(permission)) return true;
    const origin = requestingOrigin || originOf(wc.getURL());
    const meta = getSessionMeta(tab.sessionKey);
    return meta.permissions.get(origin)?.get(permission) === true;
  });
}

// ---------- proxy ----------

async function applyProxy(sessionKey, proxy) {
  const meta = getSessionMeta(sessionKey);
  meta.proxy = proxy || null;
  const partition = partitionName(sessionKey, meta.kept);
  const ses = session.fromPartition(partition);
  if (!proxy || proxy.mode === 'direct' || !proxy.host) {
    await ses.setProxy({ mode: 'direct' });
  } else {
    const scheme = proxy.mode === 'socks5' ? 'socks5' : 'http';
    const auth =
      proxy.username && proxy.password
        ? `${encodeURIComponent(proxy.username)}:${encodeURIComponent(proxy.password)}@`
        : '';
    const rules = `${scheme}://${auth}${proxy.host}:${proxy.port || (scheme === 'socks5' ? 1080 : 8080)}`;
    await ses.setProxy({ proxyRules: rules, proxyBypassRules: '<local>' });
  }
  try {
    ses.closeAllConnections();
  } catch {
    /* older electron */
  }
  for (const t of tabs.values()) {
    if (t.sessionKey === sessionKey) upsertKeptRecord(t);
  }
  push();
}

// ---------- keep session ----------

async function copyCookies(fromSes, toSes) {
  try {
    const cookies = await fromSes.cookies.get({});
    for (const c of cookies) {
      const url = `${c.secure ? 'https' : 'http'}://${c.domain?.replace(/^\./, '') || 'localhost'}${c.path || '/'}`;
      try {
        await toSes.cookies.set({
          url,
          name: c.name,
          value: c.value,
          domain: c.domain,
          path: c.path,
          secure: c.secure,
          httpOnly: c.httpOnly,
          expirationDate: c.expirationDate,
          sameSite: c.sameSite,
        });
      } catch {
        /* skip bad cookie */
      }
    }
  } catch {
    /* ignore */
  }
}

async function dumpPageStorage(wc) {
  if (!wc || wc.isDestroyed()) return null;
  try {
    return await wc.executeJavaScript(`(() => {
      try {
        if (!location.origin || location.origin === 'null') return null;
        return {
          origin: location.origin,
          localStorage: { ...localStorage },
          sessionStorage: { ...sessionStorage },
        };
      } catch {
        return null;
      }
    })()`);
  } catch {
    return null;
  }
}

function restorePageStorage(wc, dump) {
  if (!wc || wc.isDestroyed() || !dump?.origin) return;
  const apply = () => {
    if (wc.isDestroyed()) return;
    wc.executeJavaScript(
      `(() => {
        const data = ${JSON.stringify(dump)};
        try {
          if (location.origin !== data.origin) return false;
          for (const [k, v] of Object.entries(data.localStorage || {})) localStorage.setItem(k, String(v));
          for (const [k, v] of Object.entries(data.sessionStorage || {})) sessionStorage.setItem(k, String(v));
          return true;
        } catch {
          return false;
        }
      })()`
    ).catch(() => {});
  };
  if (!wc.isLoading() && /^https?:/i.test(wc.getURL())) apply();
  else wc.once('did-finish-load', apply);
}

async function setKept(id, kept) {
  const tab = tabs.get(id);
  if (!tab) return { ok: false };
  const sessionKey = tab.sessionKey;
  const meta = getSessionMeta(sessionKey);
  if (!!meta.kept === !!kept) return { ok: true };

  const wasKept = meta.kept;
  const oldSes = tab.view.webContents.session;
  const oldPartition = partitionName(sessionKey, wasKept);
  meta.kept = !!kept;
  const newPartition = partitionName(sessionKey, meta.kept);

  const siblings = orderedTabs().filter((t) => t.sessionKey === sessionKey);
  const snapshots = [];
  for (const t of siblings) {
    snapshots.push({
      id: t.id,
      url: t.view.webContents.getURL(),
      name: t.name,
      color: t.color,
      title: t.title,
      wasActive: t.id === activeId,
      storage: await dumpPageStorage(t.view.webContents),
    });
  }

  const newSes = session.fromPartition(newPartition);
  // Carry cookies across so login survives the mem <-> persist switch.
  await copyCookies(oldSes, newSes);
  if (meta.proxy) await applyProxy(sessionKey, meta.proxy);

  for (const snap of snapshots) {
    const old = tabs.get(snap.id);
    if (!old) continue;
    win.contentView.removeChildView(old.view);
    try {
      if (!old.view.webContents.isDestroyed()) old.view.webContents.close();
    } catch {
      /* ignore */
    }
    tabs.delete(snap.id);
  }

  // Only wipe the partition we left — never the one we just migrated into.
  try {
    const old = session.fromPartition(oldPartition);
    await old.clearStorageData();
    await old.clearCache();
  } catch {
    /* ignore */
  }

  let activateId = null;
  for (const snap of snapshots) {
    const newId = createTab(snap.url || 'about:blank', {
      name: snap.name,
      color: snap.color,
      sessionKey,
      kept: meta.kept,
      activate: false,
      replaceId: snap.id,
    });
    const created = tabs.get(newId);
    if (created) {
      created.title = snap.title || '';
      if (snap.storage) restorePageStorage(created.view.webContents, snap.storage);
    }
    if (snap.wasActive) activateId = newId;
  }

  if (activateId != null) activate(activateId);
  else push();

  if (meta.kept) {
    const live = tabs.get(activateId) || [...tabs.values()].find((t) => t.sessionKey === sessionKey);
    if (live) upsertKeptRecord(live);
  } else {
    removeKeptRecord(sessionKey);
  }

  return { ok: true };
}

async function forgetKept(sessionKey) {
  const meta = getSessionMeta(sessionKey);
  meta.kept = false;
  removeKeptRecord(sessionKey);
  for (const t of [...tabs.values()]) {
    if (t.sessionKey === sessionKey) await setKept(t.id, false);
  }
  try {
    const ses = session.fromPartition(`persist:kept-${sessionKey}`);
    await ses.clearStorageData();
    await ses.clearCache();
  } catch {
    /* ignore */
  }
  push();
  return { ok: true };
}

// ---------- bookmarks ----------

function listBookmarks() {
  return loadBookmarks().bookmarks;
}

function addBookmark(title, url) {
  if (!/^https?:/i.test(url)) return { ok: false, error: 'bad-url' };
  const data = loadBookmarks();
  if (data.bookmarks.some((b) => b.url === url)) {
    return { ok: true, bookmark: data.bookmarks.find((b) => b.url === url), existed: true };
  }
  const bookmark = {
    id: crypto.randomUUID(),
    title: String(title || url).trim().slice(0, 120) || url,
    url,
    createdAt: Date.now(),
  };
  data.bookmarks.unshift(bookmark);
  writeBookmarks(data);
  return { ok: true, bookmark };
}

function removeBookmark(idOrUrl) {
  const data = loadBookmarks();
  const next = data.bookmarks.filter((b) => b.id !== idOrUrl && b.url !== idOrUrl);
  writeBookmarks({ bookmarks: next });
  return { ok: true };
}

function toggleBookmark() {
  const wc = activeWebContents();
  if (!wc) return { ok: false };
  const url = wc.getURL();
  if (!/^https?:/i.test(url)) return { ok: false, error: 'bad-url' };
  const data = loadBookmarks();
  const existing = data.bookmarks.find((b) => b.url === url);
  if (existing) {
    removeBookmark(existing.id);
    toUi('refresh-bookmarks');
    toUi('toast', 'Bookmark removed');
    return { ok: true, bookmarked: false };
  }
  addBookmark(wc.getTitle() || url, url);
  toUi('refresh-bookmarks');
  toUi('toast', 'Bookmarked');
  return { ok: true, bookmarked: true };
}

function parseNetscapeBookmarks(html) {
  const out = [];
  const re = /<a\s+[^>]*href\s*=\s*"([^"]+)"[^>]*>([^<]*)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const url = m[1];
    const title = m[2].trim() || url;
    if (/^https?:/i.test(url)) out.push({ title, url });
  }
  return out;
}

async function importBookmarks() {
  const result = await dialog.showOpenDialog(win, {
    title: 'Import bookmarks',
    filters: [
      { name: 'Bookmark HTML', extensions: ['html', 'htm'] },
      { name: 'All files', extensions: ['*'] },
    ],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths[0]) return { ok: false, error: 'cancelled' };
  let html = '';
  try {
    html = fs.readFileSync(result.filePaths[0], 'utf8');
  } catch {
    return { ok: false, error: 'read' };
  }
  const parsed = parseNetscapeBookmarks(html);
  if (!parsed.length) return { ok: false, error: 'empty' };
  const data = loadBookmarks();
  const have = new Set(data.bookmarks.map((b) => b.url));
  let added = 0;
  for (const item of parsed) {
    if (have.has(item.url)) continue;
    data.bookmarks.push({
      id: crypto.randomUUID(),
      title: item.title.slice(0, 120),
      url: item.url,
      createdAt: Date.now(),
    });
    have.add(item.url);
    added++;
  }
  writeBookmarks(data);
  toUi('refresh-bookmarks');
  return { ok: true, added };
}

async function exportBookmarks() {
  const result = await dialog.showSaveDialog(win, {
    title: 'Export bookmarks',
    defaultPath: 'incogbee-bookmarks.html',
    filters: [{ name: 'Bookmark HTML', extensions: ['html'] }],
  });
  if (result.canceled || !result.filePath) return { ok: false, error: 'cancelled' };
  const bookmarks = loadBookmarks().bookmarks;
  const lines = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
    ...bookmarks.map(
      (b) =>
        `    <DT><A HREF="${b.url.replace(/"/g, '&quot;')}">${String(b.title)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')}</A>`
    ),
    '</DL><p>',
  ];
  try {
    fs.writeFileSync(result.filePath, lines.join('\n'));
  } catch {
    return { ok: false, error: 'write' };
  }
  return { ok: true };
}

function openBookmark(id) {
  const b = loadBookmarks().bookmarks.find((x) => x.id === id);
  if (!b) return { ok: false };
  createTab(b.url);
  return { ok: true };
}

// ---------- tabs ----------

function insertTabInOrder(id, afterId) {
  if (tabOrder.includes(id)) return;
  const at = afterId != null ? tabOrder.indexOf(afterId) : -1;
  if (at >= 0) tabOrder.splice(at + 1, 0, id);
  else tabOrder.push(id);
}

function createTab(
  url = 'about:blank',
  {
    name = '',
    color = '',
    sessionKey = '',
    kept = false,
    activate: shouldActivate = true,
    replaceId = null,
    afterId = null,
  } = {}
) {
  const id = replaceId != null ? replaceId : nextId++;
  if (replaceId != null) nextId = Math.max(nextId, replaceId + 1);

  const key = sessionKey || crypto.randomUUID();
  const meta = getSessionMeta(key);
  if (kept) meta.kept = true;
  const colorHex = normalizeColor(color) || (sessionKey ? [...tabs.values()].find((t) => t.sessionKey === key)?.color : null) || pickColor();
  const partition = partitionName(key, meta.kept);

  const view = new WebContentsView({
    webPreferences: {
      partition,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const wc = view.webContents;
  const tab = {
    id,
    view,
    title: '',
    name,
    color: colorHex,
    faviconUrl: '',
    sessionKey: key,
    pendingUrl: '',
  };
  tabs.set(id, tab);
  insertTabInOrder(id, afterId);

  attachDownloadHandler(wc.session);
  setupPermissions(tab);
  if (meta.proxy) {
    applyProxy(key, meta.proxy).catch(() => {});
  }

  wc.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/i.test(target)) {
      createTab(target, {
        sessionKey: key,
        name: tab.name,
        color: tab.color,
        kept: meta.kept,
        afterId: id,
      });
    }
    return { action: 'deny' };
  });

  const guard = (event, target) => {
    if (!/^https?:/i.test(target)) event.preventDefault();
  };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', guard);

  wc.on('page-title-updated', (_e, title) => {
    tab.title = title;
    updateHistoryTitle(wc.getURL(), title);
    push();
  });
  for (const evt of ['did-navigate', 'did-navigate-in-page', 'did-start-loading', 'did-stop-loading']) {
    wc.on(evt, () => {
      if (evt === 'did-navigate' || evt === 'did-stop-loading') tab.pendingUrl = '';
      noteActivity();
      if (meta.kept) upsertKeptRecord(tab);
      push();
    });
  }

  wc.on('before-input-event', () => noteActivity());

  wc.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      tab.faviconUrl = '';
      toUi('favicon', id, '');
    }
  });
  wc.on('page-favicon-updated', async (_e, favicons) => {
    const favUrl = favicons[0];
    if (!favUrl) return;
    tab.faviconUrl = favUrl;
    const data = await loadFavicon(favUrl);
    if (tabs.has(id) && tab.faviconUrl === favUrl) toUi('favicon', id, data);
  });

  wc.on('found-in-page', (_e, result) => {
    if (id === activeId) toUi('find-result', { active: result.activeMatchOrdinal, total: result.matches });
  });

  wc.on('context-menu', (_e, p) => {
    const items = [];
    if (/^https?:/i.test(p.linkURL)) {
      items.push(
        {
          label: 'Open in this session',
          click: () =>
            createTab(p.linkURL, {
              sessionKey: key,
              name: tab.name,
              color: tab.color,
              kept: meta.kept,
              afterId: id,
            }),
        },
        { label: 'Open in new session', click: () => createTab(p.linkURL, { afterId: id }) },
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
          label:
            'Search for “' +
            p.selectionText.trim().slice(0, 28) +
            (p.selectionText.trim().length > 28 ? '…' : '') +
            '”',
          click: () =>
            createTab('https://duckduckgo.com/?q=' + encodeURIComponent(p.selectionText.trim())),
        },
        { type: 'separator' }
      );
    }
    items.push(
      {
        label: 'Back',
        accelerator: 'Alt+Left',
        enabled: wc.navigationHistory.canGoBack(),
        click: () => wc.navigationHistory.goBack(),
      },
      {
        label: 'Forward',
        accelerator: 'Alt+Right',
        enabled: wc.navigationHistory.canGoForward(),
        click: () => wc.navigationHistory.goForward(),
      },
      { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => wc.reload() },
      { type: 'separator' },
      {
        label: loadBookmarks().bookmarks.some((b) => b.url === wc.getURL())
          ? 'Remove bookmark'
          : 'Bookmark this page',
        accelerator: 'CmdOrCtrl+D',
        enabled: /^https?:/i.test(wc.getURL()),
        click: () => {
          if (id !== activeId) activate(id);
          toggleBookmark();
        },
      },
      {
        label: 'Save this tab as…',
        enabled: /^https?:/i.test(wc.getURL()),
        click: () => {
          if (id !== activeId) activate(id);
          promptSaveSession('current');
        },
      },
      {
        label: 'Save open tabs as…',
        accelerator: 'CmdOrCtrl+Shift+S',
        enabled: captureOpenTabs().length > 0,
        click: () => promptSaveSession('all'),
      },
      { type: 'separator' },
      { label: 'Inspect element', click: () => wc.inspectElement(p.x, p.y) }
    );
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  win.contentView.addChildView(view);
  if (url !== 'about:blank') wc.loadURL(url).catch(() => {});
  if (shouldActivate) activate(id);
  else push();
  noteActivity();
  return id;
}

function activate(id) {
  if (!tabs.has(id)) return;
  if (id === activeId) {
    updatePermissionBar();
    return;
  }

  activeWebContents()?.stopFindInPage('clearSelection');
  toUi('close-find');
  if (suggestOpen) {
    suggestOpen = false;
    toUi('close-suggest');
  }

  activeId = id;
  layout();
  updatePermissionBar();
  toUi('state', snapshot());

  const wc = tabs.get(id).view.webContents;
  if (isBlankUrl(wc.getURL())) {
    ui.webContents.focus();
    toUi('focus-address');
  } else {
    wc.focus();
  }
  noteActivity();
}

function closeTab(id, { skipClosedStack = false } = {}) {
  const tab = tabs.get(id);
  if (!tab) return;

  if (pendingPermission.has(id)) {
    try {
      pendingPermission.get(id).callback(false);
    } catch {
      /* ignore */
    }
    pendingPermission.delete(id);
  }

  const url = tab.view.webContents.getURL();
  if (!skipClosedStack && !isBlankUrl(url) && /^https?:/i.test(url)) {
    closedStack.push({
      url,
      name: tab.name,
      color: tab.color,
      faviconUrl: tab.faviconUrl,
    });
    if (closedStack.length > CLOSED_STACK_MAX) closedStack.shift();
  }

  const idx = tabOrder.indexOf(id);
  tabOrder = tabOrder.filter((x) => x !== id);
  tabs.delete(id);
  win.contentView.removeChildView(tab.view);

  const sessionKey = tab.sessionKey;
  const meta = getSessionMeta(sessionKey);
  const remaining = countTabsForSession(sessionKey);
  const wc = tab.view.webContents;
  const ses = wc.session;

  if (meta.kept) {
    const sibling = [...tabs.values()].find((t) => t.sessionKey === sessionKey);
    if (sibling) {
      upsertKeptRecord(sibling);
    } else {
      const data = loadKept();
      const existing = data.sessions.find((s) => s.sessionKey === sessionKey);
      const record = {
        sessionKey,
        name: tab.name || '',
        color: tab.color,
        lastUrl: /^https?:/i.test(url) ? url : existing?.lastUrl || '',
        proxy: meta.proxy || null,
        updatedAt: Date.now(),
      };
      if (existing) Object.assign(existing, record);
      else data.sessions.unshift(record);
      writeKept(data);
    }
  }

  const finishDestroy = () => {
    if (!wc.isDestroyed()) wc.close();
  };

  if (remaining === 0 && !meta.kept) {
    ses
      .clearStorageData()
      .then(() => ses.clearCache())
      .catch(() => {})
      .finally(finishDestroy);
    sessionMeta.delete(sessionKey);
  } else {
    finishDestroy();
  }

  if (tabs.size === 0) {
    activeId = null;
    createTab();
  } else if (activeId === id) {
    activeId = null;
    const next = tabOrder[idx] ?? tabOrder[idx - 1] ?? tabOrder[0];
    activate(next);
  } else {
    push();
  }
  updatePermissionBar();
}

function reopenClosedTab() {
  const entry = closedStack.pop();
  if (!entry) return;
  createTab(entry.url, { name: entry.name || '', color: entry.color || '' });
}

function reorderTab(fromId, toId) {
  const fromKey = Number(fromId);
  const toKey = Number(toId);
  const from = tabOrder.indexOf(fromKey);
  const to = tabOrder.indexOf(toKey);
  if (from < 0 || to < 0 || from === to) return;
  tabOrder.splice(from, 1);
  tabOrder.splice(to, 0, fromKey);
  push();
}

function reorderTabTo(fromId, toIndex) {
  const fromKey = Number(fromId);
  const from = tabOrder.indexOf(fromKey);
  if (from < 0) return;
  // toIndex = "before this index" in the current full list.
  let to = Math.max(0, Math.min(Number(toIndex) || 0, tabOrder.length));
  if (to === from || to === from + 1) return; // no movement
  tabOrder.splice(from, 1);
  if (from < to) to -= 1;
  tabOrder.splice(to, 0, fromKey);
  push();
}

function cycleTab(step) {
  const ids = tabOrder.filter((id) => tabs.has(id));
  const i = ids.indexOf(activeId);
  activate(ids[(i + step + ids.length) % ids.length]);
}

function selectTab(n) {
  const ids = tabOrder.filter((id) => tabs.has(id));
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
  if (getSessionMeta(tab.sessionKey).kept) upsertKeptRecord(tab);
  push();
}

function promptProxy(id) {
  const tab = tabs.get(id);
  if (!tab) return;
  const meta = getSessionMeta(tab.sessionKey);
  setChromeOverlay(true);
  ui.webContents.focus();
  toUi('prompt-proxy', {
    tabId: id,
    proxy: meta.proxy || { mode: 'direct', host: '', port: '', username: '', password: '' },
  });
}

function showTabMenu(id) {
  const tab = tabs.get(id);
  if (!tab) return;
  const meta = getSessionMeta(tab.sessionKey);
  Menu.buildFromTemplate([
    { label: 'Rename session', accelerator: 'F2', click: () => requestRename(id) },
    { label: 'Change colour…', click: () => requestColorPick(id) },
    { type: 'separator' },
    {
      label: 'New tab in this session',
      accelerator: 'CmdOrCtrl+Alt+T',
      click: () => newSharedTab(id),
    },
    {
      label: 'Duplicate in new session',
      click: () => {
        const url = tab.view.webContents.getURL();
        createTab(url || 'about:blank');
      },
    },
    { type: 'separator' },
    {
      label: meta.kept ? 'Stop keeping this session' : 'Keep this session',
      type: 'checkbox',
      checked: !!meta.kept,
      click: () => setKept(id, !meta.kept),
    },
    ...(meta.kept
      ? [
          {
            label: 'Forget kept data…',
            click: () => forgetKept(tab.sessionKey),
          },
        ]
      : []),
    {
      label: 'Proxy…',
      click: () => promptProxy(id),
    },
    {
      label: loadBookmarks().bookmarks.some((b) => b.url === tab.view.webContents.getURL())
        ? 'Remove bookmark'
        : 'Bookmark this page',
      accelerator: 'CmdOrCtrl+D',
      enabled: /^https?:/i.test(tab.view.webContents.getURL()),
      click: () => {
        if (id !== activeId) activate(id);
        toggleBookmark();
      },
    },
    {
      label: 'Save this tab as…',
      click: () => promptSaveSession('current'),
    },
    {
      label: 'Save open tabs as…',
      accelerator: 'CmdOrCtrl+Shift+S',
      enabled: captureOpenTabs().length > 0,
      click: () => promptSaveSession('all'),
    },
    { type: 'separator' },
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

async function panicClose({ eraseKept = true } = {}) {
  closedStack.length = 0;
  for (const [, pending] of pendingPermission) {
    try {
      pending.callback(false);
    } catch {
      /* ignore */
    }
  }
  pendingPermission.clear();
  for (const item of downloadItems.values()) {
    try {
      item.cancel();
    } catch {
      /* ignore */
    }
  }
  downloadItems.clear();
  downloads.clear();

  const keys = new Set([...tabs.values()].map((t) => t.sessionKey));
  for (const id of [...tabs.keys()]) {
    const tab = tabs.get(id);
    if (!tab) continue;
    win.contentView.removeChildView(tab.view);
    try {
      if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    } catch {
      /* ignore */
    }
    tabs.delete(id);
  }
  tabOrder = [];
  activeId = null;

  for (const key of keys) {
    const meta = getSessionMeta(key);
    try {
      const ses = session.fromPartition(partitionName(key, meta.kept));
      await ses.clearStorageData();
      await ses.clearCache();
    } catch {
      /* ignore */
    }
    if (eraseKept && meta.kept) {
      try {
        const ses = session.fromPartition(`persist:kept-${key}`);
        await ses.clearStorageData();
        await ses.clearCache();
      } catch {
        /* ignore */
      }
      removeKeptRecord(key);
    }
    sessionMeta.delete(key);
  }

  if (eraseKept) {
    writeKept({ sessions: [] });
    writeHistory([]);
    toUi('refresh-history');
  }

  createTab();
  toUi('toast', eraseKept ? 'Everything wiped' : 'Open sessions wiped');
}

function promptPanic() {
  setChromeOverlay(true);
  ui.webContents.focus();
  toUi('prompt-panic');
}

function showChromeMenu() {
  const dark = nativeTheme.shouldUseDarkColors;
  const savable = captureOpenTabs().length > 0;
  const idleMinutes = Number(loadPrefs().idleMinutes) || 0;
  Menu.buildFromTemplate([
    { label: 'New tab', accelerator: 'CmdOrCtrl+T', click: () => newTabOrFocus() },
    {
      label: 'New tab in this session',
      accelerator: 'CmdOrCtrl+Alt+T',
      click: () => newSharedTab(),
    },
    {
      label: 'Reopen closed tab',
      accelerator: 'CmdOrCtrl+Shift+T',
      enabled: closedStack.length > 0,
      click: () => reopenClosedTab(),
    },
    { label: 'Rename session', accelerator: 'F2', click: () => activeId && requestRename(activeId) },
    { type: 'separator' },
    {
      label: 'Save open tabs as…',
      accelerator: 'CmdOrCtrl+Shift+S',
      enabled: savable,
      click: () => promptSaveSession('all'),
    },
    {
      label: 'Save this tab as…',
      enabled: !!tabs.get(activeId) && /^https?:/i.test(tabs.get(activeId).view.webContents.getURL()),
      click: () => promptSaveSession('current'),
    },
    { label: 'Saved sessions', click: () => showWelcome() },
    {
      label: 'Import sessions…',
      click: () => importSessions(),
    },
    {
      label: 'Export sessions…',
      click: () => exportSessions(),
    },
    { type: 'separator' },
    {
      label: loadBookmarks().bookmarks.some((b) => b.url === (activeWebContents()?.getURL() || ''))
        ? 'Remove bookmark'
        : 'Bookmark this page',
      accelerator: 'CmdOrCtrl+D',
      enabled: /^https?:/i.test(activeWebContents()?.getURL() || ''),
      click: () => toggleBookmark(),
    },
    { label: 'Bookmarks', click: () => showWelcome() },
    {
      label: 'Import bookmarks…',
      click: () => importBookmarks(),
    },
    {
      label: 'Export bookmarks…',
      click: () => exportBookmarks(),
    },
    {
      label: 'Clear remembered URLs',
      enabled: loadHistory().length > 0,
      click: () => clearHistory(),
    },
    { type: 'separator' },
    { label: 'Find in page', accelerator: 'CmdOrCtrl+F', click: () => openFind() },
    { type: 'separator' },
    { label: 'Zoom in', accelerator: 'CmdOrCtrl+Plus', click: () => zoom(0.5) },
    { label: 'Zoom out', accelerator: 'CmdOrCtrl+-', click: () => zoom(-0.5) },
    { label: 'Actual size', accelerator: 'CmdOrCtrl+0', click: () => zoom(0) },
    { type: 'separator' },
    {
      label: 'Idle auto-close',
      submenu: [0, 5, 15, 30, 60].map((m) => ({
        label: m === 0 ? 'Off' : `${m} minutes`,
        type: 'radio',
        checked: idleMinutes === m,
        click: () => {
          savePrefs({ idleMinutes: m });
          scheduleIdleTimer();
          push();
        },
      })),
    },
    {
      label: 'Close everything now…',
      accelerator: 'CmdOrCtrl+Shift+Escape',
      click: () => promptPanic(),
    },
    { type: 'separator' },
    { label: dark ? 'Light theme' : 'Dark theme', click: () => toggleTheme() },
  ]).popup({ window: win });
}

// ---------- IPC ----------

const fromUi = (e) => ui && e.sender === ui.webContents;

ipcMain.on('tab:new', (e) => fromUi(e) && newTabOrFocus());
ipcMain.on('tab:new-shared', (e) => fromUi(e) && newSharedTab());
ipcMain.on('tab:close', (e, id) => fromUi(e) && closeTab(id));
ipcMain.on('tab:activate', (e, id) => fromUi(e) && activate(id));
ipcMain.on('tab:menu', (e, id) => fromUi(e) && showTabMenu(id));
ipcMain.on('tab:reorder', (e, fromId, toId) => fromUi(e) && reorderTab(fromId, toId));
ipcMain.on('tab:reorder-to', (e, fromId, toIndex) => fromUi(e) && reorderTabTo(fromId, toIndex));
ipcMain.on('tab:reopen', (e) => fromUi(e) && reopenClosedTab());
ipcMain.on('tab:rename', (e, id, name) => {
  if (!fromUi(e)) return;
  const tab = tabs.get(id);
  if (!tab) return;
  tab.name = String(name ?? '').trim().slice(0, 24);
  if (getSessionMeta(tab.sessionKey).kept) upsertKeptRecord(tab);
  push();
});
ipcMain.on('tab:color', (e, id, color) => fromUi(e) && setTabColor(id, color));
ipcMain.on('tab:keep', (e, id, kept) => fromUi(e) && setKept(id, !!kept));
ipcMain.on('ui:focus', (e) => fromUi(e) && ui.webContents.focus());
ipcMain.on('ui:activity', (e) => fromUi(e) && noteActivity());
ipcMain.on('menu:chrome', (e) => fromUi(e) && showChromeMenu());
ipcMain.handle('theme:get', () => (nativeTheme.shouldUseDarkColors ? 'dark' : 'light'));
ipcMain.handle('theme:toggle', (e) =>
  fromUi(e) ? toggleTheme() : nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
);

ipcMain.handle('sessions:list', (e) => (fromUi(e) ? listSavedSessions() : []));
ipcMain.handle('sessions:save', (e, name, color) => (fromUi(e) ? saveOpenTabsAs(name, color) : { ok: false }));
ipcMain.handle('sessions:save-current', (e, name, color) =>
  fromUi(e) ? saveCurrentTabAs(name, color) : { ok: false }
);
ipcMain.handle('sessions:rename', (e, id, name) => (fromUi(e) ? renameSavedSession(id, name) : { ok: false }));
ipcMain.handle('sessions:delete', (e, id) => (fromUi(e) ? deleteSavedSession(id) : { ok: false }));
ipcMain.handle('sessions:open', (e, id) => (fromUi(e) ? openSavedSession(id) : { ok: false }));
ipcMain.handle('sessions:import', (e) => (fromUi(e) ? importSessions() : { ok: false }));
ipcMain.handle('sessions:export', (e) => (fromUi(e) ? exportSessions() : { ok: false }));
ipcMain.on('sessions:prompt', (e, mode) => fromUi(e) && promptSaveSession(mode === 'current' ? 'current' : 'all'));
ipcMain.on('sessions:home', (e) => fromUi(e) && showWelcome());
ipcMain.handle('history:list', (e) => (fromUi(e) ? listHistory() : []));
ipcMain.on('history:clear', (e) => fromUi(e) && clearHistory());
ipcMain.on('ui:overlay', (e, on) => {
  if (!fromUi(e)) return;
  setChromeOverlay(!!on);
});
ipcMain.on('ui:downloads-panel', (e, on) => {
  if (!fromUi(e)) return;
  setDownloadsPanelOpen(!!on);
});
ipcMain.on('ui:suggest', (e, on) => {
  if (!fromUi(e)) return;
  setSuggestOpen(!!on);
});

ipcMain.on('permission:respond', (e, tabId, allow) => {
  if (!fromUi(e)) return;
  resolvePermission(tabId, allow);
});

ipcMain.on('download:cancel', (e, id) => fromUi(e) && cancelDownload(id));
ipcMain.on('download:show', (e, id) => fromUi(e) && showDownload(id));
ipcMain.on('download:open', (e, id) => fromUi(e) && openDownload(id));
ipcMain.on('download:clear', (e) => fromUi(e) && clearFinishedDownloads());

ipcMain.handle('proxy:set', async (e, tabId, proxy) => {
  if (!fromUi(e)) return { ok: false };
  const tab = tabs.get(tabId);
  if (!tab) return { ok: false };
  const cleaned =
    !proxy || proxy.mode === 'direct' || !proxy.host
      ? null
      : {
          mode: proxy.mode === 'socks5' ? 'socks5' : 'http',
          host: String(proxy.host).trim(),
          port: String(proxy.port || '').trim(),
          username: String(proxy.username || '').trim(),
          password: String(proxy.password || ''),
        };
  await applyProxy(tab.sessionKey, cleaned);
  return { ok: true };
});

ipcMain.handle('panic:confirm', async (e, eraseKept) => {
  if (!fromUi(e)) return { ok: false };
  setChromeOverlay(false);
  await panicClose({ eraseKept: eraseKept !== false });
  return { ok: true };
});

ipcMain.handle('bookmarks:list', (e) => (fromUi(e) ? listBookmarks() : []));
ipcMain.handle('bookmarks:toggle', (e) => (fromUi(e) ? toggleBookmark() : { ok: false }));
ipcMain.handle('bookmarks:remove', (e, id) => (fromUi(e) ? removeBookmark(id) : { ok: false }));
ipcMain.handle('bookmarks:open', (e, id) => (fromUi(e) ? openBookmark(id) : { ok: false }));
ipcMain.handle('bookmarks:import', (e) => (fromUi(e) ? importBookmarks() : { ok: false }));
ipcMain.handle('bookmarks:export', (e) => (fromUi(e) ? exportBookmarks() : { ok: false }));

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
  noteActivity();
  const wc = activeWebContents();
  if (!wc) return;
  switch (action) {
    case 'go': {
      const tab = tabs.get(activeId);
      const target = toUrl(String(value));
      if (tab && target !== 'about:blank') {
        tab.pendingUrl = target;
        rememberUrl(target);
        push();
      }
      wc.loadURL(target)
        .catch(() => {
          if (tab) tab.pendingUrl = '';
          push();
        })
        .then(() => {
          if (tab) tab.pendingUrl = '';
        });
      wc.focus();
      break;
    }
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
  const hidden = (accelerator, click) => ({ label: accelerator, accelerator, click, visible: false });
  const isMac = process.platform === 'darwin';

  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'Tab',
      submenu: [
        { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: () => newTabOrFocus() },
        { label: 'New Tab in Session', accelerator: 'CmdOrCtrl+Alt+T', click: () => newSharedTab() },
        hidden('CmdOrCtrl+Shift+N', () => newSharedTab()),
        { label: 'Reopen Closed Tab', accelerator: 'CmdOrCtrl+Shift+T', click: () => reopenClosedTab() },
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
        { label: 'Bookmark This Page', accelerator: 'CmdOrCtrl+D', click: () => toggleBookmark() },
        { type: 'separator' },
        {
          label: 'Save Open Tabs As…',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => promptSaveSession('all'),
        },
        {
          label: 'Save This Tab As…',
          click: () => promptSaveSession('current'),
        },
        { label: 'Saved Sessions', click: () => showWelcome() },
        { type: 'separator' },
        {
          label: 'Close Everything Now…',
          accelerator: 'CmdOrCtrl+Shift+Escape',
          click: () => promptPanic(),
        },
        { type: 'separator' },
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => activeWebContents()?.reload() },
        { label: 'Back', accelerator: 'Alt+Left', click: () => activeWebContents()?.navigationHistory.goBack() },
        {
          label: 'Forward',
          accelerator: 'Alt+Right',
          click: () => activeWebContents()?.navigationHistory.goForward(),
        },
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

function restoreKeptSessions() {
  const kept = loadKept().sessions.filter((s) => s.sessionKey && /^https?:/i.test(s.lastUrl || ''));
  if (!kept.length) {
    createTab();
    return;
  }
  for (const s of kept) {
    const meta = getSessionMeta(s.sessionKey);
    meta.kept = true;
    if (s.proxy) meta.proxy = s.proxy;
    createTab(s.lastUrl, {
      name: s.name || '',
      color: s.color || '',
      sessionKey: s.sessionKey,
      kept: true,
      activate: false,
    });
  }
  if (tabOrder.length) activate(tabOrder[0]);
  else createTab();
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
    restoreKeptSessions();
    scheduleIdleTimer();
  });

  buildMenu();
  if (!isMac) win.setMenuBarVisibility(false);
  win.on('resize', layout);
  win.contentView.on('bounds-changed', layout);
  layout();
  win.on('closed', () => app.quit());
});

app.on('window-all-closed', () => app.quit());
