/* Página: Agenda do dia — agendamentos e serviços planejados. */

import { api } from '../api.js';
import {
  confirmDialog,
  emptyState,
  esc,
  fmtDateTime,
  formObject,
  icon,
  initials as initialsOf,
  openModal,
  setButtonLoading,
  toast,
  todayISO,
} from '../ui.js';
import { isAdmin, state } from '../state.js';
import { ensureMeta } from '../services.js';

const $ = (selector, root = document) => root.querySelector(selector);

const KIND_FALLBACK = {
  manutencao: 'Manutenção',
  instalacao: 'Instalação',
  vistoria: 'Vistoria',
  suporte: 'Suporte',
  entrega: 'Entrega',
  outro: 'Outro',
};
const KIND_ICON = {
  manutencao: 'wrench',
  instalacao: 'link',
  vistoria: 'eye',
  suporte: 'headset',
  entrega: 'box',
  outro: 'tag',
};
const KIND_TONE = {
  manutencao: 'tag-amber',
  instalacao: 'tag-cyan',
  vistoria: 'tag-violet',
  suporte: 'tag-cyan',
  entrega: 'tag-green',
  outro: 'tag-muted',
};
const STATUS_TONE = {
  planejado: 'tag-cyan',
  confirmado: 'tag-violet',
  em_execucao: 'tag-amber',
  concluido: 'tag-green',
  cancelado: 'tag-muted',
};
const STATUS_ICON = {
  planejado: 'clock',
  confirmado: 'check',
  em_execucao: 'activity',
  concluido: 'check-circle',
  cancelado: 'x-circle',
};
const STATUSES = ['planejado', 'confirmado', 'em_execucao', 'concluido', 'cancelado'];
const KINDS = ['manutencao', 'instalacao', 'vistoria', 'suporte', 'entrega', 'outro'];
const SLOTS = [
  { key: 'manha', label: 'Manhã', hint: 'até 12h', from: 0, to: 12 },
  { key: 'tarde', label: 'Tarde', hint: '12h às 18h', from: 12, to: 18 },
  { key: 'noite', label: 'Noite', hint: 'a partir das 18h', from: 18, to: 24 },
];

const kindLabel = (value) => state.meta.agenda_kind_labels?.[value] || KIND_FALLBACK[value] || value || 'Outro';
const statusLabel = (value) => state.meta.agenda_status_labels?.[value]
  || (value === 'em_execucao' ? 'Em execução' : value) || '—';
const priorityLabel = (value) => state.meta.agenda_priority_labels?.[value] || (value === 'urgente' ? 'Urgente' : 'Normal');

/* ------------------------------------------------------------------ */
/* Datas                                                              */
/* ------------------------------------------------------------------ */

function isoToDate(iso) {
  return new Date(`${iso}T12:00:00`);
}

