/* SENTINELA · Rede & Ativos — inicialização, sessão e roteamento. */

import { api } from './api.js';
import {
  closeDrawer,
  deleteAsset,
  initNotifications,
  openAssetDrawer,
  openAssetModal,
  openAssetQrModal,
  openPasswordModal,
  updateNotifications,
} from './components.js';
import {
  closeModals,
  esc,
  fmtTime,
  icon,
  initials,
  setButtonLoading,
  skeletonPage,
  toast,
} from './ui.js';
import {
  isAdmin,
  ROUTE_META,
  runCleanup,
  state,
} from './state.js';
import {
  ensureMeta,
  ensureSettings,
  getAssetById,
  loadDashboard,
} from './services.js';
import { renderDashboard } from './pages/dashboard.js';
import { renderAssets } from './pages/assets.js';
import { renderNetworkMap } from './pages/network.js';
import { renderDiscovery } from './pages/discovery.js';
import { renderUsers, renderSettings } from './pages/admin.js';
import { renderSuppliers, renderPurchases } from './pages/procurement.js';
import { renderTools } from './pages/tools.js';
import { renderChamados } from './pages/chamados.js';
import { renderAgenda } from './pages/agenda.js';
import { initCommandPalette } from './command.js';

/* Garante compatibilidade com caches antigos de state.js. */
if (!state.tools) state.tools = { ping: null, speed: null };
if (!ROUTE_META.tools) ROUTE_META.tools = { eyebrow: 'Diagnóstico', title: 'Ferramentas de rede' };

const $ = (selector, root = document) => root.querySelector(selector);

const loginScreen = document.getElementById('login-screen');
const appShell = document.getElementById('app');
const loginForm = document.getElementById('login-form');
const loginUser = document.getElementById('login-user');
const loginPass = document.getElementById('login-pass');
const loginError = document.getElementById('login-error');
const loginSubmit = document.getElementById('login-submit');

const ROUTES = {
  dashboard: renderDashboard,
  assets: renderAssets,
  map: renderNetworkMap,
  discovery: renderDiscovery,
  tools: renderTools,
  chamados: renderChamados,
  agenda: renderAgenda,
  suppliers: renderSuppliers,
  purchases: renderPurchases,
  users: renderUsers,
  settings: renderSettings,
};

const THEME_KEY = 'sentinela-theme';
const SIDEBAR_KEY = 'sentinela-sidebar';

let booting = true;
let refreshTimer = null;

/* ------------------------------------------------------------------ */
/* Identidade e cabeçalho                                             */
/* ------------------------------------------------------------------ */

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function applyIdentity() {
  if (!state.me) return;
  const admin = state.me.role === 'admin';
  document.body.classList.toggle('role-user', !admin);
  setText('sidebar-company', state.company?.name || 'Dona Novinha');
  setText('sidebar-unit', state.company?.unit || 'Itacoatiara · AM');
  setText('user-avatar', initials(state.me.name));
  setText('user-name', state.me.name);
  setText('user-role', admin ? 'Administrador' : 'Usuário');
}

function applyRouteChrome(route) {
  const meta = ROUTE_META[route] || ROUTE_META.dashboard;
  setText('page-eyebrow', meta.eyebrow);
  setText('page-title', meta.title);
  document.title = `SENTINELA · ${meta.title} — Dona Novinha`;
  document.querySelectorAll('.nav-item[data-route]').forEach((item) => {
    item.classList.toggle('active', item.dataset.route === route);
  });
}

/* ------------------------------------------------------------------ */
/* Sessão                                                             */
/* ------------------------------------------------------------------ */

function setLoginError(message = '') {
  if (!loginError) return;
  loginError.textContent = message;
  loginError.hidden = !message;
}

function resetVolatileState() {
  state.settings = null;
  state.dashboard = null;
  state.cftvAssets = [];
  state.assets = [];
  state.mapData = null;
  state.users = [];
  state.audit = [];
  state.suppliers = [];
  state.purchases = [];
  state.purchaseTotals = null;
  state.purchaseSuppliers = [];
  state.tickets = [];
  state.ticketCounts = null;
  state.ticketUsers = [];
  state.agenda.date = null;
  state.agenda.items = [];
  state.agenda.counts = null;
  state.agenda.users = [];
  state.agenda.dayCounts = {};
  state.agenda.filters = { status: '', kind: '', assigned: '' };
  state.procurement.supplierFilters = { q: '', status: '' };
  state.procurement.purchaseFilters = { q: '', supplier: '', kind: '', status: '', from: '', to: '' };
  state.assetFilters = { q: '', type: '', sector: '', status: '', online: '' };
  state.mapFilters = { type: '', status: '', search: '' };
  state.pendingMapFocus = null;
  state.discovery.scan = null;
  state.discovery.selected = new Set();
  state.discovery.selectionScanId = null;
  state.discovery.renderedScanId = null;
  state.discovery.interfaces = [];
  state.discovery.defaultCidr = '';
}

