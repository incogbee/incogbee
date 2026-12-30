const $ = (id) => document.getElementById(id);
const tabsEl = $('tabs');
const address = $('address');
const backBtn = $('back');
const forwardBtn = $('forward');
const reloadBtn = $('reload');
const sec = $('sec');
const addressField = $('addressField');
const addressWrap = document.querySelector('.address-wrap');
const findField = $('findField');
const findInput = $('findInput');
const findCount = $('findCount');
const welcomeEl = $('welcome');
const sessionListEl = $('sessionList');
const sessionEmptyEl = $('sessionEmpty');
const bookmarkListEl = $('bookmarkList');
const bookmarkEmptyEl = $('bookmarkEmpty');
const historyListEl = $('historyList');
const historyEmptyEl = $('historyEmpty');
const suggestPanel = $('suggestPanel');
const saveSessionBtn = $('saveSessionBtn');
const modalEl = $('modal');
const modalTitle = $('modalTitle');
const modalCopy = $('modalCopy');
const modalFields = $('modalFields');
const modalInput = $('modalInput');
const modalError = $('modalError');
const modalCancel = $('modalCancel');
const modalConfirm = $('modalConfirm');
const permBar = $('permBar');
const permLabel = $('permLabel');
const permOrigin = $('permOrigin');
const downloadsPanel = $('downloadsPanel');
const downloadsBtn = $('downloadsBtn');
const dlList = $('dlList');
const dlEmpty = $('dlEmpty');
const bookmarkBtn = $('bookmarkBtn');
const toastEl = $('toast');

let state = { tabs: [], activeId: null, downloads: [], canReopen: false };
let renaming = null;
let findOpen = false;
let savedSessions = [];
let bookmarks = [];
let urlHistory = [];
let welcomeVisible = false;
let suggestOpen = false;
let suggestIndex = -1;
let suggestItems = [];
let modalMode = null;
let modalTargetId = null;
let modalProxyTabId = null;
let pendingPerm = null;
let downloadsOpen = false;
let toastTimer = null;
// Pointer-based tab reorder (HTML5 DnD is flaky inside Electron chrome views).
let tabDrag = null; // { id, startX, started, insertIndex, pointerId }
const tabInsert = document.createElement('div');
tabInsert.id = 'tabInsert';
tabInsert.hidden = true;

const parts = new Map();
const icons = new Map();

const PIN_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v8M5.5 6.5L8 9l2.5-2.5M4 13.5h8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const LINK_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 9.5l3-3M5 8H4a2.5 2.5 0 1 1 0-5h3a2.5 2.5 0 0 1 1.8.7M11 8h1a2.5 2.5 0 1 0 0-5H9a2.5 2.5 0 0 0-1.8.7" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
const PROXY_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="4" cy="8" r="1.5" fill="currentColor"/><circle cx="12" cy="8" r="1.5" fill="currentColor"/><path d="M5.5 8h5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';

function highlightSessionPeers(sessionKey, on) {
  for (const t of state.tabs) {
    const p = parts.get(t.id);
    if (!p) continue;
    p.el.classList.toggle('peer-hover', !!(on && t.sessionKey === sessionKey && t.shared));
  }
}

function insertIndexAt(clientX) {
  // Final index in the full tab list after the dragged tab is moved.
  const tabs = state.tabs;
  if (!tabs.length) return 0;
  for (let i = 0; i < tabs.length; i++) {
    if (tabs[i].id === tabDrag?.id) continue;
    const el = parts.get(tabs[i].id)?.el;
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    if (clientX < rect.left + rect.width / 2) return i;
  }
  return tabs.length;
}

function placeInsertMarker(index) {
  tabInsert.hidden = false;
  const tabs = state.tabs;
  // Insert marker before the tab currently at `index`, skipping the dragged tab's own node.
  for (let i = index; i < tabs.length; i++) {
    if (tabs[i].id === tabDrag?.id) continue;
    const el = parts.get(tabs[i].id)?.el;
    if (el) {
      tabsEl.insertBefore(tabInsert, el);
      return;
    }
  }
  const last = [...tabs].reverse().find((t) => t.id !== tabDrag?.id);
  const lastEl = last ? parts.get(last.id)?.el : null;
  if (lastEl) lastEl.after(tabInsert);
  else tabsEl.append(tabInsert);
}

function showInsertAt(clientX) {
  if (!tabDrag) return;
  tabDrag.insertIndex = insertIndexAt(clientX);
  placeInsertMarker(tabDrag.insertIndex);
}

function endTabDrag(commit) {
  if (!tabDrag) return;
  const { id, started, insertIndex, pointerId } = tabDrag;
  const el = parts.get(id)?.el;
  if (el) {
    el.classList.remove('dragging');
    try {
      el.releasePointerCapture(pointerId);
    } catch {
      /* already released */
    }
  }
  tabInsert.hidden = true;
  tabInsert.remove();
  const from = state.tabs.findIndex((t) => t.id === id);
  tabDrag = null;
  document.body.style.cursor = '';
  if (started && commit && insertIndex != null && insertIndex !== from) {
    window.browser.reorderTabTo(id, insertIndex);
  } else if (!started && commit) {
    window.browser.activate(id);
  }
}

