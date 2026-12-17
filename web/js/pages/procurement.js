/* Páginas de suprimentos: fornecedores de TI e histórico de compras. */

import { api, del, patch } from '../api.js';
import {
  confirmDialog,
  esc,
  fmtDate,
  formObject,
  icon,
  openModal,
  setButtonLoading,
  todayISO,
  toast,
} from '../ui.js';
import { state } from '../state.js';
import { ensureMeta } from '../services.js';

const $ = (selector, root = document) => root.querySelector(selector);
const moneyFmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

function money(value) {
  return moneyFmt.format(Number(value) || 0);
}

function num(value) {
  return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(Number(value) || 0);
}

function kindLabel(kind) {
  return state.meta.purchase_kind_labels?.[kind] || (kind === 'servico' ? 'Serviço' : 'Produto');
}

function supplierStatusLabel(status) {
  return state.meta.supplier_status_labels?.[status] || (status === 'inativo' ? 'Inativo' : 'Ativo');
}

function purchaseStatusLabel(status) {
  return state.meta.purchase_status_labels?.[status]
    || ({ pago: 'Pago', pendente: 'Pendente', cancelado: 'Cancelado' }[status] || status);
}

function invoiceTypeLabel(type) {
  return state.meta.invoice_type_labels?.[type]
    || ({ nfe: 'NF-e', nfse: 'NFS-e', recibo: 'Recibo', outro: 'Outro', sem_nota: 'Sem nota' }[type] || type);
}

const PURCHASE_STATUS_TONE = {
  pago: 'tag-green',
  pendente: 'tag-amber',
  cancelado: 'tag-muted',
};

const KIND_TONE = { produto: 'tag-cyan', servico: 'tag-violet' };

function statCard({ tone, iconName, value, label, foot }) {
  return `<article class="kpi ${tone}">
    <div class="kpi-top"><span class="kpi-icon">${icon(iconName)}</span></div>
    <div class="kpi-value">${esc(value)}</div>
    <div class="kpi-label">${esc(label)}</div>
    <div class="kpi-foot"><span class="dot"></span>${esc(foot)}</div>
  </article>`;
}

function pageError(view, message, retryAttr) {
  view.innerHTML = `<div class="card"><div class="empty-state">
    <div class="empty-icon">${icon('alert')}</div>
    <strong>Falha ao carregar a página</strong>
    <p>${esc(message)}</p>
    <button class="btn btn-ghost" type="button" ${retryAttr}>${icon('refresh')} Tentar novamente</button>
  </div></div>`;
}

function typeChips(types, limit = 3) {
  if (!types?.length) return '<span class="dim">—</span>';
  const shown = types.slice(0, limit);
  const extra = types.length - shown.length;
  return `<div class="chip-list">${shown.map((type) => `<span class="tag tag-muted">${esc(type)}</span>`).join('')}${extra > 0 ? `<span class="tag tag-cyan">+${extra}</span>` : ''}</div>`;
}

function supplierOptions(selected = '') {
  return (state.purchaseSuppliers || [])
    .filter((supplier) => supplier.status === 'ativo' || String(supplier.id) === String(selected))
    .map((supplier) => `<option value="${supplier.id}"${String(supplier.id) === String(selected) ? ' selected' : ''}>${esc(supplier.name)}</option>`)
    .join('');
}

/* ================================================================== */
/* Fornecedores                                                       */
/* ================================================================== */

function supplierStats(totals = {}) {
  return [
    statCard({ tone: 'tone-cyan', iconName: 'truck', value: totals.suppliers ?? 0, label: 'Fornecedores', foot: 'cadastrados na base' }),
    statCard({ tone: 'tone-green', iconName: 'check', value: totals.active ?? 0, label: 'Fornecedores ativos', foot: 'disponíveis para compra' }),
    statCard({ tone: 'tone-amber', iconName: 'lock', value: totals.inactive ?? 0, label: 'Fornecedores inativos', foot: 'fora de operação' }),
    statCard({ tone: 'tone-violet', iconName: 'tag', value: totals.product_types ?? 0, label: 'Tipos de produto', foot: 'ofertados na base' }),
  ].join('');
}

