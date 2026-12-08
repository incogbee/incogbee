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

let state = { tabs: [], activeId: null };
let renaming = null; // tab id while its name is being edited
let findOpen = false;

const parts = new Map(); // tab id -> { el, dot, fav, label, name, title }
const icons = new Map(); // tab id -> favicon data URL

// ---------- tabs ----------
// Elements are created once per tab and updated in place, so clicks and
// double-clicks are never interrupted by a re-render.

function makeTab(id) {
  const el = document.createElement('div');
  el.className = 'tab';
  el.setAttribute('role', 'tab');

  const dot = document.createElement('span');
  dot.className = 'dot';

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

function render() {
  renderTabs();

  const active = state.tabs.find((t) => t.id === state.activeId);
  document.documentElement.style.setProperty('--accent', active ? active.color : '#3d7be8');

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
window.browser.onOpenFind(openFind);
window.browser.onCloseFind(() => closeFind(false));
window.browser.onFindResult(({ active, total }) => {
  findCount.textContent = total ? `${active} of ${total}` : findInput.value ? 'No results' : '';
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
