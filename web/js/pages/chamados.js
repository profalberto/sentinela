/* Página de chamados (helpdesk de TI) — fila visual, SLA e atendimento. */
import { api, patch } from '../api.js';
import {
  copyText,
  esc,
  fmtDate,
  fmtDateTime,
  formObject,
  icon,
  initials as initialsOf,
  openModal,
  setButtonLoading,
  slaState,
  toast,
} from '../ui.js';
import { state } from '../state.js';
import { ensureMeta } from '../services.js';

const $ = (selector, root = document) => root.querySelector(selector);

const PRIORITY_LABEL = (v) => state.meta.ticket_priority_labels?.[v] || (v === 'urgente' ? 'Urgente' : 'Normal');
const STATUS_LABEL = (v) => state.meta.ticket_status_labels?.[v] || v;
const CATEGORY_LABEL = (v) => state.meta.ticket_category_labels?.[v] || v;
const POSITIONING_LABEL = (v) => state.meta.ticket_positioning_labels?.[v] || v;

const priorityTone = (v) => (v === 'urgente' ? 'tag-red' : 'tag-cyan');
const statusTone = (v) => ({
  aberto: 'tag-red',
  em_andamento: 'tag-amber',
  resolvido: 'tag-green',
  fechado: 'tag-muted',
}[v] || 'tag-muted');

const isDone = (t) => t.status === 'resolvido' || t.status === 'fechado';
const POSITIONINGS = ['aberto', 'em_andamento', 'em_aquisicao', 'concluido'];
const STEP_ICONS = ['inbox', 'wrench', 'cart', 'badge-check'];

/* ------------------------------------------------------------------ */
/* Peças visuais                                                      */
/* ------------------------------------------------------------------ */

function kpi({ tone, iconName, value, label, foot, alert = false }) {
  return `<article class="kpi ${tone}">
    <div class="kpi-top">
      <span class="kpi-icon">${icon(iconName)}</span>
      ${alert ? `<span class="kpi-trend"><b>atenção</b></span>` : ''}
    </div>
    <div class="kpi-value">${esc(value)}</div>
    <div class="kpi-label">${esc(label)}</div>
    <div class="kpi-foot"><span class="dot"></span>${esc(foot)}</div>
  </article>`;
}

function slaChip(t) {
  const sla = slaState(t);
  if (!sla) return '';
  const ico = sla.tone === 'done' ? 'check-circle' : sla.tone === 'late' ? 'alert' : 'timer';
  return `<span class="sla-chip ${sla.tone}" title="${esc(sla.label)}">${icon(ico)}<span>${esc(sla.short)}</span></span>`;
}

function ticketRow(t) {
  const done = isDone(t);
  const initials = initialsOf(t.requester_name);
  return `<article class="ticket-row ${t.priority === 'urgente' ? 'is-urgent' : ''} ${done ? 'is-done' : ''}"
      data-ticket-open="${t.id}" tabindex="0" role="button" aria-label="Abrir chamado ${esc(t.code)}">
    <span class="ticket-prio" aria-hidden="true"></span>
    <span class="ticket-avatar ${t.priority === 'urgente' ? 'urgent' : ''}">${esc(initials)}</span>
    <div class="ticket-main">
      <div class="ticket-badges">
        <span class="ticket-code">${esc(t.code)}</span>
        ${t.priority === 'urgente' ? `<span class="tag tag-red">${icon('zap')} Urgente</span>` : ''}
        <span class="tag ${statusTone(t.status)}"><span class="tag-dot"></span>${esc(STATUS_LABEL(t.status))}</span>
        ${t.purchase_requested ? `<span class="tag tag-violet">${icon('cart')} Compra</span>` : ''}
        ${t.category !== 'suporte' ? `<span class="tag tag-muted">${esc(CATEGORY_LABEL(t.category))}</span>` : ''}
      </div>
      <strong class="ticket-subject">${esc(t.subject)}</strong>
      <div class="ticket-meta">
        <span>${icon('user')}${esc(t.requester_name)}${t.requester_sector ? ` · ${esc(t.requester_sector)}` : ''}</span>
        <span>${icon('calendar')}${esc(fmtDate(t.created_at))}</span>
        <span class="${t.assigned_name ? '' : 'dim'}">${icon('user-check')}${esc(t.assigned_name || 'Sem responsável')}</span>
      </div>
    </div>
    <div class="ticket-side">
      ${slaChip(t)}
      <div class="ticket-actions">
        <button class="icon-btn" data-ticket-edit="${t.id}" type="button" title="Atualizar chamado" aria-label="Atualizar chamado ${esc(t.code)}">${icon('edit')}</button>
        <button class="icon-btn" data-ticket-view="${t.id}" type="button" title="Ver detalhes" aria-label="Ver detalhes do chamado ${esc(t.code)}">${icon('eye')}</button>
      </div>
    </div>
  </article>`;
}