function makeTab(id) {
  const el = document.createElement('div');
  el.className = 'tab';
  el.setAttribute('role', 'tab');

  const dot = document.createElement('button');
  dot.type = 'button';
  dot.className = 'dot';
  dot.title = 'Change colour';
  dot.setAttribute('aria-label', 'Change session colour');
  dot.addEventListener('pointerdown', (e) => e.stopPropagation());
  dot.addEventListener('click', (e) => {
    e.stopPropagation();
    openColorPicker(id);
  });

  const fav = document.createElement('img');
  fav.className = 'fav';
  fav.alt = '';
  fav.hidden = true;
  fav.draggable = false;

  const markers = document.createElement('span');
  markers.className = 'markers';

  const label = document.createElement('span');
  label.className = 'label';
  const name = document.createElement('span');
  name.className = 'name';
  const title = document.createElement('span');
  title.className = 'title';
  label.append(name, title);

  const close = document.createElement('button');
  close.className = 'close';
  close.setAttribute('aria-label', 'Close tab');
  close.addEventListener('pointerdown', (e) => e.stopPropagation());
  close.innerHTML =
    '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  close.addEventListener('click', (e) => {
    e.stopPropagation();
    window.browser.closeTab(id);
  });

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button') || renaming !== null) return;
    tabDrag = { id, startX: e.clientX, started: false, insertIndex: null, pointerId: e.pointerId };
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!tabDrag || tabDrag.id !== id || e.pointerId !== tabDrag.pointerId) return;
    if (!tabDrag.started) {
      if (Math.abs(e.clientX - tabDrag.startX) < 6) return;
      tabDrag.started = true;
      el.classList.add('dragging');
      document.body.style.cursor = 'grabbing';
      if (state.activeId !== id) window.browser.activate(id);
    }
    showInsertAt(e.clientX);
  });
  el.addEventListener('pointerup', (e) => {
    if (!tabDrag || tabDrag.id !== id || e.pointerId !== tabDrag.pointerId) return;
    endTabDrag(true);
  });
  el.addEventListener('pointercancel', (e) => {
    if (!tabDrag || tabDrag.id !== id || e.pointerId !== tabDrag.pointerId) return;
    endTabDrag(false);
  });

  el.addEventListener('dblclick', (e) => {
    if (e.target.closest('button')) return;
    startRename(id);
  });
  el.addEventListener('auxclick', (e) => {
    if (e.button === 1) window.browser.closeTab(id);
  });
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    window.browser.tabMenu(id);
  });
  el.addEventListener('mouseenter', () => {
    if (tabDrag?.started) return;
    const t = state.tabs.find((x) => x.id === id);
    if (t?.shared) highlightSessionPeers(t.sessionKey, true);
  });
  el.addEventListener('mouseleave', () => {
    if (!tabDrag?.started) highlightSessionPeers(null, false);
  });

  el.append(dot, fav, markers, label, close);
  const p = { el, dot, fav, markers, label, name, title };
  parts.set(id, p);
  return p;
}

const colorPicker = document.createElement('input');
colorPicker.id = 'colorPicker';
colorPicker.type = 'color';
colorPicker.setAttribute('aria-hidden', 'true');
document.body.append(colorPicker);

let colorPickId = null;

function openColorPicker(id, current) {
  const t = state.tabs.find((x) => x.id === id);
  if (!t && !current) return;
  colorPickId = id;
  colorPicker.value = normalizePickerColor(current || t.color);
  requestAnimationFrame(() => colorPicker.click());
}