function supplierRows(items) {
  if (!items.length) {
    return `<div class="empty-state">
      <div class="empty-icon">${icon('truck')}</div>
      <strong>Nenhum fornecedor encontrado</strong>
      <p>Cadastre os fornecedores de TI e os tipos de produto ou serviço que eles oferecem.</p>
      <button class="btn btn-primary" type="button" data-supplier-new>${icon('plus')} Novo fornecedor</button>
    </div>`;
  }
  return `<table class="data">
    <thead>
      <tr>
        <th>Fornecedor</th>
        <th class="hide-sm">Contato</th>
        <th>Tipos oferecidos</th>
        <th class="hide-sm">Compras</th>
        <th>Status</th>
        <th aria-label="Ações"></th>
      </tr>
    </thead>
    <tbody>${items.map((supplier) => `
      <tr>
        <td>
          <div class="supplier-cell">
            <span class="type-tile">${icon('truck')}</span>
            <div class="asset-name">
              <strong>${esc(supplier.name)}</strong>
              <small>${esc(supplier.document || supplier.category || 'Fornecedor de TI')}</small>
            </div>
          </div>
        </td>
        <td class="hide-sm">
          <div class="contact-cell">
            ${supplier.phone ? `<span>${icon('phone')}${esc(supplier.phone)}</span>` : ''}
            ${supplier.email ? `<span>${icon('mail')}${esc(supplier.email)}</span>` : ''}
            ${!supplier.phone && !supplier.email ? '<span class="dim">sem contato</span>' : ''}
          </div>
        </td>
        <td>${typeChips(supplier.product_types, 3)}</td>
        <td class="hide-sm">
          <div class="money">${money(supplier.purchase_total)}</div>
          <div class="dim" style="font-size:10.5px">${supplier.purchase_count || 0} compra(s)</div>
        </td>
        <td><span class="tag ${supplier.status === 'ativo' ? 'tag-green' : 'tag-muted'}"><span class="tag-dot"></span>${esc(supplierStatusLabel(supplier.status))}</span></td>
        <td class="actions-cell">
          <div class="row-actions">
            <button class="icon-btn ghost" type="button" data-supplier-edit="${supplier.id}" title="Editar fornecedor" aria-label="Editar ${esc(supplier.name)}">${icon('edit')}</button>
            <button class="icon-btn ghost danger" type="button" data-supplier-delete="${supplier.id}" title="Excluir fornecedor" aria-label="Excluir ${esc(supplier.name)}">${icon('trash')}</button>
          </div>
        </td>
      </tr>`).join('')}</tbody>
  </table>`;
}

export async function renderSuppliers(token) {
  const view = document.getElementById('view');
  view.innerHTML = `<div class="loading-row"><span class="spinner"></span> Carregando fornecedores e tipos de produto...</div>`;
  await ensureMeta().catch(() => null);

  const filters = state.procurement.supplierFilters;
  let data;
  try {
    const query = new URLSearchParams();
    if (filters.q) query.set('q', filters.q);
    if (filters.status) query.set('status', filters.status);
    data = await api(`/suppliers${query.toString() ? `?${query}` : ''}`);
  } catch (error) {
    if (token !== state.viewToken) return;
    pageError(view, error.message, 'data-retry-suppliers');
    $('#view [data-retry-suppliers]')?.addEventListener('click', () => renderSuppliers(state.viewToken));
    return;
  }
  if (token !== state.viewToken) return;

  state.suppliers = data.items || [];
  const totals = data.totals || {};

  view.innerHTML = `
    <div id="suppliers-page">
      <div class="page-top">
        <div>
          <h1>Fornecedores de TI</h1>
          <p>Cadastre os parceiros que fornecem equipamentos, licenças e serviços de tecnologia, com os tipos de produto que cada um oferece.</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" type="button" data-supplier-new>${icon('plus')} Novo fornecedor</button>
        </div>
      </div>

      <div class="kpi-grid" id="suppliers-stats">${supplierStats(totals)}</div>

      <div class="toolbar">
        <div class="searchbox">
          ${icon('search')}
          <input id="supplier-search" type="search" placeholder="Buscar fornecedor, contato ou tipo..." value="${esc(filters.q)}" aria-label="Buscar fornecedores">
        </div>
        <div class="segmented" data-supplier-status-filter>
          <button type="button" data-status="" class="${!filters.status ? 'active' : ''}">Todos</button>
          <button type="button" data-status="ativo" class="${filters.status === 'ativo' ? 'active' : ''}">Ativos</button>
          <button type="button" data-status="inativo" class="${filters.status === 'inativo' ? 'active' : ''}">Inativos</button>
        </div>
        <span class="toolbar-spacer"></span>
        <span class="results-meta" id="suppliers-meta" style="margin:0"></span>
      </div>

      <div class="table-wrap" id="suppliers-table-root">${supplierRows(state.suppliers)}</div>
    </div>`;

  const page = document.getElementById('suppliers-page');
  if (!page) return;

  const updateMeta = () => {
    const meta = $('#suppliers-meta', page);
    if (meta) meta.innerHTML = `<b>${state.suppliers.length}</b> fornecedor(es) exibido(s)`;
  };
  updateMeta();

  let searchTimer = null;
  async function reload() {
    const query = new URLSearchParams();
    if (filters.q) query.set('q', filters.q);
    if (filters.status) query.set('status', filters.status);
    try {
      const fresh = await api(`/suppliers${query.toString() ? `?${query}` : ''}`);
      if (state.viewToken !== token) return;
      state.suppliers = fresh.items || [];
      const root = $('#suppliers-table-root', page);
      if (root) root.innerHTML = supplierRows(state.suppliers);
      const stats = $('#suppliers-stats', page);
      if (stats) stats.innerHTML = supplierStats(fresh.totals || {});
      updateMeta();
    } catch (error) {
      toast('error', 'Não foi possível filtrar', error.message);
    }
  }

  page.addEventListener('click', async (event) => {
    const target = event.target;
    if (target.closest('[data-supplier-new]')) {
      openSupplierModal(null, token);
      return;
    }
    const edit = target.closest('[data-supplier-edit]');
    if (edit) {
      const supplier = state.suppliers.find((item) => item.id === Number(edit.dataset.supplierEdit));
      if (supplier) openSupplierModal(supplier, token);
      return;
    }
    const remove = target.closest('[data-supplier-delete]');
    if (remove) {
      const supplier = state.suppliers.find((item) => item.id === Number(remove.dataset.supplierDelete));
      if (supplier) await deleteSupplier(supplier, token);
      return;
    }
    const statusButton = target.closest('[data-supplier-status-filter] button');
    if (statusButton) {
      filters.status = statusButton.dataset.status || '';
      page.querySelectorAll('[data-supplier-status-filter] button').forEach((button) => {
        button.classList.toggle('active', button === statusButton);
      });
      await reload();
    }
  });

  page.addEventListener('input', (event) => {
    if (event.target.id !== 'supplier-search') return;
    filters.q = event.target.value.trim();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(reload, 280);
  });
}

