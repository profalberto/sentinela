/* Paleta de comandos (Ctrl+K) — navegação e ações rápidas, sem dependências. */

import { icon, esc } from './ui.js';
import { ROUTE_META, isAdmin, state } from './state.js';
import { openAssetModal, openPasswordModal } from './components.js';

const ROUTE_ICONS = {
  dashboard: 'grid',
  assets: 'layers',
  map: 'map',
  discovery: 'radar',
  tools: 'terminal',
  suppliers: 'truck',
  purchases: 'receipt',
  chamados: 'headset',
  agenda: 'calendar-check',
  users: 'users',
  settings: 'settings',
};

const ROUTE_ORDER = [
  'dashboard', 'assets', 'map', 'discovery', 'tools',
  'chamados', 'agenda', 'suppliers', 'purchases', 'settings', 'users',
];

function normalize(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function score(haystack, needle) {
  if (!needle) return 1;
  const text = normalize(haystack);
  const query = normalize(needle);
  const index = text.indexOf(query);
  if (index >= 0) return 120 - index + (text.startsWith(query) ? 40 : 0);
  let cursor = 0;
  let matched = 0;
  for (const char of query) {
    const found = text.indexOf(char, cursor);
    if (found < 0) return -1;
    cursor = found + 1;
    matched += 1;
  }
  return matched;
}

function go(route) {
  if (state.route === route) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    location.hash = `#/${route}`;
  }
}

function buildCommands() {
  const commands = ROUTE_ORDER
    .filter((route) => ROUTE_META[route])
    .filter((route) => route !== 'users' || isAdmin())
    .map((route) => ({
      group: 'Navegação',
      label: ROUTE_META[route].title,
      hint: ROUTE_META[route].eyebrow,
      icon: ROUTE_ICONS[route] || 'grid',
      keywords: `${route} ${ROUTE_META[route].eyebrow} ${ROUTE_META[route].title}`,
      run: () => go(route),
    }));

  commands.push(
    {
      group: 'Ações rápidas',
      label: 'Cadastrar novo ativo',
      hint: 'Inventário',
      icon: 'plus',
      keywords: 'novo ativo cadastrar inventário equipamento',
      run: () => openAssetModal(),
    },
    {
      group: 'Ações rápidas',
      label: 'Abrir novo chamado',
      hint: 'Helpdesk',
      icon: 'ticket',
      keywords: 'novo chamado helpdesk ticket suporte',
      run: () => {
        if (location.hash === '#/chamados?new=1') {
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        } else {
          location.hash = '#/chamados?new=1';
        }
      },
    },
    {
      group: 'Ações rápidas',
      label: 'Novo agendamento',
      hint: 'Agenda do dia',
      icon: 'calendar-check',
      keywords: 'novo agendamento agenda serviço planejado manutenção visita',
      run: () => {
        if (location.hash === '#/agenda?new=1') {
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        } else {
          location.hash = '#/agenda?new=1';
        }
      },
    },
    {
      group: 'Ações rápidas',
      label: 'Abrir formulário público',
      hint: 'Colaboradores',
      icon: 'external',
      keywords: 'formulário público chamado colaborador link',
      run: () => window.open('/chamado.html', '_blank', 'noopener'),
    },
    {
      group: 'Ações rápidas',
      label: 'Alternar tema claro / escuro',
      hint: 'Aparência',
      icon: 'moon',
      keywords: 'tema escuro claro aparência dark light',
      run: () => document.getElementById('theme-toggle')?.click(),
    },
    {
      group: 'Ações rápidas',
      label: 'Recolher / expandir menu lateral',
      hint: 'Layout',
      icon: 'panel',
      keywords: 'menu lateral sidebar recolher expandir layout',
      run: () => document.querySelector('[data-sidebar-toggle]')?.click(),
    },
    {
      group: 'Ações rápidas',
      label: 'Minha conta e segurança',
      hint: 'Perfil',
      icon: 'key',
      keywords: 'conta senha perfil segurança',
      run: () => openPasswordModal(),
    },
    {
      group: 'Sistema',
      label: 'Sair da central',
      hint: 'Sessão',
      icon: 'logout',
      keywords: 'sair logout encerrar sessão',
      run: () => document.getElementById('logout-btn')?.click(),
    },
  );

  return commands;
}