function renderList(tickets) {
  if (!tickets.length) {
    return `<div class="empty-state ticket-empty">
      <div class="empty-icon">${icon('inbox')}</div>
      <strong>Nenhum chamado neste filtro</strong>
      <p>Ajuste os filtros ou abra um novo chamado para começar o atendimento.</p>
      <button class="btn btn-ghost" type="button" data-ticket-new-empty>${icon('plus')} Novo chamado</button>
    </div>`;
  }

  let dividerShown = false;
  return tickets.map((t) => {
    let divider = '';
    if (!dividerShown && t.priority !== 'urgente' && tickets.some((x) => x.priority === 'urgente')) {
      dividerShown = true;
      divider = '<div class="ticket-divider"><span>Demais chamados</span></div>';
    }
    return divider + ticketRow(t);
  }).join('');
}

/* ------------------------------------------------------------------ */
/* Página                                                             */
/* ------------------------------------------------------------------ */

export async function renderChamados(token) {
  const view = document.getElementById('view');
  await ensureMeta();
  const data = await api('/tickets');
  if (token !== state.viewToken) return;
  state.tickets = data.items || [];
  state.ticketCounts = data.counts || null;
  state.ticketUsers = data.users || [];

  const counts = state.ticketCounts || {};
  const tickets = sortTickets(state.tickets);
  const users = state.ticketUsers;
  const overdue = tickets.filter((t) => !isDone(t) && slaState(t)?.late).length;
  window.dispatchEvent(new CustomEvent('sentinela:tickets', { detail: { ...counts, overdue } }));

  view.innerHTML = `
    <div class="page-top ticket-page-top">
      <div>
        <span class="page-kicker"><span class="pulse-dot"></span> Helpdesk · SLA de 48 horas</span>
        <h1>Chamados de TI</h1>
        <p>Receba, priorize e resolva solicitações dos colaboradores. Acompanhe prazos e mantenha o solicitante informado.</p>
      </div>
      <div class="page-actions">
        <button class="btn btn-ghost" id="tickets-public" type="button">${icon('external')} Formulário público</button>
        <button class="btn btn-ghost" id="tickets-refresh" type="button">${icon('refresh')} Atualizar</button>
        <button class="btn btn-primary" id="ticket-new" type="button">${icon('plus')} Novo chamado</button>
      </div>
    </div>

    <div class="kpi-grid">
      ${kpi({ tone: 'tone-cyan', iconName: 'ticket', value: counts.total || 0, label: 'Total de chamados', foot: `${counts.urgente || 0} urgente(s) na fila` })}
      ${kpi({ tone: 'tone-red', iconName: 'inbox', value: counts.aberto || 0, label: 'Aguardando triagem', foot: overdue ? `${overdue} fora do prazo de 48h` : 'Todos dentro do prazo', alert: overdue > 0 })}
      ${kpi({ tone: 'tone-amber', iconName: 'wrench', value: counts.em_andamento || 0, label: 'Em atendimento', foot: `${counts.compra || 0} com compra solicitada` })}
      ${kpi({ tone: 'tone-green', iconName: 'badge-check', value: (counts.resolvido || 0) + (counts.fechado || 0), label: 'Resolvidos', foot: `${counts.fechado || 0} encerrado(s)` })}
    </div>

    <section class="card ticket-board">
      <div class="ticket-toolbar">
        <div class="ticket-search">
          ${icon('search')}
          <input id="ticket-search" type="search" placeholder="Buscar por código, solicitante, assunto..." aria-label="Buscar chamados">
        </div>
        <div class="ticket-segmented" role="tablist" aria-label="Filtrar por status">
          <button class="active" type="button" data-status="" role="tab" aria-selected="true">Todos</button>
          <button type="button" data-status="aberto" role="tab" aria-selected="false">Abertos</button>
          <button type="button" data-status="em_andamento" role="tab" aria-selected="false">Em andamento</button>
          <button type="button" data-status="resolvido" role="tab" aria-selected="false">Resolvidos</button>
        </div>
        <div class="ticket-filters">
          <select id="ticket-priority" aria-label="Filtrar por prioridade">
            <option value="">Todas as prioridades</option>
            ${state.meta.ticket_priorities.map((p) => `<option value="${esc(p)}">${esc(PRIORITY_LABEL(p))}</option>`).join('')}
          </select>
          <select id="ticket-category" aria-label="Filtrar por categoria">
            <option value="">Todas as categorias</option>
            ${state.meta.ticket_categories.map((c) => `<option value="${esc(c)}">${esc(CATEGORY_LABEL(c))}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="ticket-list-head">
        <span id="ticket-count">${tickets.length} chamado(s)</span>
        <span class="ticket-list-hint">${icon('sort')} Urgentes sempre no topo</span>
      </div>
      <div class="ticket-list" id="tickets-list">${renderList(tickets)}</div>
    </section>
  `;

  const list = $('#tickets-list', view);
  const filters = {
    q: '',
    status: '',
    priority: '',
    category: '',
  };

  const reload = async () => {
    const qs = new URLSearchParams();
    if (filters.q) qs.set('q', filters.q);
    if (filters.status) qs.set('status', filters.status);
    if (filters.priority) qs.set('priority', filters.priority);
    if (filters.category) qs.set('category', filters.category);
    list.classList.add('is-loading');
    try {
      const resp = await api(`/tickets?${qs.toString()}`);
      const items = sortTickets(resp.items || []);
      list.innerHTML = renderList(items);
      const count = $('#ticket-count', view);
      if (count) count.textContent = `${items.length} chamado(s)`;
    } catch (error) {
      toast('error', 'Não foi possível filtrar', error.message);
    } finally {
      list.classList.remove('is-loading');
    }
  };

  let searchTimer;
  $('#ticket-search', view)?.addEventListener('input', (event) => {
    filters.q = event.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(reload, 260);
  });
  $('#ticket-priority', view)?.addEventListener('change', (event) => {
    filters.priority = event.target.value;
    reload();
  });
  $('#ticket-category', view)?.addEventListener('change', (event) => {
    filters.category = event.target.value;
    reload();
  });
  view.querySelectorAll('[data-status]').forEach((button) => {
    button.addEventListener('click', () => {
      view.querySelectorAll('[data-status]').forEach((other) => {
        other.classList.toggle('active', other === button);
        other.setAttribute('aria-selected', String(other === button));
      });
      filters.status = button.dataset.status || '';
      reload();
    });
  });

  const openNew = () => openCreateModal(users);
  $('#ticket-new', view)?.addEventListener('click', openNew);
  $('#tickets-refresh', view)?.addEventListener('click', () => renderChamados(state.viewToken));
  $('#tickets-public', view)?.addEventListener('click', () => window.open('/chamado.html', '_blank', 'noopener'));

  list.addEventListener('click', (event) => {
    const editBtn = event.target.closest('[data-ticket-edit]');
    if (editBtn) {
      event.stopPropagation();
      openTicketModal(Number(editBtn.dataset.ticketEdit), true);
      return;
    }
    const newBtn = event.target.closest('[data-ticket-new-empty]');
    if (newBtn) { openNew(); return; }
    const row = event.target.closest('[data-ticket-open]');
    if (row) openTicketModal(Number(row.dataset.ticketOpen));
  });
  list.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const row = event.target.closest('[data-ticket-open]');
    if (!row) return;
    event.preventDefault();
    openTicketModal(Number(row.dataset.ticketOpen));
  });

  // Atalhos externos: abrir um chamado específico ou iniciar um novo.
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const ticketParam = params.get('ticket');
  if (ticketParam) {
    history.replaceState(null, '', '#/chamados');
    const ticketId = Number(ticketParam);
    if (Number.isInteger(ticketId) && ticketId > 0) {
      setTimeout(() => openTicketModal(ticketId), 80);
    }
    return;
  }
  if (params.get('new') === '1') {
    history.replaceState(null, '', '#/chamados');
    setTimeout(openNew, 80);
  }
}

function sortTickets(items) {
  const rank = { aberto: 0, em_andamento: 1, resolvido: 2, fechado: 3 };
  return [...items].sort((a, b) => {
    if (a.priority !== b.priority) return a.priority === 'urgente' ? -1 : 1;
    const statusDiff = (rank[a.status] ?? 9) - (rank[b.status] ?? 9);
    if (statusDiff) return statusDiff;
    return String(b.created_at || '').localeCompare(String(a.created_at || ''));
  });
}

/* ------------------------------------------------------------------ */
/* Criação                                                            */
/* ------------------------------------------------------------------ */

function openCreateModal(users = state.ticketUsers) {
  const sectors = state.meta.sectors || [];
  const body = `
    <form id="ticket-create-form" class="form-grid">
      <div class="form-section">${icon('user')} Solicitante</div>
      <label class="field"><span>Nome *</span><input name="requester_name" required maxlength="120" placeholder="Nome do colaborador"></label>
      <label class="field"><span>Setor</span>
        <select name="requester_sector">
          <option value="">Selecione o setor</option>
          ${sectors.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}
        </select>
      </label>
      <label class="field"><span>E-mail</span><input name="requester_email" type="email" maxlength="160" placeholder="voce@empresa.com"></label>
      <label class="field"><span>Telefone</span><input name="requester_phone" maxlength="40" placeholder="(92) 99999-9999"></label>

      <div class="form-section">${icon('ticket')} Chamado</div>
      <label class="field"><span>Prioridade</span>
        <select name="priority">
          ${state.meta.ticket_priorities.map((p) => `<option value="${esc(p)}">${esc(PRIORITY_LABEL(p))}</option>`).join('')}
        </select>
      </label>
      <label class="field"><span>Categoria</span>
        <select name="category">
          ${state.meta.ticket_categories.map((c) => `<option value="${esc(c)}">${esc(CATEGORY_LABEL(c))}</option>`).join('')}
        </select>
      </label>
      <label class="field full"><span>Assunto *</span><input name="subject" required maxlength="200" placeholder="Resumo do problema ou solicitação"></label>
      <label class="field full"><span>Descrição</span><textarea name="description" rows="3" maxlength="4000" placeholder="Detalhe o ocorrido, equipamento e impacto"></textarea></label>
      <label class="field"><span>Responsável</span>
        <select name="assigned_to">
          <option value="">Atribuir depois</option>
          ${users.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}
        </select>
      </label>

      <div class="form-section">${icon('cart')} Compra de equipamento</div>
      <label class="field full switch-field">
        <input type="checkbox" name="purchase_requested" id="create-purchase">
        <span>Solicitar compra de equipamento</span>
      </label>
      <label class="field full purchase-field" hidden><span>Detalhes da compra</span><textarea name="purchase_details" rows="2" maxlength="2000" placeholder="Equipamento, quantidade e justificativa"></textarea></label>
    </form>`;

  openModal({
    title: 'Novo chamado',
    subtitle: 'Registre uma solicitação em nome do colaborador',
    icon: 'ticket',
    size: 'lg',
    body,
    footer: `
      <span class="foot-info">${icon('timer')} O prazo de 48h começa na abertura.</span>
      <button class="btn btn-ghost" type="button" data-cancel>Cancelar</button>
      <button class="btn btn-primary" type="button" data-confirm>${icon('plus')} Criar chamado</button>`,
    onMount: (el, close) => {
      const form = $('#ticket-create-form', el);
      const button = $('[data-confirm]', el);
      const purchase = $('#create-purchase', el);
      const purchaseField = $('.purchase-field', el);
      purchase?.addEventListener('change', () => {
        if (purchaseField) purchaseField.hidden = !purchase.checked;
      });
      $('[data-cancel]', el).addEventListener('click', close);

      button.addEventListener('click', async () => {
        if (!form.reportValidity()) return;
        const obj = formObject(form);
        const payload = {
          requester_name: obj.requester_name,
          requester_sector: obj.requester_sector || null,
          requester_email: obj.requester_email || null,
          requester_phone: obj.requester_phone || null,
          priority: obj.priority,
          category: obj.category,
          subject: obj.subject,
          description: obj.description || null,
          purchase_requested: Boolean(obj.purchase_requested),
          purchase_details: obj.purchase_details || null,
        };
        setButtonLoading(button, true, 'Criando...');
        try {
          const ticket = await api('/tickets', { method: 'POST', body: payload });
          if (obj.assigned_to) {
            await patch(`/tickets/${ticket.id}`, { assigned_to: Number(obj.assigned_to) });
          }
          close();
          toast('success', 'Chamado criado', `${ticket.code} · ${ticket.subject}`);
          renderChamados(state.viewToken);
        } catch (error) {
          toast('error', 'Falha ao criar', error.message);
        } finally {
          setButtonLoading(button, false);
        }
      });
    },
  });
}

/* ------------------------------------------------------------------ */
/* Detalhe / atendimento                                              */
/* ------------------------------------------------------------------ */

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function stepper(active) {
  const index = Math.max(0, POSITIONINGS.indexOf(active));
  return `<ol class="ticket-stepper">
    ${POSITIONINGS.map((step, i) => `
      <li class="step ${i < index ? 'done' : ''} ${i === index ? 'current' : ''}">
        <span class="step-dot">${i < index ? icon('check') : icon(STEP_ICONS[i])}</span>
        <span class="step-label">${esc(POSITIONING_LABEL(step))}</span>
      </li>`).join('')}
  </ol>`;
}

function timelineItem(cm) {
  const who = cm.author_name
    || (cm.author_type === 'support' ? 'Equipe de TI' : cm.author_type === 'system' ? 'Sistema' : 'Solicitante');
  const tag = cm.author_type === 'support'
    ? '<span class="tag tag-cyan">Suporte</span>'
    : cm.author_type === 'system'
      ? '<span class="tag tag-muted">Sistema</span>'
      : '<span class="tag tag-muted">Solicitante</span>';
  return `<div class="tl-item ${esc(cm.author_type || 'requester')}">
    <span class="tl-avatar">${esc(initialsOf(who))}</span>
    <div class="tl-body">
      <div class="tl-meta">
        <strong>${esc(who)}</strong>${tag}
        <time>${esc(fmtDateTime(cm.created_at))}</time>
      </div>
      ${cm.message ? `<p>${esc(cm.message)}</p>` : ''}
      ${cm.attachment ? `<a class="tl-attachment" href="${esc(cm.attachment)}" target="_blank" rel="noopener">${icon('image')}<img src="${esc(cm.attachment)}" alt="Anexo do chamado" loading="lazy"></a>` : ''}
    </div>
  </div>`;
}

async function openTicketModal(id, editMode = false) {
  let ticket;
  try {
    ticket = await api(`/tickets/${id}`);
  } catch (error) {
    toast('error', 'Chamado indisponível', error.message);
    return;
  }

  const users = state.ticketUsers;
  const sla = slaState(ticket);
  const done = isDone(ticket);
  const active = done ? 'concluido' : (ticket.positioning || 'aberto');

  const quickActions = [];
  if (!done) {
    if (ticket.status === 'aberto') {
      quickActions.push(`<button class="btn btn-ghost btn-sm" type="button" data-quick="start">${icon('wrench')} Iniciar atendimento</button>`);
    }
    if (!ticket.assigned_to && state.me?.id) {
      quickActions.push(`<button class="btn btn-ghost btn-sm" type="button" data-quick="assign">${icon('user-check')} Assumir chamado</button>`);
    }
    quickActions.push(`<button class="btn btn-ghost btn-sm" type="button" data-quick="done">${icon('badge-check')} Marcar como concluído</button>`);
  }

  const body = `
    <div class="ticket-detail">
      <header class="ticket-detail-head">
        <div class="ticket-detail-title">
          <div class="ticket-code-line">
            <button class="ticket-code-btn" type="button" data-copy-code title="Copiar código">${esc(ticket.code)} ${icon('copy')}</button>
            <span class="tag ${priorityTone(ticket.priority)}">${esc(PRIORITY_LABEL(ticket.priority))}</span>
            <span class="tag ${statusTone(ticket.status)}"><span class="tag-dot"></span>${esc(STATUS_LABEL(ticket.status))}</span>
            <span class="tag tag-muted">${esc(CATEGORY_LABEL(ticket.category))}</span>
          </div>
          <h3>${esc(ticket.subject)}</h3>
          ${ticket.purchase_requested ? `<p class="ticket-purchase-note">${icon('cart')} Compra de equipamento solicitada</p>` : ''}
        </div>
        <div class="ticket-requester">
          <span class="ticket-avatar lg">${esc(initialsOf(ticket.requester_name))}</span>
          <div>
            <strong>${esc(ticket.requester_name)}</strong>
            <small>${esc([ticket.requester_sector, ticket.requester_email, ticket.requester_phone].filter(Boolean).join(' · ') || 'Sem dados de contato')}</small>
          </div>
        </div>
      </header>

      <div class="ticket-stats">
        <div class="ticket-stat"><small>Aberto em</small><strong>${esc(fmtDateTime(ticket.created_at))}</strong></div>
        <div class="ticket-stat"><small>Prazo de 48h</small><strong>${sla ? `<span class="sla-chip ${sla.tone}">${icon(sla.tone === 'done' ? 'check-circle' : sla.tone === 'late' ? 'alert' : 'timer')}${esc(sla.short)}</span>` : '—'}</strong></div>
        <div class="ticket-stat"><small>Responsável</small><strong>${esc(ticket.assigned_name || 'Não atribuído')}</strong></div>
        <div class="ticket-stat"><small>Atualizado em</small><strong>${esc(fmtDateTime(ticket.updated_at))}</strong></div>
      </div>

      ${stepper(active)}

      ${quickActions.length || !done ? `<div class="ticket-quick">${quickActions.join('')}</div>` : ''}

      <section class="ticket-section">
        <h4>${icon('list')} Descrição</h4>
        <p class="ticket-desc">${esc(ticket.description || 'Sem descrição informada.')}</p>
        ${ticket.purchase_requested && ticket.purchase_details ? `<div class="ticket-callout">${icon('cart')}<div><strong>Compra solicitada</strong><span>${esc(ticket.purchase_details)}</span></div></div>` : ''}
        ${ticket.resolution ? `<div class="ticket-callout success">${icon('check-circle')}<div><strong>Posicionamento</strong><span>${esc(ticket.resolution)}</span></div></div>` : ''}
      </section>

      <details class="ticket-editor" ${editMode ? 'open' : ''}>
        <summary>${icon('edit')} Atualizar dados do chamado</summary>
        <form id="ticket-update-form" class="form-grid">
          <label class="field"><span>Status</span>
            <select name="status">
              ${state.meta.ticket_statuses.map((s) => `<option value="${esc(s)}" ${s === ticket.status ? 'selected' : ''}>${esc(STATUS_LABEL(s))}</option>`).join('')}
            </select>
          </label>
          <label class="field"><span>Prioridade</span>
            <select name="priority">
              ${state.meta.ticket_priorities.map((p) => `<option value="${esc(p)}" ${p === ticket.priority ? 'selected' : ''}>${esc(PRIORITY_LABEL(p))}</option>`).join('')}
            </select>
          </label>
          <label class="field"><span>Categoria</span>
            <select name="category">
              ${state.meta.ticket_categories.map((c) => `<option value="${esc(c)}" ${c === ticket.category ? 'selected' : ''}>${esc(CATEGORY_LABEL(c))}</option>`).join('')}
            </select>
          </label>
          <label class="field"><span>Posicionamento (48h)</span>
            <select name="positioning">
              ${state.meta.ticket_positionings.map((p) => `<option value="${esc(p)}" ${p === active ? 'selected' : ''}>${esc(POSITIONING_LABEL(p))}</option>`).join('')}
            </select>
          </label>
          <label class="field"><span>Responsável</span>
            <select name="assigned_to">
              <option value="">Não atribuído</option>
              ${users.map((u) => `<option value="${u.id}" ${u.id === ticket.assigned_to ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}
            </select>
          </label>
          <label class="field"><span>Prazo (48h)</span><input value="${esc(ticket.due_at ? fmtDateTime(ticket.due_at) : '—')}" readonly></label>
          <label class="field full"><span>Posicionamento / observações</span>
            <textarea name="resolution" rows="3" placeholder="Descreva o andamento ou a solução aplicada">${esc(ticket.resolution || '')}</textarea>
          </label>
          <label class="field full switch-field">
            <input type="checkbox" name="purchase_requested" ${ticket.purchase_requested ? 'checked' : ''}>
            <span>Solicitação de compra de equipamento</span>
          </label>
          <label class="field full"><span>Detalhes da compra</span>
            <textarea name="purchase_details" rows="2" maxlength="2000">${esc(ticket.purchase_details || '')}</textarea>
          </label>
        </form>
      </details>

      <section class="ticket-section">
        <h4>${icon('message')} Interações</h4>
        <div class="ticket-timeline" id="ticket-timeline">
          <div class="tl-loading"><span class="spinner"></span> Carregando interações...</div>
        </div>
        <form id="support-comment-form" class="composer">
          <textarea name="message" rows="2" placeholder="Responder ao solicitante e registrar o andamento..."></textarea>
          <div class="composer-tools">
            <label class="file-btn">${icon('paperclip')} Anexar foto
              <input type="file" name="image" accept="image/*" hidden>
            </label>
            <span class="file-name" data-file-name>Nenhuma imagem anexada</span>
            <button class="btn btn-primary btn-sm" type="submit">${icon('send')} Enviar resposta</button>
          </div>
        </form>
      </section>
    </div>`;

  openModal({
    title: `Chamado ${ticket.code}`,
    subtitle: 'Atendimento, histórico e comunicação com o solicitante',
    icon: 'headset',
    size: 'xl',
    body,
    footer: `
      <span class="foot-info">${icon('shield')} Toda alteração é registrada na auditoria.</span>
      <button class="btn btn-ghost" type="button" data-cancel>Fechar</button>
      <button class="btn btn-primary" type="button" data-save>${icon('check')} Salvar alterações</button>`,
    onMount: (el, close) => {
      $('[data-cancel]', el).addEventListener('click', close);
      $('[data-copy-code]', el).addEventListener('click', () => copyText(ticket.code, 'Código copiado'));

      /* Linha do tempo */
      const timeline = $('#ticket-timeline', el);
      const loadComments = async () => {
        try {
          const resp = await api(`/tickets/${id}/comments`);
          const items = resp.items || [];
          timeline.innerHTML = items.length
            ? items.map(timelineItem).join('')
            : `<div class="tl-empty">${icon('message')}<strong>Sem interações ainda</strong><small>Envie a primeira resposta ao solicitante.</small></div>`;
        } catch (error) {
          timeline.innerHTML = `<div class="tl-empty">${icon('alert')}<strong>Não foi possível carregar</strong><small>${esc(error.message)}</small></div>`;
        }
      };
      loadComments();

      /* Composer com anexo */
      const cform = $('#support-comment-form', el);
      const fileInput = cform.querySelector('input[type=file]');
      const fileName = cform.querySelector('[data-file-name]');
      fileInput?.addEventListener('change', () => {
        const file = fileInput.files?.[0];
        if (fileName) fileName.textContent = file ? file.name : 'Nenhuma imagem anexada';
      });
      cform.addEventListener('submit', async (event) => {
        event.preventDefault();
        const data = formObject(cform);
        const submit = cform.querySelector('button[type=submit]');
        if (!data.message && !fileInput?.files?.length) {
          toast('warn', 'Escreva uma resposta', 'Ou anexe uma imagem para enviar.');
          return;
        }
        let image_base64 = null;
        if (fileInput?.files?.length) image_base64 = await fileToBase64(fileInput.files[0]);
        setButtonLoading(submit, true, 'Enviando...');
        try {
          await api(`/tickets/${id}/comments`, {
            method: 'POST',
            body: { message: data.message || null, image_base64 },
          });
          cform.reset();
          if (fileName) fileName.textContent = 'Nenhuma imagem anexada';
          toast('success', 'Resposta enviada', ticket.code);
          loadComments();
        } catch (error) {
          toast('error', 'Falha ao responder', error.message);
        } finally {
          setButtonLoading(submit, false);
        }
      });

      /* Ações rápidas */
      el.querySelectorAll('[data-quick]').forEach((button) => {
        button.addEventListener('click', async () => {
          const action = button.dataset.quick;
          const payload = action === 'start'
            ? { status: 'em_andamento', positioning: 'em_andamento' }
            : action === 'assign'
              ? { assigned_to: state.me.id }
              : { status: 'resolvido', positioning: 'concluido' };
          setButtonLoading(button, true, 'Aplicando...');
          try {
            await patch(`/tickets/${id}`, payload);
            close();
            toast('success', 'Chamado atualizado', action === 'done' ? 'Chamado concluído.' : 'Andamento registrado.');
            renderChamados(state.viewToken);
          } catch (error) {
            toast('error', 'Falha ao atualizar', error.message);
            setButtonLoading(button, false);
          }
        });
      });

      /* Salvar alterações */
      const save = $('[data-save]', el);
      save.addEventListener('click', async () => {
        const form = $('#ticket-update-form', el);
        const obj = formObject(form);
        const payload = {
          status: obj.status,
          priority: obj.priority,
          category: obj.category,
          positioning: obj.positioning,
          assigned_to: obj.assigned_to ? Number(obj.assigned_to) : null,
          resolution: obj.resolution || null,
          purchase_requested: Boolean(obj.purchase_requested),
          purchase_details: obj.purchase_details || null,
        };
        setButtonLoading(save, true, 'Salvando...');
        try {
          await patch(`/tickets/${id}`, payload);
          close();
          toast('success', 'Chamado atualizado', ticket.code);
          renderChamados(state.viewToken);
        } catch (error) {
          toast('error', 'Falha ao atualizar', error.message);
        } finally {
          setButtonLoading(save, false);
        }
      });
    },
  });
}