function openSupplierModal(supplier, token) {
  const isEdit = Boolean(supplier?.id);
  let types = [...(supplier?.product_types || [])];
  const suggestions = [...new Set([...(state.meta.product_types || []), ...types])];

  const chips = () => (types.length
    ? types.map((type) => `<span class="sector-chip">${esc(type)}<button type="button" data-type-remove="${esc(type)}" aria-label="Remover ${esc(type)}">${icon('close')}</button></span>`).join('')
    : '<span class="dim" style="font-size:11px">Nenhum tipo adicionado. Use o campo abaixo.</span>');

  const body = `
    <form id="supplier-form" class="form-grid" autocomplete="off" novalidate>
      <div id="supplier-form-error" class="form-error span-2" role="alert" hidden></div>

      <div class="form-section">${icon('truck')} Identificação</div>
      <label class="field"><span>Nome do fornecedor</span>
        <input name="name" value="${esc(supplier?.name || '')}" placeholder="Ex.: TechAmazon Informática" maxlength="120" required>
      </label>
      <label class="field"><span>CNPJ / documento</span>
        <input name="document" value="${esc(supplier?.document || '')}" placeholder="00.000.000/0000-00" maxlength="40">
      </label>
      <label class="field"><span>Categoria</span>
        <input name="category" value="${esc(supplier?.category || '')}" placeholder="Ex.: Hardware, Redes, Software" maxlength="60">
      </label>
      <label class="field"><span>Situação</span>
        <select name="status">
          <option value="ativo"${supplier?.status !== 'inativo' ? ' selected' : ''}>Ativo — disponível para compras</option>
          <option value="inativo"${supplier?.status === 'inativo' ? ' selected' : ''}>Inativo — fora de operação</option>
        </select>
      </label>

      <div class="form-section">${icon('phone')} Contato comercial</div>
      <label class="field"><span>Pessoa de contato</span>
        <input name="contact_name" value="${esc(supplier?.contact_name || '')}" placeholder="Nome do vendedor" maxlength="120">
      </label>
      <label class="field"><span>Telefone / WhatsApp</span>
        <input name="phone" value="${esc(supplier?.phone || '')}" placeholder="(92) 99999-0000" maxlength="40">
      </label>
      <label class="field"><span>E-mail</span>
        <input name="email" type="email" value="${esc(supplier?.email || '')}" placeholder="vendas@fornecedor.com" maxlength="120">
      </label>
      <label class="field"><span>Site</span>
        <input name="website" value="${esc(supplier?.website || '')}" placeholder="https://fornecedor.com" maxlength="160">
      </label>

      <div class="form-section span-2">${icon('tag')} Tipos de produto e serviço oferecidos</div>
      <div class="span-2">
        <div class="sector-chips" id="supplier-types">${chips()}</div>
        <div class="sector-add">
          <input id="supplier-type-input" list="supplier-type-suggestions" placeholder="Ex.: Notebooks, Licenças, CFTV..." maxlength="60" aria-label="Novo tipo de produto">
          <datalist id="supplier-type-suggestions">${suggestions.map((type) => `<option value="${esc(type)}"></option>`).join('')}</datalist>
          <button class="btn btn-ghost" type="button" data-type-add>${icon('plus')} Adicionar</button>
        </div>
        <p class="form-hint" style="margin:8px 0 0">Informe os itens que este fornecedor atende. Esses tipos aparecem no histórico de compras.</p>
      </div>

      <div class="form-section">${icon('info')} Observações</div>
      <label class="field span-2"><span>Notas internas</span>
        <textarea name="notes" rows="3" placeholder="Condições de pagamento, prazo de entrega, contatos alternativos..." maxlength="2000">${esc(supplier?.notes || '')}</textarea>
      </label>
    </form>`;

  openModal({
    title: isEdit ? 'Editar fornecedor' : 'Novo fornecedor de TI',
    subtitle: isEdit ? 'Atualize contatos e tipos de produto oferecidos' : 'Cadastre um parceiro de tecnologia',
    icon: isEdit ? 'edit' : 'truck',
    body,
    footer: `
      <span class="foot-info">As alterações são registradas na auditoria.</span>
      <button class="btn btn-ghost" type="button" data-cancel>Cancelar</button>
      <button class="btn btn-primary" type="submit" form="supplier-form" data-save>${icon(isEdit ? 'check' : 'plus')} ${isEdit ? 'Salvar alterações' : 'Cadastrar fornecedor'}</button>`,
    onMount(el, close) {
      const form = $('#supplier-form', el);
      const errorBox = $('#supplier-form-error', el);
      const save = $('[data-save]', el);
      const typeInput = $('#supplier-type-input', el);
      const typesBox = $('#supplier-types', el);
      $('[data-cancel]', el).addEventListener('click', close);

      const fail = (message) => {
        errorBox.textContent = message;
        errorBox.hidden = false;
        errorBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      };

      const addType = () => {
        const value = (typeInput?.value || '').trim();
        if (!value) { typeInput?.focus(); return; }
        if (!types.some((type) => type.toLowerCase() === value.toLowerCase())) {
          types.push(value.slice(0, 60));
          typesBox.innerHTML = chips();
        }
        if (typeInput) typeInput.value = '';
        typeInput?.focus();
      };

      $('[data-type-add]', el).addEventListener('click', addType);
      typeInput?.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        addType();
      });
      typesBox.addEventListener('click', (event) => {
        const remove = event.target.closest('[data-type-remove]');
        if (!remove) return;
        types = types.filter((type) => type !== remove.dataset.typeRemove);
        typesBox.innerHTML = chips();
      });

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        errorBox.hidden = true;
        const data = formObject(form);
        if (!data.name || data.name.trim().length < 2) {
          fail('Informe o nome do fornecedor.');
          return;
        }
        const payload = {
          name: data.name.trim(),
          document: data.document,
          category: data.category,
          contact_name: data.contact_name,
          phone: data.phone,
          email: data.email,
          website: data.website,
          status: data.status || 'ativo',
          product_types: types,
          notes: data.notes,
        };
        try {
          setButtonLoading(save, true, 'Salvando...');
          if (isEdit) await patch(`/suppliers/${supplier.id}`, payload);
          else await api('/suppliers', { method: 'POST', body: payload });
          close();
          toast('success', isEdit ? 'Fornecedor atualizado' : 'Fornecedor cadastrado', `${payload.name} já aparece na lista de suprimentos.`);
          await renderSuppliers(token);
        } catch (error) {
          setButtonLoading(save, false);
          fail(error.message || 'Não foi possível salvar o fornecedor.');
        }
      });
    },
  });
}