function showLogin() {
  runCleanup();
  closeModals();
  closeDrawer();
  resetVolatileState();
  state.me = null;
  state.viewToken += 1;
  state.route = 'dashboard';
  appShell?.classList.add('hidden');
  loginScreen?.classList.remove('hidden');
  document.body.classList.remove('role-user', 'sidebar-open');
  if (loginPass) loginPass.value = '';
  setLoginError('');
  setButtonLoading(loginSubmit, false);
  setTimeout(() => loginUser?.focus(), 60);
}

async function enterApp(data) {
  state.me = data.user;
  if (data.company) state.company = data.company;
  if (data.version) state.version = data.version;
  applyIdentity();

  loginScreen?.classList.add('hidden');
  appShell?.classList.remove('hidden');
  setLoginError('');

  await Promise.allSettled([
    ensureMeta(false),
    ensureSettings(false).then((settings) => {
      if (!settings) return;
      state.company = {
        name: settings.company_name || state.company.name,
        unit: settings.unit_name || state.company.unit,
      };
      applyIdentity();
    }),
    loadDashboard(),
  ]);

  if (!state.me) return;
  if (!location.hash || location.hash === '#' || location.hash === '#/') {
    history.replaceState(null, '', '#/dashboard');
  }
  await renderRoute();
}

async function bootSession() {
  try {
    const data = await api('/auth/me');
    await enterApp(data);
  } catch {
    showLogin();
  } finally {
    booting = false;
    document.body.classList.remove('is-loading');
  }
}

async function handleLogin(event) {
  event.preventDefault();
  if (state.me) return;

  const username = loginUser?.value.trim() || '';
  const password = loginPass?.value || '';
  if (!username || !password) {
    setLoginError('Informe usuário e senha para continuar.');
    return;
  }

  setLoginError('');
  setButtonLoading(loginSubmit, true, 'Autenticando...');

  let response;
  try {
    response = await api('/auth/login', {
      method: 'POST',
      body: { username, password },
    });
  } catch (error) {
    setLoginError(error.message || 'Não foi possível autenticar.');
    setButtonLoading(loginSubmit, false);
    loginPass?.select();
    return;
  }

  try {
    if (loginPass) loginPass.value = '';
    await enterApp({ user: response.user });
  } catch (error) {
    showLogin();
    setLoginError(error.message || 'Falha ao abrir o painel.');
  } finally {
    setButtonLoading(loginSubmit, false);
  }
}

async function handleLogout() {
  try {
    await api('/auth/logout', { method: 'POST' });
  } catch {
    /* encerra a sessão local mesmo se o servidor não responder */
  }
  history.replaceState(null, '', location.pathname + location.search);
  showLogin();
  toast('info', 'Sessão encerrada', 'Você saiu da central com segurança.');
}

/* ------------------------------------------------------------------ */
/* Roteamento                                                         */
/* ------------------------------------------------------------------ */

