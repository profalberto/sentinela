/* Utilitários de interface: ícones, formatação, modais, toasts. */

export const TYPE_ICON = {
  desktop: 'desktop',
  notebook: 'laptop',
  celular: 'phone',
  tablet: 'tablet',
  cftv: 'camera',
  servidor: 'server',
  impressora: 'printer',
  switch: 'switch',
  roteador: 'router',
  nobreak: 'nobreak',
  outro: 'generic',
};

export const TYPE_COLOR = {
  desktop: '#d90429',
  notebook: '#e11d48',
  celular: '#db2777',
  tablet: '#b45309',
  cftv: '#a16207',
  servidor: '#059669',
  impressora: '#d97706',
  switch: '#6b7280',
  roteador: '#c2410c',
  nobreak: '#be185d',
  outro: '#9ca3af',
};

export const TYPE_LABEL = {
  desktop: 'Desktop',
  notebook: 'Notebook',
  celular: 'Celular',
  tablet: 'Tablet',
  cftv: 'CFTV',
  servidor: 'Servidor',
  impressora: 'Impressora',
  switch: 'Switch',
  roteador: 'Roteador',
  nobreak: 'Nobreak',
  outro: 'Outro',
};

export const STATUS_LABEL = {
  em_uso: 'Em uso',
  estoque: 'Estoque',
  manutencao: 'Manutenção',
  baixado: 'Baixado',
};

export function icon(name, cls = '') {
  return `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

export function deviceIcon(type) {
  return TYPE_ICON[type] || 'generic';
}

export function typeLabel(type) {
  return TYPE_LABEL[type] || type || 'Outro';
}

export function statusLabel(status) {
  return STATUS_LABEL[status] || status || '—';
}

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

export function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() || '').join('') || '?';
}

export function normalizeMac(value) {
  return String(value || '').toUpperCase().replace(/[^0-9A-F]/g, '');
}

const dateFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
const timeFmt = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });

function toDate(value) {
  if (!value) return null;
  /* Datas puras (AAAA-MM-DD) são locais; new Date() as trataria como UTC
     e poderia exibir o dia anterior em fusos negativos. */
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split('-').map(Number);
    const local = new Date(year, month - 1, day);
    return Number.isNaN(local.getTime()) ? null : local;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function fmtDate(value) {
  const date = toDate(value);
  return date ? dateFmt.format(date) : '—';
}

export function fmtDateTime(value) {
  const date = toDate(value);
  return date ? dateTimeFmt.format(date) : '—';
}

export function fmtTime(value = new Date()) {
  return timeFmt.format(value);
}

export function timeAgo(value) {
  const date = toDate(value);
  if (!date) return '—';
  const seconds = Math.round((Date.now() - date.getTime()) / 1000);
  if (seconds < 45) return 'agora';
  if (seconds < 90) return 'há 1 min';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `há ${days} d`;
  return dateFmt.format(date);
}

export function todayISO() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

export function debounce(fn, wait = 260) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

export function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

/* ------------------------------------------------------------------ */
/* Toasts                                                             */
/* ------------------------------------------------------------------ */

const TOAST_ICONS = {
  success: 'check',
  error: 'alert',
  warn: 'alert',
  info: 'info',
};

export function toast(type = 'info', title = '', message = '', ms = 4200) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.setAttribute('role', type === 'error' ? 'alert' : 'status');
  node.innerHTML = `
    <div class="toast-icon">${icon(TOAST_ICONS[type] || 'info')}</div>
    <div class="toast-copy"><strong>${esc(title)}</strong>${message ? `<small>${esc(message)}</small>` : ''}</div>
    <button class="toast-close" type="button" aria-label="Fechar">${icon('close')}</button>
    <span class="toast-progress" style="animation-duration:${Math.max(1200, ms)}ms"></span>`;
  root.appendChild(node);

  let closed = false;
  const remove = () => {
    if (closed) return;
    closed = true;
    node.classList.add('removing');
    setTimeout(() => node.remove(), 240);
  };
  node.querySelector('.toast-close').addEventListener('click', remove);
  const timer = setTimeout(remove, ms);
  node.addEventListener('mouseenter', () => {
    node.classList.add('paused');
    clearTimeout(timer);
  });
  node.addEventListener('mouseleave', () => {
    node.classList.remove('paused');
    setTimeout(remove, 1400);
  });
  return remove;
}

/* ------------------------------------------------------------------ */
/* Estados de carregamento                                            */
/* ------------------------------------------------------------------ */

export function skeletonPage() {
  return `<div class="skeleton-page" aria-busy="true" aria-label="Carregando conteúdo">
    <div class="sk sk-title"></div>
    <div class="sk-row">
      <div class="sk sk-card"></div>
      <div class="sk sk-card"></div>
      <div class="sk sk-card"></div>
      <div class="sk sk-card"></div>
    </div>
    <div class="sk sk-block"></div>
    <div class="sk-row">
      <div class="sk sk-block"></div>
      <div class="sk sk-block"></div>
    </div>
  </div>`;
}

/* ------------------------------------------------------------------ */
/* SLA / datas de prazo                                               */
/* ------------------------------------------------------------------ */

const DONE_STATUSES = new Set(['resolvido', 'fechado']);

export function slaState(ticket) {
  if (!ticket) return null;
  if (DONE_STATUSES.has(ticket.status) || ticket.positioning === 'concluido') {
    return { tone: 'done', label: 'Concluído', short: 'Concluído', percent: 100, hours: 0, late: false };
  }
  if (!ticket.due_at) return null;
  const due = new Date(ticket.due_at).getTime();
  const created = new Date(ticket.created_at || Date.now()).getTime();
  if (Number.isNaN(due)) return null;
  const now = Date.now();
  const remaining = due - now;
  const hours = Math.round(remaining / 3600000);
  const total = Math.max(due - created, 1);
  const percent = Math.min(100, Math.max(0, Math.round(((now - created) / total) * 100)));
  const late = remaining < 0;

  let short;
  if (late) {
    const lateHours = Math.abs(hours);
    short = lateHours >= 24 ? `Atrasado ${Math.floor(lateHours / 24)}d` : `Atrasado ${Math.max(lateHours, 1)}h`;
  } else if (hours < 1) {
    short = 'Vence em <1h';
  } else if (hours < 24) {
    short = `Vence em ${hours}h`;
  } else {
    short = `Vence em ${Math.floor(hours / 24)}d`;
  }
  return {
    tone: late ? 'late' : hours <= 8 ? 'warn' : 'ok',
    label: late ? `Prazo de 48h excedido — ${short.replace('Atrasado ', 'há ')}` : short,
    short,
    percent,
    hours,
    late,
  };
}

/* ------------------------------------------------------------------ */
/* Área de transferência                                              */
/* ------------------------------------------------------------------ */

export async function copyText(value, label = 'Copiado') {
  const text = String(value ?? '');
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    toast('success', label, text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
      toast('success', label, text);
      return true;
    } catch {
      toast('warn', 'Não foi possível copiar', 'Selecione o texto manualmente.');
      return false;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Modais                                                             */
/* ------------------------------------------------------------------ */

const modalStack = [];

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !modalStack.length) return;
  modalStack[modalStack.length - 1]();
});

export function closeModals() {
  while (modalStack.length) modalStack.pop()();
}

export function openModal({
  title,
  subtitle = '',
  icon: iconName = 'shield',
  body = '',
  footer = '',
  size = '',
  onMount = null,
  onClose = null,
} = {}) {
  const root = document.getElementById('modal-root');
  if (!root) return null;

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal ${size}" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div class="modal-head">
        <div class="modal-head-icon">${icon(iconName)}</div>
        <div class="modal-head-copy">
          <h3 id="modal-title">${esc(title)}</h3>
          ${subtitle ? `<p>${esc(subtitle)}</p>` : ''}
        </div>
        <button class="icon-btn ghost modal-close" type="button" aria-label="Fechar">${icon('close')}</button>
      </div>
      <div class="modal-body">${body}</div>
      ${footer === false ? '' : `<div class="modal-foot">${footer}</div>`}
    </div>`;
  root.appendChild(overlay);
  document.body.style.overflow = 'hidden';

  const previousFocus = document.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    const index = modalStack.indexOf(close);
    if (index >= 0) modalStack.splice(index, 1);
    overlay.remove();
    if (!modalStack.length) document.body.style.overflow = '';
    try { previousFocus?.focus?.({ preventScroll: true }); } catch { /* noop */ }
    try { onClose?.(); } catch { /* noop */ }
  };

  overlay.querySelector('.modal-close').addEventListener('click', close);
  overlay.addEventListener('mousedown', (event) => {
    if (event.target === overlay) close();
  });
  overlay.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    const focusable = [...overlay.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )].filter((node) => node.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  modalStack.push(close);

  requestAnimationFrame(() => {
    const target = overlay.querySelector('input:not([type="hidden"]), select, textarea, button');
    target?.focus({ preventScroll: true });
  });

  if (onMount) onMount(overlay, close);
  return { el: overlay, close, modal: overlay.querySelector('.modal') };
}