function normalizePickerColor(color) {
  const raw = String(color || '#3d7be8').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`.toLowerCase();
  }
  return '#3d7be8';
}

colorPicker.addEventListener('input', () => {
  if (colorPickId != null) window.browser.setColor(colorPickId, colorPicker.value);
});
colorPicker.addEventListener('change', () => {
  if (colorPickId != null) window.browser.setColor(colorPickId, colorPicker.value);
  colorPickId = null;
});

function applyIcon(id) {
  const p = parts.get(id);
  if (!p) return;
  const src = icons.get(id);
  if (src) {
    p.fav.src = src;
    p.fav.hidden = false;
  } else {
    p.fav.removeAttribute('src');
    p.fav.hidden = true;
  }
}

function sessionGroupCount(sessionKey) {
  return state.tabs.filter((t) => t.sessionKey === sessionKey).length;
}

function sessionGroupIndex(sessionKey, tabId) {
  let n = 0;
  for (const t of state.tabs) {
    if (t.sessionKey !== sessionKey) continue;
    n += 1;
    if (t.id === tabId) return n;
  }
  return n;
}

function renderMarkers(p, t) {
  p.markers.replaceChildren();
  if (t.shared) {
    const count = sessionGroupCount(t.sessionKey);
    const index = sessionGroupIndex(t.sessionKey, t.id);
    const badge = document.createElement('span');
    badge.className = 'session-badge';
    badge.title = `Shared session · tab ${index} of ${count} (same cookies & login)`;
    badge.innerHTML = `${LINK_SVG}<span>${index}</span>`;
    p.markers.append(badge);
  }
  if (t.kept) {
    const m = document.createElement('span');
    m.className = 'marker-kept';
    m.title = 'Kept on disk';
    m.innerHTML = PIN_SVG;
    p.markers.append(m);
  }
  if (t.hasProxy) {
    const m = document.createElement('span');
    m.className = 'marker-proxy';
    m.title = 'Proxy enabled';
    m.innerHTML = PROXY_SVG;
    p.markers.append(m);
  }
  p.markers.hidden = p.markers.childElementCount === 0;
}

function sharedEdgeClass(tabs, index) {
  const t = tabs[index];
  if (!t?.shared) return '';
  const prev = tabs[index - 1];
  const next = tabs[index + 1];
  const withPrev = prev && prev.sessionKey === t.sessionKey;
  const withNext = next && next.sessionKey === t.sessionKey;
  if (withPrev && withNext) return 'shared-mid';
  if (!withPrev && withNext) return 'shared-first';
  if (withPrev && !withNext) return 'shared-last';
  return 'shared-alone';
}

function renderTabs() {
  const live = new Set(state.tabs.map((t) => t.id));
  for (const [id, p] of parts) {
    if (!live.has(id)) {
      p.el.remove();
      parts.delete(id);
      icons.delete(id);
    }
  }

  state.tabs.forEach((t, i) => {
    const p = parts.get(t.id) || makeTab(t.id);
    const isActive = t.id === state.activeId;
    p.el.classList.toggle('active', isActive);
    p.el.classList.toggle('loading', t.loading);
    p.el.classList.toggle('shared', !!t.shared);
    p.el.classList.remove('shared-first', 'shared-mid', 'shared-last', 'shared-alone');
    const edge = sharedEdgeClass(state.tabs, i);
    if (edge) p.el.classList.add(edge);
    p.el.setAttribute('aria-selected', String(isActive));
    p.el.dataset.sessionKey = t.sessionKey || '';
    p.el.style.setProperty('--tab', t.color);

    const page = t.title || (t.url && t.url !== 'about:blank' ? t.url : 'New tab');
    p.name.textContent = t.name;
    p.name.hidden = !t.name;
    p.title.textContent = page;
    const bits = [];
    if (t.shared) {
      bits.push(`shared session · ${sessionGroupIndex(t.sessionKey, t.id)} of ${sessionGroupCount(t.sessionKey)}`);
    }
    if (t.kept) bits.push('kept on disk');
    if (t.hasProxy) bits.push('proxy');
    p.el.title =
      (t.name ? `${t.name}: ${page}` : page) +
      (bits.length ? `\n${bits.join(' · ')}` : '') +
      '\nDrag to reorder';
    renderMarkers(p, t);
    applyIcon(t.id);

    // Keep the insert marker out of the child index math while dragging.
    const anchor = tabsEl.children[i] === tabInsert ? tabsEl.children[i + 1] : tabsEl.children[i];
    if (anchor !== p.el) tabsEl.insertBefore(p.el, anchor || null);
  });
  if (tabDrag?.started && tabDrag.insertIndex != null) placeInsertMarker(tabDrag.insertIndex);
}

function startRename(id) {
  const p = parts.get(id);
  const t = state.tabs.find((x) => x.id === id);
  if (!p || !t || renaming !== null) return;
  renaming = id;

  window.browser.focusUi();

  const input = document.createElement('input');
  input.className = 'rename';
  input.value = t.name;
  input.maxLength = 24;
  input.placeholder = 'Name this session';
  input.setAttribute('aria-label', 'Session name');

  p.label.hidden = true;
  p.label.after(input);
  input.focus();
  input.select();

  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    if (commit) window.browser.rename(id, input.value);
    input.remove();
    p.label.hidden = false;
    renaming = null;
    renderTabs();
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('mousedown', (e) => e.stopPropagation());
  input.addEventListener('blur', () => finish(true));
}

function setSecurity(url) {
  if (url.startsWith('https:')) {
    sec.className = 'sec secure';
    sec.title = 'Connection is encrypted';
  } else if (url.startsWith('http:')) {
    sec.className = 'sec insecure';
    sec.title = 'Connection is not encrypted';
  } else {
    sec.className = 'sec';
    sec.title = '';
  }
}

function hostLabel(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || url;
  } catch {
    return url;
  }
}

function formatBytes(n) {
  if (!n || n < 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatSpeed(bps) {
  if (!bps || bps < 1) return '';
  return `${formatBytes(bps)}/s`;
}

function setDownloadsFloat(on) {
  document.documentElement.classList.toggle('downloads-float', !!on);
  const scrim = $('downloadsScrim');
  if (scrim) scrim.hidden = !on;
}

function openDownloadsPanel() {
  closeSuggest();
  downloadsOpen = true;
  downloadsPanel.hidden = false;
  downloadsBtn.setAttribute('aria-expanded', 'true');
  window.browser.setDownloadsPanel(true);
}

function closeDownloadsPanel() {
  downloadsOpen = false;
  downloadsPanel.hidden = true;
  downloadsBtn.setAttribute('aria-expanded', 'false');
  window.browser.setDownloadsPanel(false);
}

function renderDownloads(list) {
  const items = list || state.downloads || [];
  dlList.replaceChildren();
  dlEmpty.hidden = items.length > 0;
  const activeCount = items.filter((d) => d.state === 'progressing').length;
  downloadsBtn.classList.toggle('active-mark', activeCount > 0);
  downloadsBtn.title = activeCount ? `Downloads (${activeCount} active)` : 'Downloads';

  for (const d of items) {
    const row = document.createElement('div');
    row.className = 'dl-row';
    const name = document.createElement('div');
    name.className = 'dl-name';
    name.textContent = d.filename;
    name.title = d.path || d.filename;
    const meta = document.createElement('div');
    meta.className = 'dl-meta';
    const pct = d.total > 0 ? Math.min(100, Math.round((d.received / d.total) * 100)) : 0;
    if (d.state === 'progressing') {
      const parts = [];
      if (d.total > 0) parts.push(`${pct}% · ${formatBytes(d.received)} / ${formatBytes(d.total)}`);
      else parts.push(formatBytes(d.received));
      const speed = formatSpeed(d.speed);
      if (speed) parts.push(speed);
      meta.textContent = parts.join(' · ');
    } else if (d.state === 'completed') meta.textContent = `Completed · ${formatBytes(d.received || d.total)}`;
    else if (d.state === 'cancelled') meta.textContent = 'Cancelled';
    else if (d.state === 'interrupted') meta.textContent = 'Interrupted';
    else meta.textContent = d.state || '';

    const actions = document.createElement('div');
    actions.className = 'dl-actions';
    if (d.state === 'progressing') {
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'icon-btn small';
      cancel.title = 'Cancel';
      cancel.setAttribute('aria-label', 'Cancel download');
      cancel.innerHTML =
        '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
      cancel.addEventListener('click', () => window.browser.cancelDownload(d.id));
      actions.append(cancel);
    } else if (d.state === 'completed') {
      const show = document.createElement('button');
      show.type = 'button';
      show.className = 'icon-btn small';
      show.title = 'Show in folder';
      show.setAttribute('aria-label', 'Show in folder');
      show.innerHTML =
        '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M2.5 4.5h4l1 1.5h6v6.5h-11z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';
      show.addEventListener('click', () => window.browser.showDownload(d.id));
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'icon-btn small';
      open.title = 'Open';
      open.setAttribute('aria-label', 'Open file');
      open.innerHTML =
        '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 3.5h6.5V10M12.5 3.5L4.5 11.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      open.addEventListener('click', () => window.browser.openDownload(d.id));
      actions.append(show, open);
    }

    row.append(name, actions, meta);
    if (d.state === 'progressing') {
      const bar = document.createElement('div');
      bar.className = 'dl-bar';
      const fill = document.createElement('span');
      fill.style.width = d.total > 0 ? `${pct}%` : '35%';
      if (!(d.total > 0)) fill.classList.add('indeterminate');
      bar.append(fill);
      row.append(bar);
    }
    dlList.append(row);
  }
}

function renderSessions() {
  sessionListEl.replaceChildren();
  const empty = savedSessions.length === 0;
  sessionEmptyEl.hidden = !empty;
  sessionListEl.hidden = empty;
  if (empty) return;

  for (const session of savedSessions) {
    const row = document.createElement('div');
    row.className = 'session-row';
    row.setAttribute('role', 'listitem');

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'session-open';
    open.title = 'Open saved session';

    const top = document.createElement('div');
    top.className = 'session-top';
    const nameWrap = document.createElement('div');
    nameWrap.className = 'session-name-wrap';
    const swatch = document.createElement('span');
    swatch.className = 'session-swatch';
    swatch.style.background = session.color || session.tabs?.[0]?.color || '#6b7a8c';
    const name = document.createElement('span');
    name.className = 'session-name';
    name.textContent = session.name || 'Saved session';
    nameWrap.append(swatch, name);
    const meta = document.createElement('span');
    meta.className = 'session-meta';
    const count = (session.tabs || []).length;
    meta.textContent = count === 1 ? '1 tab' : `${count} tabs`;
    top.append(nameWrap, meta);

    const chips = document.createElement('div');
    chips.className = 'session-chips';
    for (const tab of (session.tabs || []).slice(0, 5)) {
      const chip = document.createElement('span');
      chip.className = 'session-chip';
      chip.style.setProperty('--chip-color', tab.color || session.color || '#6b7a8c');
      chip.textContent = tab.name || hostLabel(tab.url);
      chip.title = tab.url || '';
      chips.append(chip);
    }
    if ((session.tabs || []).length > 5) {
      const more = document.createElement('span');
      more.className = 'session-chip';
      more.textContent = `+${session.tabs.length - 5}`;
      chips.append(more);
    }

    open.append(top, chips);
    open.addEventListener('click', () => window.browser.openSession(session.id));

    const actions = document.createElement('div');
    actions.className = 'session-actions';

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'icon-btn';
    renameBtn.title = 'Rename';
    renameBtn.setAttribute('aria-label', 'Rename saved session');
    renameBtn.innerHTML =
      '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3 11.5V13h1.5L12 5.5 10.5 4 3 11.5zM10.5 4l1.5 1.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    renameBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openModal('rename', session);
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'icon-btn';
    deleteBtn.title = 'Delete';
    deleteBtn.setAttribute('aria-label', 'Delete saved session');
    deleteBtn.innerHTML =
      '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 5h8M6.5 5V3.5h3V5M5.5 5l.5 8h4l.5-8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    deleteBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await window.browser.deleteSession(session.id);
      await refreshSessions();
    });

    actions.append(renameBtn, deleteBtn);
    row.append(open, actions);
    sessionListEl.append(row);
  }
}

function renderHistory() {
  historyListEl.replaceChildren();
  const empty = urlHistory.length === 0;
  historyEmptyEl.hidden = !empty;
  historyListEl.hidden = empty;
  $('historyClear').hidden = empty;
  if (empty) return;

  for (const entry of urlHistory.slice(0, 8)) {
    const row = document.createElement('div');
    row.className = 'bookmark-row';
    row.setAttribute('role', 'listitem');

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'bookmark-open';
    const top = document.createElement('div');
    top.className = 'bookmark-top';
    const name = document.createElement('span');
    name.className = 'bookmark-name';
    name.textContent = entry.title || hostLabel(entry.url);
    const url = document.createElement('span');
    url.className = 'bookmark-url';
    url.textContent = hostLabel(entry.url);
    top.append(name, url);
    open.append(top);
    open.title = entry.url;
    open.addEventListener('click', () => {
      address.value = entry.url;
      goAddress(entry.url);
    });
    row.append(open);
    historyListEl.append(row);
  }
}

function filteredHistory(query) {
  const q = String(query || '').trim().toLowerCase();
  const items = urlHistory.filter((entry) => {
    if (!q) return true;
    return (
      entry.url.toLowerCase().includes(q) ||
      String(entry.title || '').toLowerCase().includes(q) ||
      hostLabel(entry.url).toLowerCase().includes(q)
    );
  });
  return items.slice(0, 8);
}

function setSuggestVisible(on) {
  if (suggestOpen === on) {
    if (!on) return;
  }
  suggestOpen = on;
  suggestPanel.hidden = !on;
  address.setAttribute('aria-expanded', String(on));
  window.browser.setSuggestOpen(on);
  if (!on) {
    suggestIndex = -1;
    suggestItems = [];
    suggestPanel.replaceChildren();
  }
}

function closeSuggest() {
  setSuggestVisible(false);
}

function renderSuggest() {
  suggestPanel.replaceChildren();
  if (!suggestItems.length) {
    const empty = document.createElement('div');
    empty.className = 'suggest-empty';
    empty.textContent = urlHistory.length ? 'No matching URLs' : 'Typed URLs will appear here';
    suggestPanel.append(empty);
    return;
  }
  suggestItems.forEach((entry, i) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'suggest-row' + (i === suggestIndex ? ' active' : '');
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(i === suggestIndex));
    const title = document.createElement('span');
    title.className = 'suggest-title';
    title.textContent = entry.title || hostLabel(entry.url);
    const url = document.createElement('span');
    url.className = 'suggest-url';
    url.textContent = entry.url;
    row.append(title, url);
    row.addEventListener('mousedown', (e) => e.preventDefault());
    row.addEventListener('click', () => {
      address.value = entry.url;
      goAddress(entry.url);
    });
    suggestPanel.append(row);
  });
}

function openSuggest(query = address.value) {
  if (findOpen) return;
  suggestItems = filteredHistory(query);
  if (!suggestItems.length && !urlHistory.length && !address.value.trim()) {
    closeSuggest();
    return;
  }
  if (suggestIndex >= suggestItems.length) suggestIndex = suggestItems.length - 1;
  setSuggestVisible(true);
  renderSuggest();
}

function goAddress(value) {
  const text = String(value || '').trim();
  closeSuggest();
  if (text) {
    addressField.classList.add('loading');
    addressField.title = 'Loading…';
    showWelcome(false);
  }
  window.browser.go(text);
  address.blur();
}

function renderBookmarks() {
  bookmarkListEl.replaceChildren();
  const empty = bookmarks.length === 0;
  bookmarkEmptyEl.hidden = !empty;
  bookmarkListEl.hidden = empty;
  if (empty) return;

  for (const b of bookmarks) {
    const row = document.createElement('div');
    row.className = 'bookmark-row';
    row.setAttribute('role', 'listitem');

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'bookmark-open';
    const top = document.createElement('div');
    top.className = 'bookmark-top';
    const name = document.createElement('span');
    name.className = 'bookmark-name';
    name.textContent = b.title || b.url;
    const url = document.createElement('span');
    url.className = 'bookmark-url';
    url.textContent = hostLabel(b.url);
    top.append(name, url);
    open.append(top);
    open.addEventListener('click', () => window.browser.openBookmark(b.id));

    const actions = document.createElement('div');
    actions.className = 'bookmark-actions';
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon-btn';
    del.title = 'Remove';
    del.setAttribute('aria-label', 'Remove bookmark');
    del.innerHTML =
      '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 5h8M6.5 5V3.5h3V5M5.5 5l.5 8h4l.5-8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      await window.browser.removeBookmark(b.id);
      await refreshBookmarks();
      updateBookmarkButton();
    });
    actions.append(del);
    row.append(open, actions);
    bookmarkListEl.append(row);
  }
}

async function refreshSessions() {
  savedSessions = await window.browser.listSessions();
  renderSessions();
}

async function refreshBookmarks() {
  bookmarks = await window.browser.listBookmarks();
  renderBookmarks();
  updateBookmarkButton();
}

async function refreshHistory() {
  urlHistory = await window.browser.listHistory();
  renderHistory();
  if (suggestOpen) {
    suggestItems = filteredHistory(address.value);
    renderSuggest();
  }
}

function showWelcome(show) {
  const turnedOn = show && !welcomeVisible;
  welcomeVisible = show;
  welcomeEl.hidden = !show;
  if (turnedOn) {
    refreshSessions();
    refreshBookmarks();
    refreshHistory();
  }
}

function resetModalFields() {
  modalFields.replaceChildren(modalInput);
  modalInput.type = 'text';
  modalInput.maxLength = 48;
  modalInput.hidden = false;
}

function openModal(mode, session) {
  modalMode = mode;
  modalTargetId = session ? session.id : null;
  modalProxyTabId = null;
  modalError.hidden = true;
  modalError.textContent = '';
  resetModalFields();
  modalConfirm.className = 'modal-btn primary';
  modalConfirm.hidden = false;

  if (mode === 'save' || mode === 'save-current') {
    modalTitle.textContent = mode === 'save-current' ? 'Save this tab' : 'Save open tabs';
    modalCopy.textContent =
      mode === 'save-current'
        ? 'Name this preset. It opens as a fresh isolated session.'
        : 'Give this group of tabs a name.';
    modalConfirm.textContent = 'Save';
    modalInput.value = '';
    modalInput.placeholder = mode === 'save-current' ? 'e.g. Work mail' : 'e.g. QA checkout';
  } else if (mode === 'rename') {
    modalTitle.textContent = 'Rename saved session';
    modalCopy.textContent = 'Update the name for this saved group.';
    modalConfirm.textContent = 'Rename';
    modalInput.value = session?.name || '';
    modalInput.placeholder = 'Session name';
  } else if (mode === 'proxy') {
    setupProxyModal(session);
  } else if (mode === 'panic') {
    setupPanicModal();
  }

  window.browser.setOverlay(true);
  modalEl.hidden = false;
  if (mode !== 'panic' && mode !== 'proxy') {
    modalInput.focus();
    modalInput.select();
  }
}

function setupProxyModal(data) {
  modalProxyTabId = data.tabId;
  modalTitle.textContent = 'Session proxy';
  modalCopy.textContent = 'Route this session through a different proxy. Other sessions stay on the default network.';
  modalConfirm.textContent = 'Apply';
  modalInput.hidden = true;

  const mode = document.createElement('select');
  mode.id = 'proxyMode';
  mode.innerHTML =
    '<option value="direct">No proxy</option><option value="http">HTTP</option><option value="socks5">SOCKS5</option>';
  mode.value = data.proxy?.mode || 'direct';

  const row = document.createElement('div');
  row.className = 'modal-row';
  const host = document.createElement('input');
  host.id = 'proxyHost';
  host.placeholder = 'Host';
  host.value = data.proxy?.host || '';
  const port = document.createElement('input');
  port.id = 'proxyPort';
  port.placeholder = 'Port';
  port.value = data.proxy?.port || '';
  row.append(host, port);

  const user = document.createElement('input');
  user.id = 'proxyUser';
  user.placeholder = 'Username (optional)';
  user.value = data.proxy?.username || '';
  const pass = document.createElement('input');
  pass.id = 'proxyPass';
  pass.type = 'password';
  pass.placeholder = 'Password (optional)';
  pass.value = data.proxy?.password || '';

  modalFields.replaceChildren(mode, row, user, pass);
  mode.focus();
}

function setupPanicModal() {
  modalTitle.textContent = 'Close everything now';
  modalCopy.textContent =
    'Wipe all open sessions and clear the reopen stack. This cannot be undone.';
  modalConfirm.textContent = 'Wipe now';
  modalConfirm.className = 'modal-btn danger';
  modalInput.hidden = true;

  const label = document.createElement('label');
  label.className = 'modal-check';
  const check = document.createElement('input');
  check.type = 'checkbox';
  check.id = 'panicEraseKept';
  check.checked = true;
  label.append(check, document.createTextNode('Also erase kept sessions stored on disk'));
  modalFields.replaceChildren(label);
}

function closeModal() {
  modalEl.hidden = true;
  modalMode = null;
  modalTargetId = null;
  modalProxyTabId = null;
  resetModalFields();
  window.browser.setOverlay(false);
}

async function confirmModal() {
  if (modalMode === 'save' || modalMode === 'save-current') {
    const name = modalInput.value.trim();
    const result =
      modalMode === 'save-current'
        ? await window.browser.saveCurrentSession(name)
        : await window.browser.saveSession(name);
    if (!result?.ok) {
      modalError.hidden = false;
      modalError.textContent =
        result?.error === 'no-tabs'
          ? 'Open at least one website before saving.'
          : 'Could not save this session.';
      return;
    }
    closeModal();
    await refreshSessions();
    return;
  }
  if (modalMode === 'rename' && modalTargetId) {
    const name = modalInput.value.trim();
    const result = await window.browser.renameSession(modalTargetId, name);
    if (!result?.ok) {
      modalError.hidden = false;
      modalError.textContent = 'Could not rename this session.';
      return;
    }
    closeModal();
    await refreshSessions();
    return;
  }
  if (modalMode === 'proxy' && modalProxyTabId != null) {
    const mode = $('proxyMode')?.value || 'direct';
    const result = await window.browser.setProxy(modalProxyTabId, {
      mode,
      host: $('proxyHost')?.value || '',
      port: $('proxyPort')?.value || '',
      username: $('proxyUser')?.value || '',
      password: $('proxyPass')?.value || '',
    });
    if (!result?.ok) {
      modalError.hidden = false;
      modalError.textContent = 'Could not apply proxy.';
      return;
    }
    closeModal();
    showToast(mode === 'direct' ? 'Proxy cleared' : 'Proxy applied');
    return;
  }
  if (modalMode === 'panic') {
    const eraseKept = !!$('panicEraseKept')?.checked;
    closeModal();
    await window.browser.confirmPanic(eraseKept);
  }
}

function updateBookmarkButton() {
  const active = state.tabs.find((t) => t.id === state.activeId);
  const url = active?.url || '';
  const bookmarked = /^https?:/i.test(url) && bookmarks.some((b) => b.url === url);
  bookmarkBtn.classList.toggle('active-mark', bookmarked);
  bookmarkBtn.querySelector('.ico-star').hidden = bookmarked;
  bookmarkBtn.querySelector('.ico-star-filled').hidden = !bookmarked;
  bookmarkBtn.disabled = !/^https?:/i.test(url);
  bookmarkBtn.title = bookmarked ? 'Remove bookmark (Ctrl/Cmd+D)' : 'Bookmark this page (Ctrl/Cmd+D)';
  saveSessionBtn.disabled = !state.savable;
}

function render() {
  renderTabs();
  if (state.downloads) renderDownloads(state.downloads);

  const active = state.tabs.find((t) => t.id === state.activeId);
  document.documentElement.style.setProperty('--accent', active ? active.color : '#3d7be8');

  const loading = !!(active && active.loading);
  const blank = !active || (((!active.url || active.url === 'about:blank') && !loading));
  showWelcome(blank);

  backBtn.disabled = !active || !active.canGoBack;
  forwardBtn.disabled = !active || !active.canGoForward;
  reloadBtn.querySelector('.ico-reload').hidden = loading;
  reloadBtn.querySelector('.ico-stop').hidden = !loading;
  reloadBtn.title = loading ? 'Stop' : 'Reload';
  reloadBtn.setAttribute('aria-label', loading ? 'Stop' : 'Reload');

  addressField.classList.toggle('loading', loading);
  addressField.title = loading ? 'Loading…' : '';

  setSecurity(active ? active.url : '');
  updateBookmarkButton();

  if (document.activeElement !== address) {
    address.value = active && active.url !== 'about:blank' ? active.url : '';
  }
}

function showPermission(payload) {
  pendingPerm = payload;
  if (!payload) {
    permBar.hidden = true;
    return;
  }
  permBar.hidden = false;
  permLabel.textContent = payload.label || payload.permission;
  permOrigin.textContent = payload.origin ? ` · ${payload.origin}` : '';
}

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 2800);
}

function openFind() {
  closeSuggest();
  findOpen = true;
  addressWrap.hidden = true;
  findField.hidden = false;
  findInput.focus();
  findInput.select();
}

function closeFind(notifyMain = true) {
  if (!findOpen) return;
  findOpen = false;
  findField.hidden = true;
  addressWrap.hidden = false;
  findCount.textContent = '';
  if (notifyMain) window.browser.findStop();
}

findInput.addEventListener('input', () => window.browser.find(findInput.value, true, false));
findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') window.browser.find(findInput.value, !e.shiftKey, true);
  else if (e.key === 'Escape') closeFind();
});
$('findNext').addEventListener('click', () => window.browser.find(findInput.value, true, true));
$('findPrev').addEventListener('click', () => window.browser.find(findInput.value, false, true));
$('findClose').addEventListener('click', () => closeFind());

window.browser.onState((s) => {
  state = s;
  render();
});

window.browser.onFavicon((id, data) => {
  if (data) icons.set(id, data);
  else icons.delete(id);
  applyIcon(id);
});

window.browser.onFocusAddress(() => {
  address.focus();
  address.select();
  openSuggest('');
});

window.browser.onRenameTab((id) => startRename(id));
window.browser.onPickColor((id, color) => openColorPicker(id, color));
window.browser.onPromptSaveSession((payload) => {
  const count = typeof payload === 'number' ? payload : payload?.count;
  const mode = typeof payload === 'object' && payload?.mode === 'current' ? 'save-current' : 'save';
  if (!count && mode === 'save') {
    openModal('save');
    modalError.hidden = false;
    modalError.textContent = 'Open at least one website before saving.';
    return;
  }
  openModal(mode);
});
window.browser.onPromptProxy((data) => openModal('proxy', data));
window.browser.onPromptPanic(() => openModal('panic'));
window.browser.onPermission(showPermission);
window.browser.onDownloads((list) => {
  state.downloads = list;
  renderDownloads(list);
});
window.browser.onDownloadsOpen(() => openDownloadsPanel());
window.browser.onDownloadsFloat((on) => setDownloadsFloat(on));
window.browser.onToast((msg) => showToast(msg));
window.browser.onRefreshSessions(() => refreshSessions());
window.browser.onRefreshBookmarks(() => refreshBookmarks());
window.browser.onRefreshHistory(() => refreshHistory());
window.browser.onCloseSuggest(() => closeSuggest());
window.browser.onDownloadsClose(() => closeDownloadsPanel());
window.browser.onOpenFind(openFind);
window.browser.onCloseFind(() => closeFind(false));
window.browser.onFindResult(({ active, total }) => {
  findCount.textContent = total ? `${active} of ${total}` : findInput.value ? 'No results' : '';
});

modalCancel.addEventListener('click', closeModal);
modalConfirm.addEventListener('click', () => confirmModal());
modalInput.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') confirmModal();
  else if (e.key === 'Escape') closeModal();
});
modalEl.addEventListener('mousedown', (e) => {
  if (e.target === modalEl) closeModal();
});

$('permAllow').addEventListener('click', () => {
  if (pendingPerm) window.browser.respondPermission(pendingPerm.tabId, true);
});
$('permBlock').addEventListener('click', () => {
  if (pendingPerm) window.browser.respondPermission(pendingPerm.tabId, false);
});

downloadsBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (downloadsOpen) closeDownloadsPanel();
  else openDownloadsPanel();
});
$('downloadsScrim').addEventListener('click', () => {
  if (suggestOpen) closeSuggest();
  else closeDownloadsPanel();
});
document.addEventListener('click', (e) => {
  if (!downloadsOpen) return;
  if (downloadsPanel.contains(e.target) || downloadsBtn.contains(e.target)) return;
  if (e.target === $('downloadsScrim')) return; // handled above
  // Outside clicks on chrome (not page) still close the panel.
  if (!document.documentElement.classList.contains('downloads-float')) {
    closeDownloadsPanel();
  }
});

bookmarkBtn.addEventListener('click', async () => {
  await window.browser.toggleBookmark();
  await refreshBookmarks();
});
saveSessionBtn.addEventListener('click', () => window.browser.promptSave('all'));
$('sessionSave').addEventListener('click', () => window.browser.promptSave('all'));
$('historyClear').addEventListener('click', async () => {
  window.browser.clearHistory();
  await refreshHistory();
});
$('sessionImport').addEventListener('click', async () => {
  const result = await window.browser.importSessions();
  if (result?.ok) {
    showToast(`Imported ${result.added} session${result.added === 1 ? '' : 's'}`);
    await refreshSessions();
  } else if (result?.error === 'empty') showToast('No sessions found in that file');
  else if (result?.error === 'format' || result?.error === 'invalid') showToast('Not a valid IncogBee sessions file');
});
$('sessionExport').addEventListener('click', async () => {
  const result = await window.browser.exportSessions();
  if (result?.ok) showToast(`Exported ${result.exported} session${result.exported === 1 ? '' : 's'}`);
  else if (result?.error === 'empty') showToast('Save a session before exporting');
});
$('bmImport').addEventListener('click', async () => {
  const result = await window.browser.importBookmarks();
  if (result?.ok) {
    showToast(`Imported ${result.added} bookmark${result.added === 1 ? '' : 's'}`);
    await refreshBookmarks();
  } else if (result?.error === 'empty') showToast('No bookmarks found in that file');
});
$('bmExport').addEventListener('click', async () => {
  const result = await window.browser.exportBookmarks();
  if (result?.ok) showToast('Bookmarks exported');
});

const themeBtn = $('theme');
const moonIco = themeBtn.querySelector('.ico-moon');
const sunIco = themeBtn.querySelector('.ico-sun');

function applyThemeUi(theme) {
  const dark = theme !== 'light';
  moonIco.hidden = !dark;
  sunIco.hidden = dark;
  themeBtn.title = dark ? 'Switch to light theme' : 'Switch to dark theme';
  themeBtn.setAttribute('aria-label', themeBtn.title);
}

window.browser.onTheme(applyThemeUi);
window.browser.getTheme().then(applyThemeUi);

$('new').addEventListener('click', (e) => {
  if (e.shiftKey) window.browser.newSharedTab();
  else window.browser.newTab();
});
$('newShared').addEventListener('click', () => window.browser.newSharedTab());
themeBtn.addEventListener('click', async () => {
  applyThemeUi(await window.browser.toggleTheme());
});
$('gear').addEventListener('click', () => window.browser.openChromeMenu());
backBtn.addEventListener('click', () => window.browser.back());
forwardBtn.addEventListener('click', () => window.browser.forward());
reloadBtn.addEventListener('click', () => window.browser.reload());

address.addEventListener('focus', () => {
  address.select();
  openSuggest('');
});
address.addEventListener('input', () => {
  suggestIndex = -1;
  openSuggest(address.value);
});
address.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!suggestOpen) openSuggest();
    if (!suggestItems.length) return;
    if (suggestIndex < 0) suggestIndex = e.key === 'ArrowDown' ? 0 : suggestItems.length - 1;
    else {
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      suggestIndex = (suggestIndex + delta + suggestItems.length) % suggestItems.length;
    }
    address.value = suggestItems[suggestIndex].url;
    renderSuggest();
    const active = suggestPanel.querySelector('.suggest-row.active');
    active?.scrollIntoView({ block: 'nearest' });
    return;
  }
  if (e.key === 'Enter') {
    const picked = suggestOpen && suggestIndex >= 0 ? suggestItems[suggestIndex] : null;
    goAddress(picked ? picked.url : address.value);
  } else if (e.key === 'Escape') {
    if (suggestOpen) {
      closeSuggest();
      return;
    }
    address.blur();
    render();
  }
});
address.addEventListener('blur', () => {
  setTimeout(() => {
    if (document.activeElement !== address && !suggestPanel.contains(document.activeElement)) closeSuggest();
  }, 0);
});
document.addEventListener(
  'pointerdown',
  () => {
    window.browser.noteActivity();
  },
  true
);

refreshBookmarks();
refreshHistory();
