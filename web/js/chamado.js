import { api } from './api.js';
import {
  copyText,
  esc,
  fmtDateTime,
  formObject,
  icon,
  initials,
  openModal,
  setButtonLoading,
  slaState,
  toast,
} from './ui.js';

const form = document.getElementById('ticket-form');
const result = document.getElementById('result');
const submitBtn = document.getElementById('submit-btn');
const sectorSelect = document.getElementById('sector-select');
const companyName = document.getElementById('company-name');
const purchaseToggle = document.getElementById('purchase-toggle');
const purchaseField = document.getElementById('purchase-details-field');

const STATUS_LABELS = {
  aberto: 'Aberto',
  em_andamento: 'Em andamento',
  resolvido: 'Resolvido',
  fechado: 'Fechado',
};
const PRIORITY_LABELS = { normal: 'Normal', urgente: 'Urgente' };
const CATEGORY_LABELS = { suporte: 'Suporte', solicitacao: 'Solicitação', compra: 'Compra' };
const POSITIONINGS = ['aberto', 'em_andamento', 'em_aquisicao', 'concluido'];
const POSITIONING_LABELS = {
  aberto: 'Chamado aberto',
  em_andamento: 'Em andamento',
  em_aquisicao: 'Em aquisição de material',
  concluido: 'Concluído',
};
const STEP_ICONS = ['inbox', 'wrench', 'cart', 'badge-check'];
const statusTone = (v) => ({
  aberto: 'tag-red',
  em_andamento: 'tag-amber',
  resolvido: 'tag-green',
  fechado: 'tag-muted',
}[v] || 'tag-muted');
const isDone = (t) => t.status === 'resolvido' || t.status === 'fechado';
const activePosition = (t) => (isDone(t) ? 'concluido' : (t.positioning || 'aberto'));

/* ------------------------------------------------------------------ */
/* Carga inicial                                                      */
/* ------------------------------------------------------------------ */

(async () => {
  try {
    const data = await api('/public/sectors');
    if (companyName && data.company_name) {
      companyName.textContent = data.company_name;
      document.title = `Abrir chamado · ${data.company_name}`;
    }
    if (sectorSelect && Array.isArray(data.sectors)) {
      data.sectors.forEach((sector) => {
        const opt = document.createElement('option');
        opt.value = sector;
        opt.textContent = sector;
        sectorSelect.appendChild(opt);
      });
    }
  } catch { /* mantém o formulário sem setores */ }
})();

purchaseToggle?.addEventListener('change', () => {
  if (purchaseField) purchaseField.hidden = !purchaseToggle.checked;
});

/* ------------------------------------------------------------------ */
/* Abertura do chamado                                                */
/* ------------------------------------------------------------------ */

function successCard(ticket) {
  return `<div class="pub-success-card">
    <span class="pub-success-icon">${icon('check-circle')}</span>
    <div class="pub-success-copy">
      <h2>Chamado aberto com sucesso</h2>
      <p>Guarde o código abaixo. A equipe de TI acompanhará o prazo de 48 horas.</p>
      <div class="pub-code-row">
        <code>${esc(ticket.code)}</code>
        <button class="win-btn tiny" type="button" data-copy="${esc(ticket.code)}">${icon('copy')} Copiar</button>
      </div>
      <div class="pub-success-actions">
        ${ticket.pdf_url ? `<a class="win-btn" href="${esc(ticket.pdf_url)}" target="_blank" rel="noopener">${icon('download')} Baixar comprovante</a>` : ''}
        <button class="win-primary" type="button" data-track="${esc(ticket.code)}">${icon('search')} Acompanhar agora</button>
        <button class="win-btn" type="button" data-new-ticket>${icon('plus')} Abrir outro</button>
      </div>
    </div>
  </div>`;
}