export function confirmDialog({
  title = 'Confirmar ação',
  message = '',
  detail = '',
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  danger = false,
  icon: iconName = 'alert',
} = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const modal = openModal({
      title,
      subtitle: '',
      icon: iconName,
      size: 'sm',
      body: `
        <p class="muted" style="font-size:12.5px;line-height:1.65">${esc(message)}</p>
        ${detail ? `<div class="scan-note mt-16">${icon('info')}<span>${esc(detail)}</span></div>` : ''}`,
      footer: `
        <button class="btn btn-ghost" data-cancel type="button">${esc(cancelLabel)}</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-confirm type="button">${esc(confirmLabel)}</button>`,
      onMount(el) {
        el.querySelector('[data-cancel]').addEventListener('click', () => { finish(false); modal.close(); });
        el.querySelector('[data-confirm]').addEventListener('click', () => { finish(true); modal.close(); });
      },
      onClose: () => finish(false),
    });
  });
}

/* ------------------------------------------------------------------ */
/* Formulário / botões                                                */
/* ------------------------------------------------------------------ */

export function setButtonLoading(button, loading, loadingLabel = 'Aguarde...') {
  if (!button) return;
  if (loading) {
    if (!button.dataset.originalHtml) button.dataset.originalHtml = button.innerHTML;
    button.disabled = true;
    button.innerHTML = `<span class="spinner" style="width:15px;height:15px;border-width:2px"></span><span>${esc(loadingLabel)}</span>`;
  } else {
    if (button.dataset.originalHtml) {
      button.innerHTML = button.dataset.originalHtml;
      delete button.dataset.originalHtml;
    }
    button.disabled = false;
  }
}

export function formObject(form) {
  const data = Object.fromEntries(new FormData(form).entries());
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === 'string' && value.trim() === '') data[key] = null;
  }
  return data;
}

export function errorMessage(error) {
  if (!error) return 'Não foi possível concluir a operação.';
  return error.message || String(error);
}

export function emptyState({ icon: iconName = 'radar', title, message, action = '' }) {
  return `<div class="empty-state">
    <div class="empty-icon">${icon(iconName)}</div>
    <strong>${esc(title)}</strong>
    <p>${esc(message)}</p>
    ${action}
  </div>`;
}
