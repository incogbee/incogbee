const $ = (id) => document.getElementById(id);
const tabsEl = $('tabs');
const address = $('address');
const backBtn = $('back');
const forwardBtn = $('forward');
const reloadBtn = $('reload');
const sec = $('sec');
const addressField = $('addressField');
const findField = $('findField');
const findInput = $('findInput');
const findCount = $('findCount');
const welcomeEl = $('welcome');
const sessionListEl = $('sessionList');
const sessionEmptyEl = $('sessionEmpty');
const modalEl = $('modal');
const modalTitle = $('modalTitle');
const modalCopy = $('modalCopy');
const modalInput = $('modalInput');
const modalError = $('modalError');
const modalCancel = $('modalCancel');
const modalConfirm = $('modalConfirm');

let state = { tabs: [], activeId: null };
let renaming = null; // tab id while its name is being edited
let findOpen = false;
let savedSessions = [];
let welcomeVisible = false;
let modalMode = null; // 'save' | 'rename'
let modalTargetId = null;

const parts = new Map(); // tab id -> { el, dot, fav, label, name, title }
const icons = new Map(); // tab id -> favicon data URL

// ---------- tabs ----------
// Elements are created once per tab and updated in place, so clicks and
// double-clicks are never interrupted by a re-render.

function makeTab(id) {
  const el = document.createElement('div');
  el.className = 'tab';
  el.setAttribute('role', 'tab');

  const dot = document.createElement('button');
  dot.type = 'button';
  dot.className = 'dot';
  dot.title = 'Change colour';
  dot.setAttribute('aria-label', 'Change session colour');
  dot.addEventListener('mousedown', (e) => e.stopPropagation());
  dot.addEventListener('click', (e) => {
    e.stopPropagation();
    openColorPicker(id);
  });

  const fav = document.createElement('img');
  fav.className = 'fav';
  fav.alt = '';
  fav.hidden = true;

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
  close.innerHTML =
    '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  close.addEventListener('mousedown', (e) => e.stopPropagation());
  close.addEventListener('click', (e) => {
    e.stopPropagation();
    window.browser.closeTab(id);
  });

  el.addEventListener('mousedown', (e) => {
    if (e.button === 0) window.browser.activate(id);
  });
  el.addEventListener('dblclick', () => startRename(id));
  el.addEventListener('auxclick', (e) => {
    if (e.button === 1) window.browser.closeTab(id); // middle-click closes
  });
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    window.browser.tabMenu(id);
  });

  el.append(dot, fav, label, close);
  const p = { el, dot, fav, label, name, title };
  parts.set(id, p);
  return p;
}

// ---------- colour picker ----------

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
  // Defer so the click that opened us does not immediately dismiss the native picker.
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
    p.el.setAttribute('aria-selected', String(isActive));
    p.el.style.setProperty('--tab', t.color);

    // Page titles are untrusted, so only textContent is used here.
    const page = t.title || (t.url && t.url !== 'about:blank' ? t.url : 'New tab');
    p.name.textContent = t.name;
    p.name.hidden = !t.name;
    p.title.textContent = page;
    p.el.title = t.name ? `${t.name}: ${page}` : page;
    applyIcon(t.id);

    if (tabsEl.children[i] !== p.el) tabsEl.insertBefore(p.el, tabsEl.children[i] || null);
  });
}