function dateToISO(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isoAdd(iso, days) {
  const date = isoToDate(iso);
  date.setDate(date.getDate() + days);
  return dateToISO(date);
}

function weekStart(iso) {
  const date = isoToDate(iso);
  const offset = (date.getDay() + 6) % 7; // segunda-feira como início
  date.setDate(date.getDate() - offset);
  return dateToISO(date);
}

function longDate(iso) {
  const text = isoToDate(iso).toLocaleDateString('pt-BR', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric',
  });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function weekdayShort(iso) {
  return isoToDate(iso).toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
}

function slotOf(time) {
  const hours = Number(String(time || '00:00').slice(0, 2)) || 0;
  return SLOTS.find((slot) => hours >= slot.from && hours < slot.to) || SLOTS[0];
}

function nextAction(item) {
  if (item.status === 'planejado') return { status: 'confirmado', label: 'Confirmar', icon: 'check' };
  if (item.status === 'confirmado') return { status: 'em_execucao', label: 'Iniciar', icon: 'activity' };
  if (item.status === 'em_execucao') return { status: 'concluido', label: 'Concluir', icon: 'check-circle' };
  if (item.status === 'cancelado') return { status: 'planejado', label: 'Reabrir', icon: 'refresh' };
  return null;
}

function isDone(item) {
  return item.status === 'concluido' || item.status === 'cancelado';
}

/* ------------------------------------------------------------------ */
/* Peças visuais                                                      */
/* ------------------------------------------------------------------ */

function kpi({ tone, iconName, value, label, foot }) {
  return `<article class="kpi ${tone}">
    <div class="kpi-top"><span class="kpi-icon">${icon(iconName)}</span></div>
    <div class="kpi-value">${esc(value)}</div>
    <div class="kpi-label">${esc(label)}</div>
    <div class="kpi-foot"><span class="dot"></span>${esc(foot)}</div>
  </article>`;
}

function statusTag(status) {
  return `<span class="tag ${STATUS_TONE[status] || 'tag-muted'}">${icon(STATUS_ICON[status] || 'clock')} ${esc(statusLabel(status))}</span>`;
}

function kindTag(kind) {
  return `<span class="tag ${KIND_TONE[kind] || 'tag-muted'}">${icon(KIND_ICON[kind] || 'tag')} ${esc(kindLabel(kind))}</span>`;
}

function weekStrip() {
  const start = weekStart(state.agenda.date);
  const today = todayISO();
  const days = Array.from({ length: 7 }, (_, index) => isoAdd(start, index));
  return `<div class="agenda-week" id="agenda-week" aria-label="Semana do agendamento">
    ${days.map((iso) => {
      const date = isoToDate(iso);
      const total = state.agenda.dayCounts?.[iso] || 0;
      const classes = [
        'agenda-day',
        iso === state.agenda.date ? 'is-active' : '',
        iso === today ? 'is-today' : '',
        total ? 'has-items' : '',
      ].filter(Boolean).join(' ');
      return `<button class="${classes}" type="button" data-agenda-day="${iso}" aria-pressed="${iso === state.agenda.date}">
        <span class="agenda-day-name">${esc(weekdayShort(iso))}</span>
        <strong>${date.getDate()}</strong>
        <em>${total ? `${total} ${total === 1 ? 'serviço' : 'serviços'}` : 'livre'}</em>
      </button>`;
    }).join('')}
  </div>`;
}

function itemCard(item) {
  const action = nextAction(item);
  const pending = !isDone(item);
  return `<article class="agenda-item ${item.priority === 'urgente' ? 'is-urgent' : ''} is-${item.status}"
      data-agenda-open="${item.id}" tabindex="0" role="button" aria-label="Abrir agendamento ${esc(item.title)}">
    <div class="agenda-hour">
      <strong>${esc(item.start_time)}</strong>
      <span>${esc(item.end_time || '—')}</span>
    </div>
    <span class="agenda-spine" aria-hidden="true"><i></i></span>
    <div class="agenda-card-body">
      <div class="agenda-card-top">
        ${kindTag(item.kind)}
        ${statusTag(item.status)}
        ${item.priority === 'urgente' ? `<span class="tag tag-red">${icon('zap')} Urgente</span>` : ''}
      </div>
      <strong class="agenda-title">${esc(item.title)}</strong>
      <div class="agenda-meta">
        ${item.sector || item.location ? `<span>${icon('pin')} ${esc([item.location, item.sector].filter(Boolean).join(' · '))}</span>` : ''}
        <span class="${item.assigned_name ? '' : 'dim'}">${icon('user-check')} ${esc(item.assigned_name || 'Sem responsável')}</span>
        ${item.requester_name ? `<span>${icon('user')} ${esc(item.requester_name)}</span>` : ''}
      </div>
      ${item.notes ? `<p class="agenda-notes">${esc(item.notes)}</p>` : ''}
      <div class="agenda-card-actions">
        ${action && pending ? `<button class="btn btn-ghost btn-sm" type="button" data-agenda-id="${item.id}" data-agenda-status="${action.status}">${icon(action.icon)} ${esc(action.label)}</button>` : ''}
        <button class="icon-btn" type="button" data-agenda-id="${item.id}" data-agenda-edit title="Editar agendamento" aria-label="Editar ${esc(item.title)}">${icon('edit')}</button>
        ${isAdmin() ? `<button class="icon-btn danger" type="button" data-agenda-id="${item.id}" data-agenda-delete title="Excluir agendamento" aria-label="Excluir ${esc(item.title)}">${icon('trash')}</button>` : ''}
      </div>
    </div>
  </article>`;
}

function timeline(items) {
  if (!items.length) {
    return `<div class="agenda-empty">
      ${emptyState({
        icon: 'calendar',
        title: 'Nenhum serviço programado',
        message: 'Não há agendamentos para os filtros desta data. Programe uma manutenção, instalação ou visita.',
        action: `<button class="btn btn-primary" type="button" data-agenda-new>${icon('plus')} Novo agendamento</button>`,
      })}
    </div>`;
  }
  return SLOTS.map((slot) => {
    const slotItems = items.filter((item) => slotOf(item.start_time).key === slot.key);
    if (!slotItems.length) return '';
    return `<section class="agenda-slot" aria-label="${esc(slot.label)}">
      <header class="agenda-slot-head">
        <span>${esc(slot.label)}</span>
        <em>${esc(slot.hint)}</em>
        <b>${slotItems.length}</b>
      </header>
      <div class="agenda-slot-items">
        ${slotItems.map(itemCard).join('')}
      </div>
    </section>`;
  }).join('');
}

function sideRail(items, counts) {
  const total = counts.total || 0;
  const done = counts.concluido || 0;
  const pct = total ? Math.round((done / total) * 100) : 0;

  const team = new Map();
  for (const item of items) {
    if (item.status === 'cancelado') continue;
    const key = item.assigned_name || 'Sem responsável';
    const entry = team.get(key) || { name: key, total: 0, done: 0 };
    entry.total += 1;
    if (item.status === 'concluido') entry.done += 1;
    team.set(key, entry);
  }
  const teamRows = [...team.values()].sort((a, b) => b.total - a.total).slice(0, 5);

  const pending = items.filter((item) => !isDone(item));
  const next = pending[0] || null;

  return `<aside class="agenda-side">
    <section class="card agenda-side-card">
      <div class="card-head">
        <div class="card-title">${icon('chart')} Resumo do dia</div>
        <span class="card-sub">${done}/${total} concluído(s)</span>
      </div>
      <div class="card-body">
        <div class="agenda-progress" style="--pct:${pct}%" aria-label="${pct}% concluído"><i></i></div>
        <div class="agenda-breakdown">
          ${STATUSES.map((status) => `<div class="agenda-breakdown-row ${status === 'cancelado' ? 'is-muted' : ''}">
            <span class="tag-dot ${STATUS_TONE[status]}"></span>
            <span>${esc(statusLabel(status))}</span>
            <strong>${counts[status] || 0}</strong>
          </div>`).join('')}
        </div>
      </div>
    </section>

    <section class="card agenda-side-card">
      <div class="card-head">
        <div class="card-title">${icon('users')} Equipe no dia</div>
        <span class="card-sub">${teamRows.length} pessoa(s)</span>
      </div>
      <div class="card-body">
        ${teamRows.length ? `<div class="agenda-team">
          ${teamRows.map((row) => `<div class="agenda-team-row">
            <span class="agenda-avatar">${esc(initialsOf(row.name))}</span>
            <div><strong>${esc(row.name)}</strong><small>${row.done} de ${row.total} concluído(s)</small></div>
            <b>${row.total}</b>
          </div>`).join('')}
        </div>` : `<p class="agenda-side-empty">Nenhum responsável alocado.</p>`}
      </div>
    </section>

    <section class="card agenda-side-card agenda-next-card">
      <div class="card-head">
        <div class="card-title">${icon('timer')} A seguir</div>
      </div>
      <div class="card-body">
        ${next ? `<button class="agenda-next" type="button" data-agenda-open="${next.id}">
          <span class="agenda-next-hour">${esc(next.start_time)}</span>
          <span class="agenda-next-copy">
            <strong>${esc(next.title)}</strong>
            <small>${esc(kindLabel(next.kind))}${next.assigned_name ? ` · ${esc(next.assigned_name)}` : ''}</small>
          </span>
          ${icon('arrow-right')}
        </button>` : `<p class="agenda-side-empty">Nada pendente. Dia livre ou tudo concluído.</p>`}
      </div>
    </section>
  </aside>`;
}

function contentHtml(items, counts) {
  return `
    <div class="kpi-grid agenda-kpis">
      ${kpi({ tone: 'tone-cyan', iconName: 'calendar-check', value: counts.total || 0, label: 'Agendamentos', foot: `${counts.urgente || 0} urgente(s) no dia` })}
      ${kpi({ tone: 'tone-violet', iconName: 'check', value: counts.confirmado || 0, label: 'Confirmados', foot: 'prontos para execução' })}
      ${kpi({ tone: 'tone-amber', iconName: 'activity', value: counts.em_execucao || 0, label: 'Em execução', foot: 'serviços em andamento' })}
      ${kpi({ tone: 'tone-green', iconName: 'badge-check', value: counts.concluido || 0, label: 'Concluídos', foot: `${counts.cancelado || 0} cancelado(s)` })}
    </div>
    <div class="agenda-layout">
      <section class="card agenda-timeline">
        <div class="card-head">
          <div class="card-title">${icon('list')} Programação do dia</div>
          <span class="card-sub">${esc(longDate(state.agenda.date))}</span>
        </div>
        <div class="card-body">
          ${timeline(items)}
        </div>
      </section>
      ${sideRail(items, counts)}
    </div>`;
}

/* ------------------------------------------------------------------ */
/* Página                                                             */
/* ------------------------------------------------------------------ */

function shellHtml(date) {
  return `<div id="agenda-page">
    <div class="page-top">
      <div>
        <h1>Agenda do dia</h1>
        <p>Programe manutenções, instalações, vistorias e serviços planejados da equipe de TI.</p>
      </div>
      <div class="page-actions">
        <button class="btn btn-primary" type="button" data-agenda-new>${icon('plus')} Novo agendamento</button>
      </div>
    </div>

    <section class="card agenda-toolbar">
      <div class="agenda-datebar">
        <button class="icon-btn agenda-nav prev" type="button" data-agenda-nav="-1" title="Dia anterior" aria-label="Dia anterior">${icon('arrow-right')}</button>
        <div class="agenda-date-main">
          <input type="date" id="agenda-date" value="${esc(date)}" aria-label="Data da agenda">
          <span id="agenda-date-long">${esc(longDate(date))}</span>
        </div>
        <button class="icon-btn agenda-nav" type="button" data-agenda-nav="1" title="Próximo dia" aria-label="Próximo dia">${icon('arrow-right')}</button>
        <button class="btn btn-ghost btn-sm" type="button" data-agenda-today>${icon('calendar')} Hoje</button>
      </div>
      <div class="agenda-filters">
        <label class="agenda-filter">
          <span>Status</span>
          <select id="agenda-filter-status">
            <option value="">Todos</option>
            ${STATUSES.map((status) => `<option value="${status}"${state.agenda.filters.status === status ? ' selected' : ''}>${esc(statusLabel(status))}</option>`).join('')}
          </select>
        </label>
        <label class="agenda-filter">
          <span>Tipo</span>
          <select id="agenda-filter-kind">
            <option value="">Todos</option>
            ${KINDS.map((kind) => `<option value="${kind}"${state.agenda.filters.kind === kind ? ' selected' : ''}>${esc(kindLabel(kind))}</option>`).join('')}
          </select>
        </label>
        <label class="agenda-filter">
          <span>Responsável</span>
          <select id="agenda-filter-assigned">
            <option value="">Toda a equipe</option>
            ${state.agenda.users.map((user) => `<option value="${user.id}"${String(state.agenda.filters.assigned) === String(user.id) ? ' selected' : ''}>${esc(user.name)}</option>`).join('')}
          </select>
        </label>
      </div>
    </section>

    ${weekStrip()}

    <div id="agenda-content" class="agenda-content">
      <div class="agenda-skeleton" aria-hidden="true">
        <div class="agenda-skeleton-kpis"><i></i><i></i><i></i><i></i></div>
        <div class="agenda-skeleton-body"><i></i><i></i><i></i></div>
      </div>
    </div>
  </div>`;
}

function syncFilters() {
  const sel = $('#agenda-filter-assigned');
  if (!sel) return;
  const current = state.agenda.filters.assigned;
  sel.innerHTML = `<option value="">Toda a equipe</option>${state.agenda.users
    .map((user) => `<option value="${user.id}">${esc(user.name)}</option>`).join('')}`;
  sel.value = current ? String(current) : '';
  const dateInput = $('#agenda-date');
  if (dateInput) dateInput.value = state.agenda.date;
  const long = $('#agenda-date-long');
  if (long) long.textContent = longDate(state.agenda.date);
}

function renderWeek() {
  const current = $('#agenda-week');
  if (!current) return;
  const wrapper = document.createElement('div');
  wrapper.innerHTML = weekStrip();
  current.replaceWith(wrapper.firstElementChild);
}

function renderContent() {
  const content = $('#agenda-content');
  if (!content) return;
  content.innerHTML = contentHtml(state.agenda.items, state.agenda.counts || {});
}

async function loadDay(token) {
  const content = $('#agenda-content');
  if (!content) return;
  content.classList.add('is-loading');
  const params = new URLSearchParams({ day: state.agenda.date });
  const { status, kind, assigned } = state.agenda.filters;
  if (status) params.set('status', status);
  if (kind) params.set('kind', kind);
  if (assigned) params.set('assigned_to', assigned);
  try {
    const data = await api(`/agenda?${params.toString()}`);
    if (state.viewToken !== token) return;
    state.agenda.items = data.items || [];
    state.agenda.counts = data.counts || {};
    state.agenda.users = data.users || [];
    state.agenda.dayCounts = data.day_counts || {};
    state.agenda.date = data.date || state.agenda.date;
    syncFilters();
    renderWeek();
    renderContent();
  } catch (error) {
    if (state.viewToken !== token) return;
    content.innerHTML = `<div class="card agenda-error">
      ${emptyState({
        icon: 'alert',
        title: 'Não foi possível carregar a agenda',
        message: error.message || 'Tente novamente em instantes.',
        action: `<button class="btn btn-ghost" type="button" data-agenda-retry>${icon('refresh')} Tentar novamente</button>`,
      })}
    </div>`;
  } finally {
    content.classList.remove('is-loading');
  }
}

/* ------------------------------------------------------------------ */
/* Formulário e detalhes                                              */
/* ------------------------------------------------------------------ */

function defaultStart() {
  const now = new Date();
  const hours = Math.min(23, now.getHours() + 1);
  return `${String(hours).padStart(2, '0')}:00`;
}

function userOptions(selected) {
  return `<option value="">Sem responsável</option>${state.agenda.users
    .map((user) => `<option value="${user.id}"${Number(selected) === user.id ? ' selected' : ''}>${esc(user.name)}</option>`)
    .join('')}`;
}

function sectorList() {
  return (state.meta.sectors || []).map((sector) => `<option value="${esc(sector)}"></option>`).join('');
}

function openForm(item = null) {
  const editing = Boolean(item);
  const data = item || {
    title: '',
    kind: 'manutencao',
    status: 'planejado',
    priority: 'normal',
    scheduled_date: state.agenda.date || todayISO(),
    start_time: defaultStart(),
    end_time: '',
    sector: '',
    location: '',
    assigned_to: '',
    requester_name: '',
    notes: '',
  };

  const body = `
    <form id="agenda-form" class="form-grid" autocomplete="off">
      <div class="form-field span-2">
        <label for="agenda-title">Título / serviço *</label>
        <input id="agenda-title" name="title" maxlength="160" required value="${esc(data.title || '')}" placeholder="Ex.: Manutenção preventiva dos nobreaks">
      </div>
      <div class="form-field">
        <label for="agenda-kind">Tipo de serviço</label>
        <select id="agenda-kind" name="kind">
          ${KINDS.map((kind) => `<option value="${kind}"${data.kind === kind ? ' selected' : ''}>${esc(kindLabel(kind))}</option>`).join('')}
        </select>
      </div>
      <div class="form-field">
        <label for="agenda-priority">Prioridade</label>
        <select id="agenda-priority" name="priority">
          <option value="normal"${data.priority !== 'urgente' ? ' selected' : ''}>Normal</option>
          <option value="urgente"${data.priority === 'urgente' ? ' selected' : ''}>Urgente</option>
        </select>
      </div>
      <div class="form-field">
        <label for="agenda-status">Situação</label>
        <select id="agenda-status" name="status">
          ${STATUSES.map((status) => `<option value="${status}"${data.status === status ? ' selected' : ''}>${esc(statusLabel(status))}</option>`).join('')}
        </select>
      </div>
      <div class="form-field">
        <label for="agenda-date-input">Data *</label>
        <input id="agenda-date-input" name="scheduled_date" type="date" required value="${esc(data.scheduled_date || state.agenda.date)}">
      </div>
      <div class="form-field">
        <label for="agenda-start">Início *</label>
        <input id="agenda-start" name="start_time" type="time" required value="${esc(data.start_time || defaultStart())}">
      </div>
      <div class="form-field">
        <label for="agenda-end">Término</label>
        <input id="agenda-end" name="end_time" type="time" value="${esc(data.end_time || '')}">
      </div>
      <div class="form-field">
        <label for="agenda-sector">Setor</label>
        <input id="agenda-sector" name="sector" list="agenda-sectors" maxlength="80" value="${esc(data.sector || '')}" placeholder="Ex.: Frente de Loja">
        <datalist id="agenda-sectors">${sectorList()}</datalist>
      </div>
      <div class="form-field">
        <label for="agenda-location">Local</label>
        <input id="agenda-location" name="location" maxlength="120" value="${esc(data.location || '')}" placeholder="Ex.: Corredor dos caixas">
      </div>
      <div class="form-field">
        <label for="agenda-assigned">Responsável</label>
        <select id="agenda-assigned" name="assigned_to">${userOptions(data.assigned_to)}</select>
      </div>
      <div class="form-field">
        <label for="agenda-requester">Solicitante</label>
        <input id="agenda-requester" name="requester_name" maxlength="120" value="${esc(data.requester_name || '')}" placeholder="Quem pediu o serviço">
      </div>
      <div class="form-field span-2">
        <label for="agenda-notes">Observações</label>
        <textarea id="agenda-notes" name="notes" rows="3" maxlength="2000" placeholder="Materiais, instruções de acesso, combinados...">${esc(data.notes || '')}</textarea>
      </div>
    </form>`;

  const modal = openModal({
    title: editing ? 'Editar agendamento' : 'Novo agendamento',
    subtitle: editing ? 'Atualize os dados do serviço planejado.' : 'Programe um serviço para a equipe de TI.',
    icon: 'calendar-check',
    size: 'lg',
    body,
    footer: `
      <button class="btn btn-ghost" type="button" data-cancel>Cancelar</button>
      <button class="btn btn-primary" type="submit" form="agenda-form" data-save>${icon('check')} ${editing ? 'Salvar alterações' : 'Agendar serviço'}</button>`,
    onMount(el) {
      const form = $('#agenda-form', el);
      const save = $('[data-save]', el);
      $('[data-cancel]', el)?.addEventListener('click', () => modal.close());
      form?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const payload = formObject(form);
        payload.assigned_to = payload.assigned_to ? Number(payload.assigned_to) : null;
        if (payload.end_time && payload.end_time <= payload.start_time) {
          toast('warn', 'Horário inválido', 'O término precisa ser posterior ao início.');
          return;
        }
        setButtonLoading(save, true, 'Salvando...');
        try {
          if (editing) {
            await api(`/agenda/${item.id}`, { method: 'PATCH', body: payload });
          } else {
            await api('/agenda', { method: 'POST', body: payload });
          }
          state.agenda.date = payload.scheduled_date;
          modal.close();
          toast('success', editing ? 'Agendamento atualizado' : 'Serviço agendado', payload.title);
          await loadDay(state.viewToken);
        } catch (error) {
          toast('error', 'Falha ao salvar', error.message);
        } finally {
          setButtonLoading(save, false);
        }
      });
      setTimeout(() => $('#agenda-title', el)?.focus(), 60);
    },
  });
}