async function deleteSupplier(supplier, token) {
  const confirmed = await confirmDialog({
    title: 'Excluir fornecedor?',
    message: `O fornecedor “${supplier.name}” será removido do cadastro.`,
    detail: 'As compras já registradas permanecem no histórico, preservando valores e notas fiscais.',
    confirmLabel: 'Excluir fornecedor',
    danger: true,
    icon: 'trash',
  });
  if (!confirmed) return;
  try {
    const result = await del(`/suppliers/${supplier.id}`);
    toast(
      'success',
      'Fornecedor excluído',
      result?.purchases_preserved
        ? `${result.purchases_preserved} compra(s) mantida(s) no histórico.`
        : 'O cadastro foi removido.',
    );
    await renderSuppliers(token);
  } catch (error) {
    toast('error', 'Não foi possível excluir', error.message);
  }
}

/* ================================================================== */
/* Histórico de compras                                               */
/* ================================================================== */

function purchaseStats(totals = {}) {
  return [
    statCard({ tone: 'tone-cyan', iconName: 'money', value: money(totals.total), label: 'Total consolidado', foot: 'produtos e serviços' }),
    statCard({ tone: 'tone-violet', iconName: 'box', value: money(totals.products), label: 'Compras de produtos', foot: 'equipamentos e insumos' }),
    statCard({ tone: 'tone-green', iconName: 'activity', value: money(totals.services), label: 'Compras de serviços', foot: 'assistência e licenças' }),
    statCard({ tone: 'tone-amber', iconName: 'receipt', value: totals.invoices ?? 0, label: 'Notas fiscais', foot: `${totals.pending_count || 0} pagamento(s) pendente(s)` }),
  ].join('');
}