function routeFromHash() {
  const raw = (location.hash || '')
    .replace(/^#\/?/, '')
    .split(/[/?]/)[0]
    .toLowerCase();
  return Object.prototype.hasOwnProperty.call(ROUTE_META, raw) ? raw : null;
}

function renderRouteError(view, error) {
  view.innerHTML = `<div class="card"><div class="empty-state">
    <div class="empty-icon">${icon('alert')}</div>
    <strong>Não foi possível abrir esta página</strong>
    <p>${esc(error?.message || 'Erro inesperado ao carregar a interface.')}</p>
    <button class="btn btn-ghost" type="button" data-retry-route>${icon('refresh')} Tentar novamente</button>
  </div></div>`;
}

async function renderRoute() {
  if (!state.me) return;

  let route = routeFromHash();
  if (!route) {
    history.replaceState(null, '', '#/dashboard');
    route = 'dashboard';
  }
  if (route === 'users' && !isAdmin()) {
    history.replaceState(null, '', '#/dashboard');
    toast('warn', 'Acesso restrito', 'A gestão de usuários é exclusiva de administradores.');
    route = 'dashboard';
  }

  runCleanup();
  closeModals();
  closeDrawer();
  document.body.classList.remove('sidebar-open');

  state.route = route;
  state.viewToken += 1;
  const token = state.viewToken;
  applyRouteChrome(route);

  const view = document.getElementById('view');
  if (!view) return;
  view.innerHTML = skeletonPage();
  view.scrollTop = 0;

  try {
    await ROUTES[route](token);
  } catch (error) {
    if (token !== state.viewToken || !state.me) return;
    renderRouteError(view, error);
  }
}

/* ------------------------------------------------------------------ */
/* Ações globais                                                      */
/* ------------------------------------------------------------------ */

async function runAssetAction(id, action) {
  try {
    const asset = await getAssetById(id);
    if (!asset) throw new Error('Ativo não encontrado.');
    if (action === 'view') openAssetDrawer(asset);
    else if (action === 'edit') openAssetModal(asset);
    else if (action === 'qr') openAssetQrModal(asset);
    else if (action === 'delete') await deleteAsset(asset);
  } catch (error) {
    toast('error', 'Não foi possível abrir o ativo', error.message);
  }
}

function bindGlobalDelegation() {
  document.addEventListener('click', (event) => {
    const target = event.target;

    if (target.closest('[data-retry-route]')) {
      renderRoute();
      return;
    }
    if (target.closest('[data-new-asset]')) {
      openAssetModal();
      return;
    }

    const viewButton = target.closest('[data-asset-view]');
    if (viewButton) {
      runAssetAction(Number(viewButton.dataset.assetView), 'view');
      return;
    }
    const qrButton = target.closest('[data-asset-qr]');
    if (qrButton) {
      runAssetAction(Number(qrButton.dataset.assetQr), 'qr');
      return;
    }
    const editButton = target.closest('[data-asset-edit]');
    if (editButton) {
      runAssetAction(Number(editButton.dataset.assetEdit), 'edit');
      return;
    }
    const deleteButton = target.closest('[data-asset-delete]');
    if (deleteButton && !deleteButton.disabled) {
      runAssetAction(Number(deleteButton.dataset.assetDelete), 'delete');
    }
  });
}

function updateTicketBadge(detail = {}) {
  const badge = document.getElementById('nav-tickets-count');
  if (!badge) return;
  const open = detail.open ?? detail.aberto ?? 0;
  const progress = detail.in_progress ?? detail.em_andamento ?? 0;
  const urgent = detail.urgent ?? detail.urgente ?? 0;
  const overdue = detail.overdue ?? 0;
  const total = open + progress;
  badge.textContent = total ? String(total) : '';
  badge.classList.toggle('hot', Boolean(urgent || overdue));
  badge.title = `${total} chamado(s) em aberto · ${urgent} urgente(s) · ${overdue} atrasado(s)`;
}

function bindAppEvents() {
  window.addEventListener('sentinela:unauthorized', () => {
    if (booting || !state.me) return;
    showLogin();
    toast('warn', 'Sessão expirada', 'Entre novamente para continuar.');
  });

  window.addEventListener('sentinela:dashboard', (event) => {
    const data = event.detail;
    updateNotifications(data?.alerts || []);
    const count = document.getElementById('nav-assets-count');
    if (count && data?.totals) count.textContent = data.totals.assets ? String(data.totals.assets) : '';
    if (data?.tickets) updateTicketBadge(data.tickets);
  });

  window.addEventListener('sentinela:tickets', (event) => {
    updateTicketBadge(event.detail || {});
  });

  window.addEventListener('sentinela:data-changed', () => {
    if (!state.me) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      if (!state.me) return;
      if (['dashboard', 'assets', 'map', 'suppliers', 'purchases'].includes(state.route)) renderRoute();
      else loadDashboard().catch(() => {});
    }, 80);
  });

  window.addEventListener('sentinela:settings-changed', (event) => {
    if (event.detail) state.settings = event.detail;
    applyIdentity();
  });

  window.addEventListener('sentinela:focus-map', (event) => {
    if (!state.me) return;
    state.pendingMapFocus = event.detail ?? null;
    if (state.route === 'map') renderRoute();
    else location.hash = '#/map';
  });

  window.addEventListener('sentinela:toast', (event) => {
    const detail = event.detail || {};
    toast(detail.type || 'info', detail.title || '', detail.message || '');
  });
}

/* ------------------------------------------------------------------ */
/* Login                                                              */
/* ------------------------------------------------------------------ */

function bindLogin() {
  loginForm?.addEventListener('submit', handleLogin);

  const toggle = document.getElementById('toggle-pass');
  toggle?.addEventListener('click', () => {
    if (!loginPass) return;
    const show = loginPass.type === 'password';
    loginPass.type = show ? 'text' : 'password';
    toggle.setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha');
    toggle.querySelector('use')?.setAttribute('href', show ? '#i-eye-off' : '#i-eye');
  });

  const demoToggle = document.getElementById('demo-toggle');
  const demoBox = document.getElementById('demo-box');
  demoToggle?.addEventListener('click', () => {
    if (!demoBox) return;
    const open = demoBox.hidden;
    demoBox.hidden = !open;
    demoToggle.setAttribute('aria-expanded', String(open));
  });

  document.querySelectorAll('.demo-account').forEach((button) => {
    button.addEventListener('click', () => {
      if (loginUser) loginUser.value = button.dataset.username || '';
      if (loginPass) loginPass.value = button.dataset.password || '';
      setLoginError('');
      loginSubmit?.focus();
    });
  });

  loginForm?.addEventListener('input', () => setLoginError(''));
}