function openDetail(id) {
  const item = state.agenda.items.find((entry) => entry.id === id);
  if (!item) return;
  const action = nextAction(item);
  const pending = item.status !== 'cancelado' && item.status !== 'concluido';

  const body = `
    <div class="agenda-detail">
      <div class="agenda-detail-head">
        ${kindTag(item.kind)}
        ${statusTag(item.status)}
        ${item.priority === 'urgente' ? `<span class="tag tag-red">${icon('zap')} Urgente</span>` : ''}
      </div>
      <h3 class="agenda-detail-title">${esc(item.title)}</h3>
      <div class="agenda-detail-grid">
        <div><span>Data</span><strong>${esc(longDate(item.scheduled_date))}</strong></div>
        <div><span>Horário</span><strong>${esc(item.start_time)}${item.end_time ? ` — ${esc(item.end_time)}` : ''}</strong></div>
        <div><span>Setor</span><strong>${esc(item.sector || '—')}</strong></div>
        <div><span>Local</span><strong>${esc(item.location || '—')}</strong></div>
        <div><span>Responsável</span><strong>${esc(item.assigned_name || 'Sem responsável')}</strong></div>
        <div><span>Solicitante</span><strong>${esc(item.requester_name || '—')}</strong></div>
      </div>
      ${item.notes ? `<div class="agenda-detail-notes"><span>Observações</span><p>${esc(item.notes)}</p></div>` : ''}
      <div class="agenda-detail-foot">
        <span>Criado em ${esc(fmtDateTime(item.created_at))}</span>
        <span>Atualizado em ${esc(fmtDateTime(item.updated_at))}</span>
      </div>
    </div>`;

  const footer = `
    <button class="btn btn-ghost" type="button" data-detail-close>Fechar</button>
    ${pending ? `<button class="btn btn-ghost" type="button" data-detail-cancel>${icon('x-circle')} Cancelar serviço</button>` : ''}
    ${isAdmin() ? `<button class="btn btn-danger" type="button" data-detail-delete>${icon('trash')} Excluir</button>` : ''}
    <button class="btn btn-ghost" type="button" data-detail-edit>${icon('edit')} Editar</button>
    ${action ? `<button class="btn btn-primary" type="button" data-detail-status="${action.status}">${icon(action.icon)} ${esc(action.label)}</button>` : ''}`;

  const modal = openModal({
    title: 'Agendamento',
    subtitle: 'Detalhes do serviço planejado',
    icon: 'calendar-check',
    size: 'lg',
    body,
    footer,
    onMount(el) {
      $('[data-detail-close]', el)?.addEventListener('click', () => modal.close());
      $('[data-detail-edit]', el)?.addEventListener('click', () => {
        modal.close();
        openForm(item);
      });
      $('[data-detail-cancel]', el)?.addEventListener('click', () => {
        modal.close();
        changeStatus(item, 'cancelado');
      });
      $('[data-detail-delete]', el)?.addEventListener('click', () => {
        modal.close();
        removeItem(item);
      });
      const statusBtn = $('[data-detail-status]', el);
      statusBtn?.addEventListener('click', () => {
        modal.close();
        changeStatus(item, statusBtn.dataset.detailStatus);
      });
    },
  });
}