function purchaseRows(items) {
  if (!items.length) {
    return `<div class="empty-state">
      <div class="empty-icon">${icon('receipt')}</div>
      <strong>Nenhuma compra registrada</strong>
      <p>Registre produtos e serviços adquiridos, com valor e nota fiscal, para consolidar o histórico.</p>
      <button class="btn btn-primary" type="button" data-purchase-new>${icon('plus')} Nova compra</button>
    </div>`;
  }
  return `<table class="data">
    <thead>
      <tr>
        <th>Data</th>
        <th>Fornecedor / item</th>
        <th class="hide-sm">Tipo</th>
        <th>Nota fiscal</th>
        <th>Valor</th>
        <th class="hide-sm">Status</th>
        <th aria-label="Ações"></th>
      </tr>
    </thead>
    <tbody>${items.map((purchase) => `
      <tr>
        <td>
          <div class="money" style="font-weight:600">${esc(fmtDate(purchase.invoice_date || purchase.created_at))}</div>
          <div class="dim" style="font-size:10.5px">${purchase.payment_method ? esc(purchase.payment_method) : '—'}</div>
        </td>
        <td>
          <div class="asset-name">
            <strong>${esc(purchase.description)}</strong>
            <small>${esc(purchase.supplier_display || purchase.supplier_name || 'Fornecedor não informado')}${purchase.asset_hostname ? ` · ${esc(purchase.asset_hostname)}` : ''}</small>
          </div>
        </td>
        <td class="hide-sm"><span class="tag ${KIND_TONE[purchase.kind] || 'tag-muted'}">${esc(kindLabel(purchase.kind))}</span></td>
        <td>
          ${purchase.invoice_number
            ? `<div class="mono" style="font-size:11.5px">${esc(purchase.invoice_number)}</div><div class="dim" style="font-size:10px">${esc(invoiceTypeLabel(purchase.invoice_type))}</div>`
            : '<span class="dim">Sem nota</span>'}
        </td>
        <td><div class="money money-strong">${money(purchase.total_value)}</div><div class="dim" style="font-size:10px">${num(purchase.quantity)} × ${money(purchase.unit_value)}</div></td>
        <td class="hide-sm"><span class="tag ${PURCHASE_STATUS_TONE[purchase.status] || 'tag-muted'}"><span class="tag-dot"></span>${esc(purchaseStatusLabel(purchase.status))}</span></td>
        <td class="actions-cell">
          <div class="row-actions">
            <button class="icon-btn ghost" type="button" data-purchase-edit="${purchase.id}" title="Editar compra" aria-label="Editar ${esc(purchase.description)}">${icon('edit')}</button>
            <button class="icon-btn ghost danger" type="button" data-purchase-delete="${purchase.id}" title="Excluir compra" aria-label="Excluir ${esc(purchase.description)}">${icon('trash')}</button>
          </div>
        </td>
      </tr>`).join('')}</tbody>
  </table>`;
}

function purchaseQuery(filters) {
  const query = new URLSearchParams();
  for (const key of ['q', 'supplier', 'kind', 'status', 'from', 'to']) {
    if (filters[key]) query.set(key === 'from' ? 'date_from' : key === 'to' ? 'date_to' : key, filters[key]);
  }
  return query.toString();
}