/* ------------------------------------------------------------------ */
/* Chrome da aplicação                                                */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Tema e menu lateral                                                */
/* ------------------------------------------------------------------ */

function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

function applyTheme(theme, persist = false) {
  const value = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', value);
  const use = document.querySelector('#theme-toggle-icon use');
  if (use) use.setAttribute('href', value === 'dark' ? '#i-sun' : '#i-moon');
  const button = document.getElementById('theme-toggle');
  if (button) {
    const label = value === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro';
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
    button.setAttribute('aria-pressed', String(value === 'dark'));
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', value === 'dark' ? '#121212' : '#ffffff');
  const loginButton = document.getElementById('login-theme-toggle');
  if (loginButton) {
    const loginLabel = value === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro';
    loginButton.setAttribute('aria-label', loginLabel);
    loginButton.setAttribute('title', loginLabel);
    loginButton.setAttribute('aria-pressed', String(value === 'dark'));
    const loginUse = loginButton.querySelector('use');
    if (loginUse) loginUse.setAttribute('href', value === 'dark' ? '#i-sun' : '#i-moon');
    const loginText = loginButton.querySelector('.login-theme-label');
    if (loginText) loginText.textContent = value === 'dark' ? 'Tema claro' : 'Tema escuro';
  }
  if (persist) {
    try { localStorage.setItem(THEME_KEY, value); } catch { /* noop */ }
  }
}

function currentSidebar() {
  return document.documentElement.getAttribute('data-sidebar') === 'collapsed'
    ? 'collapsed'
    : 'expanded';
}

function applySidebar(mode, persist = false) {
  const value = mode === 'collapsed' ? 'collapsed' : 'expanded';
  document.documentElement.setAttribute('data-sidebar', value);
  const collapsed = value === 'collapsed';
  const label = collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral';
  document.querySelectorAll('[data-sidebar-toggle]').forEach((button) => {
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
    button.setAttribute('aria-expanded', String(!collapsed));
    const text = button.querySelector('span');
    if (text) text.textContent = collapsed ? 'Expandir menu' : 'Recolher menu';
  });
  if (persist) {
    try { localStorage.setItem(SIDEBAR_KEY, value); } catch { /* noop */ }
  }
}

function bindChrome() {
  const menuButton = document.getElementById('menu-btn');
  const backdrop = document.getElementById('sidebar-backdrop');
  const closeSidebar = () => document.body.classList.remove('sidebar-open');

  menuButton?.addEventListener('click', () => {
    document.body.classList.toggle('sidebar-open');
  });
  backdrop?.addEventListener('click', closeSidebar);
  document.querySelectorAll('.nav-item').forEach((item) => {
    item.addEventListener('click', closeSidebar);
  });

  applyTheme(currentTheme());
  applySidebar(currentSidebar());
  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', true);
  });
  document.getElementById('login-theme-toggle')?.addEventListener('click', () => {
    applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', true);
  });
  document.querySelectorAll('[data-sidebar-toggle]').forEach((button) => {
    button.addEventListener('click', () => {
      applySidebar(currentSidebar() === 'collapsed' ? 'expanded' : 'collapsed', true);
    });
  });

  document.getElementById('logout-btn')?.addEventListener('click', handleLogout);
  document.getElementById('account-btn')?.addEventListener('click', openPasswordModal);

  const searchForm = document.getElementById('global-search');
  const searchInput = document.getElementById('global-search-input');
  searchForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!state.me) return;
    const query = (searchInput?.value || '').trim();
    state.assetFilters = { ...state.assetFilters, q: query };
    if (state.route === 'assets') renderRoute();
    else location.hash = '#/assets';
  });

  window.addEventListener('hashchange', () => {
    if (!state.me) return;
    renderRoute();
  });

  const tick = () => setText('live-time', fmtTime());
  tick();
  setInterval(tick, 15000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) tick();
  });
}

/* ------------------------------------------------------------------ */
/* Inicialização                                                      */
/* ------------------------------------------------------------------ */

bindLogin();
bindChrome();
bindGlobalDelegation();
bindAppEvents();
initNotifications();
initCommandPalette();
bootSession();