async function changeStatus(item, status) {
  try {
    await api(`/agenda/${item.id}`, { method: 'PATCH', body: { status } });
    toast('success', 'Agendamento atualizado', `${item.title} · ${statusLabel(status)}`);
    await loadDay(state.viewToken);
  } catch (error) {
    toast('error', 'Falha ao atualizar', error.message);
  }
}

async function removeItem(item) {
  const confirmed = await confirmDialog({
    title: 'Excluir agendamento',
    message: `Remover “${item.title}” da agenda? Esta ação não pode ser desfeita.`,
    detail: `${longDate(item.scheduled_date)} · ${item.start_time}`,
    confirmLabel: 'Excluir',
    danger: true,
    icon: 'trash',
  });
  if (!confirmed) return;
  try {
    await api(`/agenda/${item.id}`, { method: 'DELETE' });
    toast('success', 'Agendamento removido', item.title);
    await loadDay(state.viewToken);
  } catch (error) {
    toast('error', 'Falha ao excluir', error.message);
  }
}

/* ------------------------------------------------------------------ */
/* Eventos                                                            */
/* ------------------------------------------------------------------ */

function bindPage(page) {
  page.addEventListener('click', async (event) => {
    const target = event.target;

    const nav = target.closest('[data-agenda-nav]');
    if (nav) {
      state.agenda.date = isoAdd(state.agenda.date, Number(nav.dataset.agendaNav));
      await loadDay(state.viewToken);
      return;
    }
    if (target.closest('[data-agenda-today]')) {
      state.agenda.date = todayISO();
      await loadDay(state.viewToken);
      return;
    }
    if (target.closest('[data-agenda-retry]')) {
      await loadDay(state.viewToken);
      return;
    }
    if (target.closest('[data-agenda-new]')) {
      openForm();
      return;
    }
    const day = target.closest('[data-agenda-day]');
    if (day) {
      state.agenda.date = day.dataset.agendaDay;
      await loadDay(state.viewToken);
      return;
    }

    const statusBtn = target.closest('[data-agenda-status]');
    if (statusBtn) {
      event.stopPropagation();
      const item = state.agenda.items.find((entry) => entry.id === Number(statusBtn.dataset.agendaId));
      if (item) await changeStatus(item, statusBtn.dataset.agendaStatus);
      return;
    }
    const editBtn = target.closest('[data-agenda-edit]');
    if (editBtn) {
      event.stopPropagation();
      const item = state.agenda.items.find((entry) => entry.id === Number(editBtn.dataset.agendaId));
      if (item) openForm(item);
      return;
    }
    const deleteBtn = target.closest('[data-agenda-delete]');
    if (deleteBtn) {
      event.stopPropagation();
      const item = state.agenda.items.find((entry) => entry.id === Number(deleteBtn.dataset.agendaId));
      if (item) await removeItem(item);
      return;
    }
    const open = target.closest('[data-agenda-open]');
    if (open) {
      openDetail(Number(open.dataset.agendaOpen));
    }
  });

  page.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const card = event.target.closest('[data-agenda-open]');
    if (!card || event.target.closest('button')) return;
    event.preventDefault();
    openDetail(Number(card.dataset.agendaOpen));
  });

  page.addEventListener('change', (event) => {
    const target = event.target;
    if (target.id === 'agenda-date') {
      if (!target.value) {
        target.value = state.agenda.date;
        return;
      }
      state.agenda.date = target.value;
      loadDay(state.viewToken);
      return;
    }
    if (target.id === 'agenda-filter-status') {
      state.agenda.filters.status = target.value;
      loadDay(state.viewToken);
      return;
    }
    if (target.id === 'agenda-filter-kind') {
      state.agenda.filters.kind = target.value;
      loadDay(state.viewToken);
      return;
    }
    if (target.id === 'agenda-filter-assigned') {
      state.agenda.filters.assigned = target.value;
      loadDay(state.viewToken);
    }
  });
}

export async function renderAgenda(token) {
  const view = document.getElementById('view');
  if (!view) return;
  try { await ensureMeta(); } catch { /* meta opcional */ }

  state.agenda.date = state.agenda.date || todayISO();
  view.innerHTML = shellHtml(state.agenda.date);
  const page = $('#agenda-page', view);
  if (page) bindPage(page);

  // Atalho da paleta: abrir o formulário após montar a página.
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const wantsNew = params.get('new') === '1';
  if (wantsNew) history.replaceState(null, '', '#/agenda');

  await loadDay(token);
  if (wantsNew && state.viewToken === token) openForm();
}