export async function renderPurchases(token) {
  const view = document.getElementById('view');
  view.innerHTML = `<div class="loading-row"><span class="spinner"></span> Consolidando histórico de compras e notas fiscais...</div>`;
  await ensureMeta().catch(() => null);

  const filters = state.procurement.purchaseFilters;
  let data;
  try {
    data = await api(`/purchases${purchaseQuery(filters) ? `?${purchaseQuery(filters)}` : ''}`);
  } catch (error) {
    if (token !== state.viewToken) return;
    pageError(view, error.message, 'data-retry-purchases');
    $('#view [data-retry-purchases]')?.addEventListener('click', () => renderPurchases(state.viewToken));
    return;
  }
  if (token !== state.viewToken) return;

  state.purchases = data.items || [];
  state.purchaseTotals = data.totals || {};
  state.purchaseSuppliers = data.suppliers || [];

  view.innerHTML = `
    <div id="purchases-page">
      <div class="page-top">
        <div>
          <h1>Histórico de compras</h1>
          <p>Consolide produtos e serviços adquiridos, com fornecedor, valor, nota fiscal e situação de pagamento.</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" type="button" data-purchase-new>${icon('plus')} Nova compra</button>
        </div>
      </div>

      <div class="kpi-grid" id="purchases-stats">${purchaseStats(state.purchaseTotals)}</div>

      <div class="toolbar">
        <div class="searchbox">
          ${icon('search')}
          <input id="purchase-search" type="search" placeholder="Buscar item, fornecedor ou nota..." value="${esc(filters.q)}" aria-label="Buscar compras">
        </div>
        <select id="purchase-supplier-filter" aria-label="Filtrar por fornecedor">
          <option value="">Todos os fornecedores</option>
          ${supplierOptions(filters.supplier)}
        </select>
        <div class="segmented" data-purchase-kind-filter>
          <button type="button" data-kind="" class="${!filters.kind ? 'active' : ''}">Tudo</button>
          <button type="button" data-kind="produto" class="${filters.kind === 'produto' ? 'active' : ''}">Produtos</button>
          <button type="button" data-kind="servico" class="${filters.kind === 'servico' ? 'active' : ''}">Serviços</button>
        </div>
        <select id="purchase-status-filter" aria-label="Filtrar por situação">
          <option value="">Todas as situações</option>
          <option value="pago"${filters.status === 'pago' ? ' selected' : ''}>Pago</option>
          <option value="pendente"${filters.status === 'pendente' ? ' selected' : ''}>Pendente</option>
          <option value="cancelado"${filters.status === 'cancelado' ? ' selected' : ''}>Cancelado</option>
        </select>
        <div class="date-range">
          <label class="date-filter">De <input id="purchase-from" type="date" value="${esc(filters.from)}" aria-label="Data inicial"></label>
          <label class="date-filter">Até <input id="purchase-to" type="date" value="${esc(filters.to)}" aria-label="Data final"></label>
        </div>
        <span class="toolbar-spacer"></span>
        <span class="results-meta" id="purchases-meta" style="margin:0"></span>
      </div>

      <div class="table-wrap" id="purchases-table-root">${purchaseRows(state.purchases)}</div>

      <div class="purchase-summary" id="purchases-summary"></div>
    </div>`;

  const page = document.getElementById('purchases-page');
  if (!page) return;

  const updateSummary = () => {
    const totals = state.purchaseTotals || {};
    const meta = $('#purchases-meta', page);
    if (meta) meta.innerHTML = `<b>${state.purchases.length}</b> lançamento(s)`;
    const summary = $('#purchases-summary', page);
    if (!summary) return;
    summary.innerHTML = `
      <span>${icon('box')} Produtos <b>${money(totals.products)}</b></span>
      <span>${icon('activity')} Serviços <b>${money(totals.services)}</b></span>
      <span>${icon('receipt')} Notas <b>${totals.invoices || 0}</b></span>
      <span class="total">${icon('money')} Total consolidado <b>${money(totals.total)}</b></span>`;
  };
  updateSummary();

  let searchTimer = null;
  async function reload() {
    try {
      const fresh = await api(`/purchases${purchaseQuery(filters) ? `?${purchaseQuery(filters)}` : ''}`);
      if (state.viewToken !== token) return;
      state.purchases = fresh.items || [];
      state.purchaseTotals = fresh.totals || {};
      state.purchaseSuppliers = fresh.suppliers || [];
      const root = $('#purchases-table-root', page);
      if (root) root.innerHTML = purchaseRows(state.purchases);
      const stats = $('#purchases-stats', page);
      if (stats) stats.innerHTML = purchaseStats(state.purchaseTotals);
      updateSummary();
    } catch (error) {
      toast('error', 'Não foi possível filtrar', error.message);
    }
  }

  page.addEventListener('click', async (event) => {
    const target = event.target;
    if (target.closest('[data-purchase-new]')) {
      openPurchaseModal(null, token);
      return;
    }
    const edit = target.closest('[data-purchase-edit]');
    if (edit) {
      const purchase = state.purchases.find((item) => item.id === Number(edit.dataset.purchaseEdit));
      if (purchase) openPurchaseModal(purchase, token);
      return;
    }
    const remove = target.closest('[data-purchase-delete]');
    if (remove) {
      const purchase = state.purchases.find((item) => item.id === Number(remove.dataset.purchaseDelete));
      if (purchase) await deletePurchase(purchase, token);
      return;
    }
    const kindButton = target.closest('[data-purchase-kind-filter] button');
    if (kindButton) {
      filters.kind = kindButton.dataset.kind || '';
      page.querySelectorAll('[data-purchase-kind-filter] button').forEach((button) => {
        button.classList.toggle('active', button === kindButton);
      });
      await reload();
    }
  });

  page.addEventListener('input', (event) => {
    const target = event.target;
    if (target.id === 'purchase-search') {
      filters.q = target.value.trim();
    } else if (target.id === 'purchase-from') {
      filters.from = target.value;
    } else if (target.id === 'purchase-to') {
      filters.to = target.value;
    } else {
      return;
    }
    clearTimeout(searchTimer);
    searchTimer = setTimeout(reload, 300);
  });

  page.addEventListener('change', async (event) => {
    const target = event.target;
    if (target.id === 'purchase-supplier-filter') {
      filters.supplier = target.value;
    } else if (target.id === 'purchase-status-filter') {
      filters.status = target.value;
    } else {
      return;
    }
    await reload();
  });
}