export function initCommandPalette() {
  if (document.getElementById('cmdk')) return;

  const overlay = document.createElement('div');
  overlay.id = 'cmdk';
  overlay.className = 'cmdk-overlay hidden';
  overlay.innerHTML = `
    <div class="cmdk" role="dialog" aria-modal="true" aria-label="Paleta de comandos">
      <div class="cmdk-search">
        ${icon('search', 'cmdk-search-icon')}
        <input id="cmdk-input" type="text" placeholder="Buscar páginas, ações..." autocomplete="off" spellcheck="false" aria-label="Buscar comandos">
        <kbd>Esc</kbd>
      </div>
      <div class="cmdk-list" id="cmdk-list" role="listbox"></div>
      <div class="cmdk-foot">
        <span><kbd>↑</kbd><kbd>↓</kbd> navegar</span>
        <span><kbd>↵</kbd> abrir</span>
        <span><kbd>Esc</kbd> fechar</span>
        <span class="cmdk-brand">SENTINELA</span>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const input = overlay.querySelector('#cmdk-input');
  const list = overlay.querySelector('#cmdk-list');
  let heading = '';

  let commands = [];
  let filtered = [];
  let active = 0;
  let previousFocus = null;

  const render = () => {
    heading = '';
    if (!filtered.length) {
      list.innerHTML = `<div class="cmdk-empty">${icon('search')}<strong>Nenhum comando encontrado</strong><small>Tente outro termo, como “chamado” ou “tema”.</small></div>`;
      return;
    }
    list.innerHTML = filtered.map((cmd, index) => {
      let groupHeader = '';
      if (cmd.group !== heading) {
        heading = cmd.group;
        groupHeader = `<div class="cmdk-group">${esc(cmd.group)}</div>`;
      }
      return `${groupHeader}
        <button class="cmdk-item ${index === active ? 'active' : ''}" type="button" role="option" aria-selected="${index === active}" data-index="${index}">
          <span class="cmdk-item-icon">${icon(cmd.icon)}</span>
          <span class="cmdk-item-copy"><strong>${esc(cmd.label)}</strong><small>${esc(cmd.hint || '')}</small></span>
          ${index === active ? '<span class="cmdk-enter">↵</span>' : ''}
        </button>`;
    }).join('');
    list.querySelector('.cmdk-item.active')?.scrollIntoView({ block: 'nearest' });
  };

  const filter = (query) => {
    filtered = commands
      .map((cmd) => ({
        cmd,
        score: Math.max(score(cmd.label, query), score(cmd.keywords, query) - 10),
      }))
      .filter((item) => item.score >= 0)
      .sort((a, b) => b.score - a.score)
      .map((item) => item.cmd);
    active = 0;
    render();
  };

  const open = () => {
    if (!state.me) return;
    commands = buildCommands();
    previousFocus = document.activeElement;
    overlay.classList.remove('hidden');
    document.body.classList.add('cmdk-open');
    input.value = '';
    filter('');
    requestAnimationFrame(() => input.focus());
  };

  const close = () => {
    overlay.classList.add('hidden');
    document.body.classList.remove('cmdk-open');
    try { previousFocus?.focus?.({ preventScroll: true }); } catch { /* noop */ }
  };

  const runActive = () => {
    const cmd = filtered[active];
    if (!cmd) return;
    close();
    try { cmd.run(); } catch { /* noop */ }
  };

  overlay.addEventListener('mousedown', (event) => {
    if (event.target === overlay) close();
  });
  list.addEventListener('mousemove', (event) => {
    const item = event.target.closest('.cmdk-item');
    if (!item) return;
    const index = Number(item.dataset.index);
    if (index === active) return;
    active = index;
    render();
  });
  list.addEventListener('click', (event) => {
    const item = event.target.closest('.cmdk-item');
    if (!item) return;
    active = Number(item.dataset.index);
    runActive();
  });

  input.addEventListener('input', () => filter(input.value));

  document.addEventListener('keydown', (event) => {
    const isPaletteKey = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k';
    if (isPaletteKey) {
      event.preventDefault();
      if (overlay.classList.contains('hidden')) open();
      else close();
      return;
    }
    if (overlay.classList.contains('hidden')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      active = Math.min(filtered.length - 1, active + 1);
      render();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      active = Math.max(0, active - 1);
      render();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      runActive();
    }
  });

  document.getElementById('command-btn')?.addEventListener('click', open);
  return { open, close };
}