function startRename(id) {
  const p = parts.get(id);
  const t = state.tabs.find((x) => x.id === id);
  if (!p || !t || renaming !== null) return;
  renaming = id;

  window.browser.focusUi(); // the page view may hold keyboard focus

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

// ---------- toolbar ----------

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
    const name = document.createElement('span');
    name.className = 'session-name';
    name.textContent = session.name || 'Saved session';
    const meta = document.createElement('span');
    meta.className = 'session-meta';
    const count = (session.tabs || []).length;
    meta.textContent = count === 1 ? '1 tab' : `${count} tabs`;
    top.append(name, meta);

    const chips = document.createElement('div');
    chips.className = 'session-chips';
    for (const tab of (session.tabs || []).slice(0, 5)) {
      const chip = document.createElement('span');
      chip.className = 'session-chip';
      chip.style.setProperty('--chip-color', tab.color || '#6b7a8c');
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

async function refreshSessions() {
  savedSessions = await window.browser.listSessions();
  renderSessions();
}

function showWelcome(show) {
  const turnedOn = show && !welcomeVisible;
  welcomeVisible = show;
  welcomeEl.hidden = !show;
  if (turnedOn) refreshSessions();
}

function openModal(mode, session) {
  modalMode = mode;
  modalTargetId = session ? session.id : null;
  modalError.hidden = true;
  modalError.textContent = '';
  if (mode === 'save') {
    modalTitle.textContent = 'Save open tabs';
    modalCopy.textContent = 'Give this group of tabs a name.';
    modalConfirm.textContent = 'Save';
    modalInput.value = '';
    modalInput.placeholder = 'e.g. QA checkout';
  } else {
    modalTitle.textContent = 'Rename saved session';
    modalCopy.textContent = 'Update the name for this saved group.';
    modalConfirm.textContent = 'Rename';
    modalInput.value = session?.name || '';
    modalInput.placeholder = 'Session name';
  }
  // Chrome is only 68px while browsing — expand it so the dialog fits.
  window.browser.setOverlay(true);
  modalEl.hidden = false;
  modalInput.focus();
  modalInput.select();
}

function closeModal() {
  modalEl.hidden = true;
  modalMode = null;
  modalTargetId = null;
  window.browser.setOverlay(false);
}

async function confirmModal() {
  const name = modalInput.value.trim();
  if (modalMode === 'save') {
    const result = await window.browser.saveSession(name);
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
    const result = await window.browser.renameSession(modalTargetId, name);
    if (!result?.ok) {
      modalError.hidden = false;
      modalError.textContent = 'Could not rename this session.';
      return;
    }
    closeModal();
    await refreshSessions();
  }
}

function render() {
  renderTabs();

  const active = state.tabs.find((t) => t.id === state.activeId);
  document.documentElement.style.setProperty('--accent', active ? active.color : '#3d7be8');

  const blank = !active || !active.url || active.url === 'about:blank';
  showWelcome(blank);

  backBtn.disabled = !active || !active.canGoBack;
  forwardBtn.disabled = !active || !active.canGoForward;
  const loading = !!(active && active.loading);
  reloadBtn.querySelector('.ico-reload').hidden = loading;
  reloadBtn.querySelector('.ico-stop').hidden = !loading;
  reloadBtn.title = loading ? 'Stop' : 'Reload';
  reloadBtn.setAttribute('aria-label', loading ? 'Stop' : 'Reload');

  setSecurity(active ? active.url : '');

  // Don't overwrite what the person is typing.
  if (document.activeElement !== address) {
    address.value = active && active.url !== 'about:blank' ? active.url : '';
  }
}

// ---------- find in page ----------

function openFind() {
  findOpen = true;
  addressField.hidden = true;
  findField.hidden = false;
  findInput.focus();
  findInput.select();
}

function closeFind(notifyMain = true) {
  if (!findOpen) return;
  findOpen = false;
  findField.hidden = true;
  addressField.hidden = false;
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

// ---------- events from the main process ----------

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
});

window.browser.onRenameTab((id) => startRename(id));
window.browser.onPickColor((id, color) => openColorPicker(id, color));
window.browser.onPromptSaveSession((count) => {
  if (!count) {
    openModal('save');
    modalError.hidden = false;
    modalError.textContent = 'Open at least one website before saving.';
    return;
  }
  openModal('save');
});
window.browser.onRefreshSessions(() => refreshSessions());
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

// ---------- theme ----------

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

// ---------- user input ----------

$('new').addEventListener('click', () => window.browser.newTab());
themeBtn.addEventListener('click', async () => {
  applyThemeUi(await window.browser.toggleTheme());
});
$('gear').addEventListener('click', () => window.browser.openChromeMenu());
backBtn.addEventListener('click', () => window.browser.back());
forwardBtn.addEventListener('click', () => window.browser.forward());
reloadBtn.addEventListener('click', () => window.browser.reload());

address.addEventListener('focus', () => address.select());
address.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    window.browser.go(address.value);
    address.blur();
  } else if (e.key === 'Escape') {
    address.blur();
    render();
  }
});