function openPurchaseModal(purchase, token) {
  const isEdit = Boolean(purchase?.id);
  const body = `
    <form id="purchase-form" class="form-grid" autocomplete="off" novalidate>
      <div id="purchase-form-error" class="form-error span-2" role="alert" hidden></div>

      <div class="form-section">${icon('truck')} Fornecedor e item</div>
      <label class="field"><span>Fornecedor cadastrado</span>
        <select name="supplier_id">
          <option value="">— Fornecedor não cadastrado —</option>
          ${supplierOptions(purchase?.supplier_id)}
        </select>
      </label>
      <label class="field"><span>Nome livre do fornecedor</span>
        <input name="supplier_name" value="${esc(purchase?.supplier_name || '')}" placeholder="Opcional se o fornecedor estiver cadastrado" maxlength="120">
      </label>
      <label class="field"><span>Tipo</span>
        <select name="kind">
          <option value="produto"${purchase?.kind !== 'servico' ? ' selected' : ''}>Produto — equipamento, peça ou insumo</option>
          <option value="servico"${purchase?.kind === 'servico' ? ' selected' : ''}>Serviço — assistência, licença ou instalação</option>
        </select>
      </label>
      <label class="field"><span>Situação do pagamento</span>
        <select name="status">
          <option value="pago"${purchase?.status !== 'pendente' && purchase?.status !== 'cancelado' ? ' selected' : ''}>Pago</option>
          <option value="pendente"${purchase?.status === 'pendente' ? ' selected' : ''}>Pendente</option>
          <option value="cancelado"${purchase?.status === 'cancelado' ? ' selected' : ''}>Cancelado</option>
        </select>
      </label>
      <label class="field span-2"><span>Descrição do produto ou serviço</span>
        <input name="description" value="${esc(purchase?.description || '')}" placeholder="Ex.: 2 switches 24 portas, instalação de CFTV..." maxlength="200" required>
      </label>

      <div class="form-section">${icon('money')} Valores</div>
      <label class="field"><span>Quantidade</span>
        <input name="quantity" type="number" min="0.01" step="0.01" value="${esc(purchase?.quantity ?? 1)}" required>
      </label>
      <label class="field"><span>Valor unitário (R$)</span>
        <input name="unit_value" type="number" min="0" step="0.01" value="${esc(purchase?.unit_value ?? 0)}">
      </label>
      <label class="field"><span>Valor total (R$)</span>
        <input name="total_value" type="number" min="0" step="0.01" value="${esc(purchase?.total_value ?? 0)}">
      </label>
      <label class="field"><span>Forma de pagamento</span>
        <input name="payment_method" value="${esc(purchase?.payment_method || '')}" placeholder="Ex.: Pix, boleto, cartão corporativo" maxlength="40">
      </label>

      <div class="form-section">${icon('receipt')} Nota fiscal</div>
      <label class="field"><span>Número / chave da nota</span>
        <input name="invoice_number" value="${esc(purchase?.invoice_number || '')}" placeholder="Ex.: 000123 ou chave NFe" maxlength="60">
      </label>
      <label class="field"><span>Tipo de documento</span>
        <select name="invoice_type">
          <option value="nfe"${!purchase || purchase.invoice_type === 'nfe' ? ' selected' : ''}>NF-e — nota fiscal eletrônica</option>
          <option value="nfse"${purchase?.invoice_type === 'nfse' ? ' selected' : ''}>NFS-e — nota de serviço</option>
          <option value="recibo"${purchase?.invoice_type === 'recibo' ? ' selected' : ''}>Recibo</option>
          <option value="outro"${purchase?.invoice_type === 'outro' ? ' selected' : ''}>Outro documento</option>
          <option value="sem_nota"${purchase?.invoice_type === 'sem_nota' ? ' selected' : ''}>Sem nota fiscal</option>
        </select>
      </label>
      <label class="field"><span>Data da nota / compra</span>
        <input name="invoice_date" type="date" value="${esc(purchase?.invoice_date || todayISO())}">
      </label>
      <label class="field"><span>Ativo vinculado (opcional)</span>
        <select name="asset_id" id="purchase-asset-select">
          <option value="">— Não vincular —</option>
          ${purchase?.asset_id ? `<option value="${purchase.asset_id}" selected>${esc(purchase.asset_hostname || `Ativo #${purchase.asset_id}`)}</option>` : ''}
        </select>
      </label>

      <label class="field span-2"><span>Observações</span>
        <textarea name="notes" rows="3" placeholder="Garantia, prazo de entrega, condições negociadas..." maxlength="2000">${esc(purchase?.notes || '')}</textarea>
      </label>
    </form>`;

  openModal({
    title: isEdit ? 'Editar compra' : 'Registrar nova compra',
    subtitle: isEdit ? 'Atualize valores, nota fiscal e situação' : 'Produtos e serviços entram no mesmo histórico consolidado',
    icon: 'receipt',
    size: 'lg',
    body,
    footer: `
      <span class="foot-info">Valores em reais. O total é calculado automaticamente.</span>
      <button class="btn btn-ghost" type="button" data-cancel>Cancelar</button>
      <button class="btn btn-primary" type="submit" form="purchase-form" data-save>${icon(isEdit ? 'check' : 'plus')} ${isEdit ? 'Salvar alterações' : 'Registrar compra'}</button>`,
    onMount(el, close) {
      const form = $('#purchase-form', el);
      const errorBox = $('#purchase-form-error', el);
      const save = $('[data-save]', el);
      const quantity = form.querySelector('[name="quantity"]');
      const unit = form.querySelector('[name="unit_value"]');
      const total = form.querySelector('[name="total_value"]');
      $('[data-cancel]', el).addEventListener('click', close);

      const fail = (message) => {
        errorBox.textContent = message;
        errorBox.hidden = false;
        errorBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      };

      const recalc = () => {
        const qty = Number(quantity.value || 0);
        const value = Number(unit.value || 0);
        if (Number.isFinite(qty) && Number.isFinite(value)) {
          total.value = (Math.round(qty * value * 100) / 100).toFixed(2);
        }
      };
      if (!isEdit) recalc();
      quantity.addEventListener('input', recalc);
      unit.addEventListener('input', recalc);

      const supplierSelect = form.querySelector('[name="supplier_id"]');
      const freeName = form.querySelector('[name="supplier_name"]');
      supplierSelect.addEventListener('change', () => {
        if (supplierSelect.value) freeName.value = '';
      });

      api('/assets').then((data) => {
        const select = $('#purchase-asset-select', el);
        if (!select) return;
        const items = data.items || [];
        const current = purchase?.asset_id ? String(purchase.asset_id) : '';
        select.innerHTML = '<option value="">— Não vincular —</option>' + items.map((asset) => {
          const label = asset.hostname || asset.tag || `Ativo #${asset.id}`;
          return `<option value="${asset.id}"${String(asset.id) === current ? ' selected' : ''}>${esc(label)}</option>`;
        }).join('');
      }).catch(() => null);

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        errorBox.hidden = true;
        const data = formObject(form);
        if (!data.description || data.description.trim().length < 2) {
          fail('Descreva o produto ou serviço comprado.');
          return;
        }
        if (!(Number(data.quantity) > 0)) {
          fail('A quantidade deve ser maior que zero.');
          return;
        }
        const payload = {
          supplier_id: data.supplier_id ? Number(data.supplier_id) : null,
          supplier_name: data.supplier_name || null,
          kind: data.kind || 'produto',
          description: data.description.trim(),
          quantity: Number(data.quantity || 1),
          unit_value: Number(data.unit_value || 0),
          total_value: Number(data.total_value || 0),
          invoice_number: data.invoice_number || null,
          invoice_type: data.invoice_type || 'nfe',
          invoice_date: data.invoice_date || null,
          status: data.status || 'pago',
          payment_method: data.payment_method || null,
          asset_id: data.asset_id ? Number(data.asset_id) : null,
          notes: data.notes || null,
        };
        try {
          setButtonLoading(save, true, 'Salvando...');
          if (isEdit) await patch(`/purchases/${purchase.id}`, payload);
          else await api('/purchases', { method: 'POST', body: payload });
          close();
          toast('success', isEdit ? 'Compra atualizada' : 'Compra registrada', `${payload.description} · ${money(payload.total_value)}`);
          await renderPurchases(token);
        } catch (error) {
          setButtonLoading(save, false);
          fail(error.message || 'Não foi possível salvar a compra.');
        }
      });
    },
  });
}

async function deletePurchase(purchase, token) {
  const confirmed = await confirmDialog({
    title: 'Excluir compra?',
    message: `O lançamento “${purchase.description}” será removido do histórico.`,
    detail: 'O valor deixa de ser contabilizado nos totais de produtos, serviços e notas fiscais.',
    confirmLabel: 'Excluir compra',
    danger: true,
    icon: 'trash',
  });
  if (!confirmed) return;
  try {
    await del(`/purchases/${purchase.id}`);
    toast('success', 'Compra excluída', 'O histórico e os totais foram atualizados.');
    await renderPurchases(token);
  } catch (error) {
    toast('error', 'Não foi possível excluir', error.message);
  }
}