function bindResultActions() {
  if (!result) return;
  result.querySelectorAll('[data-copy]').forEach((button) => {
    button.addEventListener('click', () => copyText(button.dataset.copy, 'Código copiado'));
  });
  result.querySelector('[data-track]')?.addEventListener('click', (event) => {
    openLookup(event.currentTarget.dataset.track);
  });
  result.querySelector('[data-new-ticket]')?.addEventListener('click', () => {
    result.classList.add('hidden');
    result.innerHTML = '';
    form?.reset();
    if (purchaseField) purchaseField.hidden = true;
    form?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  const data = formObject(form);

  const equipment = (data.equipment || '').trim();
  const description = (data.description || '').trim();
  const fullDescription = equipment
    ? `${description}${description ? '\n\n' : ''}Equipamento / local: ${equipment}`
    : (description || null);

  const payload = {
    requester_name: data.requester_name,
    requester_email: data.requester_email || null,
    requester_phone: data.requester_phone || null,
    requester_sector: data.requester_sector || null,
    subject: data.subject,
    description: fullDescription,
    priority: data.priority || 'normal',
    category: data.category || 'suporte',
    purchase_requested: Boolean(data.purchase_requested),
    purchase_details: data.purchase_details || null,
  };

  setButtonLoading(submitBtn, true, 'Enviando...');
  try {
    const ticket = await api('/public/tickets', { method: 'POST', body: payload });
    form.reset();
    if (purchaseField) purchaseField.hidden = true;
    result.classList.remove('hidden');
    result.innerHTML = successCard(ticket);
    bindResultActions();
    result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    toast('success', 'Chamado enviado', `${ticket.code} · guarde este código`);
  } catch (error) {
    toast('error', 'Não foi possível enviar', error.message);
    result.classList.remove('hidden');
    result.innerHTML = `<div class="public-error">${icon('alert')}<span>${esc(error.message)}</span></div>`;
  } finally {
    setButtonLoading(submitBtn, false);
  }
});

/* ------------------------------------------------------------------ */
/* Consulta / acompanhamento                                          */
/* ------------------------------------------------------------------ */

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function stepper(ticket) {
  const active = activePosition(ticket);
  const index = Math.max(0, POSITIONINGS.indexOf(active));
  return `<ol class="ticket-stepper pub-stepper">
    ${POSITIONINGS.map((step, i) => `
      <li class="step ${i < index ? 'done' : ''} ${i === index ? 'current' : ''}">
        <span class="step-dot">${i < index ? icon('check') : icon(STEP_ICONS[i])}</span>
        <span class="step-label">${esc(POSITIONING_LABELS[step])}</span>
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
    <span class="tl-avatar">${esc(initials(who))}</span>
    <div class="tl-body">
      <div class="tl-meta"><strong>${esc(who)}</strong>${tag}<time>${esc(fmtDateTime(cm.created_at))}</time></div>
      ${cm.message ? `<p>${esc(cm.message)}</p>` : ''}
      ${cm.attachment ? `<a class="tl-attachment" href="${esc(cm.attachment)}" target="_blank" rel="noopener"><img src="${esc(cm.attachment)}" alt="Anexo do chamado" loading="lazy"></a>` : ''}
    </div>
  </div>`;
}

function lookupCard(ticket) {
  const sla = slaState(ticket);
  return `<article class="lookup-card" data-code="${esc(ticket.code)}">
    <header class="lookup-card-head">
      <div class="lookup-card-title">
        <span class="lookup-code">${esc(ticket.code)}</span>
        <span class="tag ${ticket.priority === 'urgente' ? 'tag-red' : 'tag-cyan'}">${esc(PRIORITY_LABELS[ticket.priority] || ticket.priority)}</span>
        <span class="tag ${statusTone(ticket.status)}"><span class="tag-dot"></span>${esc(STATUS_LABELS[ticket.status] || ticket.status)}</span>
        ${ticket.purchase_requested ? `<span class="tag tag-violet">${icon('cart')} Compra</span>` : ''}
      </div>
      <div class="lookup-card-tools">
        <button class="win-btn tiny" type="button" data-copy="${esc(ticket.code)}">${icon('copy')} Copiar</button>
        <a class="win-btn tiny" href="/api/public/tickets/${esc(ticket.code)}/pdf" target="_blank" rel="noopener">${icon('download')} PDF</a>
      </div>
    </header>

    <h3>${esc(ticket.subject)}</h3>

    <div class="lookup-facts">
      <div><small>Solicitante</small><strong>${esc(ticket.requester_name || '—')}</strong></div>
      <div><small>Setor</small><strong>${esc(ticket.requester_sector || '—')}</strong></div>
      <div><small>Aberto em</small><strong>${esc(fmtDateTime(ticket.created_at))}</strong></div>
      <div><small>Prazo de 48h</small><strong>${sla ? `<span class="sla-chip ${sla.tone}">${icon(sla.tone === 'done' ? 'check-circle' : sla.tone === 'late' ? 'alert' : 'timer')}${esc(sla.short)}</span>` : '—'}</strong></div>
    </div>

    ${stepper(ticket)}

    ${ticket.description ? `<p class="lookup-desc">${esc(ticket.description)}</p>` : ''}
    ${ticket.purchase_requested && ticket.purchase_details ? `<div class="ticket-callout">${icon('cart')}<div><strong>Compra solicitada</strong><span>${esc(ticket.purchase_details)}</span></div></div>` : ''}
    ${ticket.resolution ? `<div class="ticket-callout success">${icon('check-circle')}<div><strong>Último posicionamento</strong><span>${esc(ticket.resolution)}</span></div></div>` : ''}

    <div class="lookup-timeline" data-timeline="${esc(ticket.code)}">
      <div class="tl-loading"><span class="spinner"></span> Carregando histórico...</div>
    </div>

    <form class="comment-form" data-comment="${esc(ticket.code)}" data-author="${esc(ticket.requester_name || '')}">
      <textarea name="message" rows="2" placeholder="Adicionar uma informação ao chamado..."></textarea>
      <div class="comment-tools">
        <label class="file-btn">${icon('paperclip')} Anexar foto
          <input type="file" name="image" accept="image/*" hidden>
        </label>
        <span class="file-name" data-file-name>Nenhuma imagem anexada</span>
        <button class="win-primary small" type="submit">${icon('send')} Enviar</button>
      </div>
    </form>
  </article>`;
}

async function loadTimeline(container, code) {
  if (!container) return;
  try {
    const resp = await api(`/public/tickets/${encodeURIComponent(code)}/comments`);
    const items = resp.items || [];
    container.innerHTML = items.length
      ? items.map(timelineItem).join('')
      : `<div class="tl-empty">${icon('message')}<strong>Sem interações ainda</strong><small>Assim que o suporte responder, o histórico aparece aqui.</small></div>`;
  } catch (error) {
    container.innerHTML = `<div class="tl-empty">${icon('alert')}<strong>Não foi possível carregar</strong><small>${esc(error.message)}</small></div>`;
  }
}

function bindComments(out) {
  out.querySelectorAll('[data-copy]').forEach((button) => {
    button.addEventListener('click', () => copyText(button.dataset.copy, 'Código copiado'));
  });

  out.querySelectorAll('.comment-form').forEach((commentForm) => {
    const code = commentForm.dataset.comment;
    const author = commentForm.dataset.author || null;
    const fileInput = commentForm.querySelector('input[type=file]');
    const fileName = commentForm.querySelector('[data-file-name]');
    fileInput?.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (fileName) fileName.textContent = file ? file.name : 'Nenhuma imagem anexada';
    });

    commentForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = formObject(commentForm);
      const submit = commentForm.querySelector('button[type=submit]');
      if (!data.message && !fileInput?.files?.length) {
        toast('warn', 'Escreva uma mensagem', 'Ou anexe uma foto para enviar.');
        return;
      }
      let image_base64 = null;
      if (fileInput?.files?.length) image_base64 = await fileToBase64(fileInput.files[0]);
      setButtonLoading(submit, true, 'Enviando...');
      try {
        await api(`/public/tickets/${encodeURIComponent(code)}/comments`, {
          method: 'POST',
          body: {
            author_name: author,
            author_email: null,
            message: data.message || null,
            image_base64,
          },
        });
        commentForm.reset();
        if (fileName) fileName.textContent = 'Nenhuma imagem anexada';
        toast('success', 'Informação enviada', code);
        loadTimeline(out.querySelector(`[data-timeline="${CSS.escape(code)}"]`), code);
      } catch (error) {
        toast('error', 'Não foi possível enviar', error.message);
      } finally {
        setButtonLoading(submit, false);
      }
    });
  });
}

async function searchTickets(query) {
  const params = new URLSearchParams();
  if (query.includes('@')) params.set('email', query);
  else params.set('code', query);
  return api(`/public/tickets?${params.toString()}`);
}

function openLookup(prefill = '') {
  const body = `
    <div class="lookup-panel">
      <form id="lookup-form" class="lookup-form" novalidate>
        <div class="lookup-tabs">
          <button class="active" type="button" data-mode="code">${icon('ticket')} Código</button>
          <button type="button" data-mode="email">${icon('mail')} E-mail</button>
        </div>
        <div class="lookup-input">
          ${icon('search')}
          <input name="query" type="search" placeholder="CH-2026-00001" autocomplete="off" aria-label="Código ou e-mail do chamado">
          <button class="win-primary small" type="submit">Consultar</button>
        </div>
        <small class="lookup-hint">Informe o código do chamado ou o e-mail usado na abertura.</small>
      </form>
      <div id="lookup-result" class="lookup-result"></div>
    </div>`;

  openModal({
    title: 'Acompanhar chamado',
    subtitle: 'Consulte o andamento e converse com a equipe de TI',
    icon: 'search',
    size: 'lg',
    body,
    footer: false,
    onMount: (el) => {
      const lookupForm = el.querySelector('#lookup-form');
      const input = lookupForm.querySelector('input[name=query]');
      const out = el.querySelector('#lookup-result');
      let mode = 'code';

      lookupForm.querySelectorAll('[data-mode]').forEach((button) => {
        button.addEventListener('click', () => {
          mode = button.dataset.mode;
          lookupForm.querySelectorAll('[data-mode]').forEach((other) => other.classList.toggle('active', other === button));
          input.type = mode === 'email' ? 'email' : 'search';
          input.placeholder = mode === 'email' ? 'voce@empresa.com' : 'CH-2026-00001';
          input.focus();
        });
      });

      const run = async () => {
        const query = input.value.trim();
        if (!query) {
          toast('warn', 'Informe um dado', 'Digite o código ou o e-mail usado no chamado.');
          input.focus();
          return;
        }
        out.innerHTML = `<div class="lookup-loading"><span class="spinner"></span> Consultando chamados...</div>`;
        try {
          const resp = await searchTickets(query);
          const items = resp.items || [];
          if (!items.length) {
            out.innerHTML = `<div class="lookup-empty">${icon('search')}<strong>Nenhum chamado encontrado</strong><small>Confira o código ou o e-mail informado e tente novamente.</small></div>`;
            return;
          }
          out.innerHTML = `<div class="lookup-result-head">${items.length} chamado(s) encontrado(s)</div>
            ${items.map(lookupCard).join('')}`;
          bindComments(out);
          items.forEach((ticket) => {
            loadTimeline(out.querySelector(`[data-timeline="${CSS.escape(ticket.code)}"]`), ticket.code);
          });
        } catch (error) {
          out.innerHTML = `<div class="public-error">${icon('alert')}<span>${esc(error.message)}</span></div>`;
        }
      };

      lookupForm.addEventListener('submit', (event) => {
        event.preventDefault();
        run();
      });

      if (prefill) {
        input.value = prefill;
        if (prefill.includes('@')) {
          lookupForm.querySelector('[data-mode=email]')?.click();
        }
        run();
      } else {
        setTimeout(() => input.focus(), 80);
      }
    },
  });
}

document.querySelectorAll('[data-lookup]').forEach((button) => {
  button.addEventListener('click', () => openLookup());
});
