/* Página: inventário de ativos. */

import { api } from '../api.js';
import { deleteAssetsBulk, statusTag } from '../components.js';
import { deviceIcon, esc, icon, timeAgo } from '../ui.js';
import { addCleanup, getTypeLabel, isAdmin, state } from '../state.js';
import { ensureMeta } from '../services.js';

const $ = (selector, root = document) => root.querySelector(selector);
const selectedAssetIds = new Set();

function syncSelectionUi() {
  const boxes = [...document.querySelectorAll('#assets-table-container [data-select-asset]')];
  const visibleIds = boxes.map((box) => Number(box.dataset.selectAsset));
  for (const id of [...selectedAssetIds]) {
    if (!visibleIds.includes(id)) selectedAssetIds.delete(id);
  }
  boxes.forEach((box) => {
    box.checked = selectedAssetIds.has(Number(box.dataset.selectAsset));
  });
  const count = selectedAssetIds.size;
  const selectAll = document.querySelector('[data-select-all]');
  if (selectAll) {
    selectAll.checked = visibleIds.length > 0 && count === visibleIds.length;
    selectAll.indeterminate = count > 0 && count < visibleIds.length;
    selectAll.disabled = visibleIds.length === 0;
  }
  const bar = document.getElementById('bulk-bar');
  if (bar) bar.hidden = count === 0;
  const countLabel = document.getElementById('bulk-count');
  if (countLabel) countLabel.textContent = String(count);
  const deleteButton = document.querySelector('[data-bulk-delete]');
  if (deleteButton) deleteButton.disabled = count === 0;
}

function queryString() {
  const filters = state.assetFilters;
  const params = new URLSearchParams();
  if (filters.q) params.set('q', filters.q);
  if (filters.type) params.set('type', filters.type);
  if (filters.sector) params.set('sector', filters.sector);
  if (filters.status) params.set('status', filters.status);
  if (filters.online) params.set('online', filters.online);
  return params.toString();
}

function hasFilters() {
  const filters = state.assetFilters;
  return Boolean(filters.q || filters.type || filters.sector || filters.status || filters.online);
}

function assetRow(asset) {
  const type = asset.device_type || 'outro';
  const name = asset.hostname || asset.tag || asset.ip || `Ativo ${asset.id}`;
  const metaLine = [asset.tag, asset.mac].filter(Boolean).join(' · ') || 'sem identificação de rede';
  const seen = asset.online
    ? `visto ${timeAgo(asset.last_seen)}`
    : (asset.last_seen ? `desde ${timeAgo(asset.last_seen)}` : 'nunca visto');
  const selected = selectedAssetIds.has(Number(asset.id)) ? ' checked' : '';
  return `<tr>
    ${isAdmin() ? `<td class="select-col"><label class="row-check"><input type="checkbox" data-select-asset="${asset.id}" aria-label="Selecionar ${esc(name)}"${selected}></label></td>` : ''}
    <td>
      <div class="asset-cell">
        <div class="type-tile t-${esc(type)}">${icon(deviceIcon(type))}</div>
        <div class="asset-name">
          <strong title="${esc(name)}">${esc(name)}</strong>
          <small>${esc(metaLine)}</small>
        </div>
      </div>
    </td>
    <td><span class="tag tag-muted">${esc(getTypeLabel(type))}</span></td>
    <td>
      <div class="mono">${esc(asset.ip || '—')}</div>
      <div class="dim" style="font-size:9.5px">${esc(asset.mac || '')}</div>
    </td>
    <td>
      <div>${esc(asset.sector || 'Sem setor')}</div>
      <div class="dim" style="font-size:9.5px">${esc(asset.location || '')}</div>
    </td>
    <td class="hide-sm">${esc(asset.responsible || '—')}</td>
    <td>${statusTag(asset.status)}</td>
    <td>
      <span class="net-status ${asset.online ? 'online' : 'offline'}"><i></i>${asset.online ? 'Online' : 'Offline'}</span>
      <div class="dim" style="font-size:9.5px">${esc(seen)}</div>
    </td>
    <td class="actions-cell">
      <div class="row-actions">
        <button class="icon-btn ghost" type="button" data-asset-view="${asset.id}" title="Ver ficha" aria-label="Ver ficha">${icon('eye')}</button>
        <button class="icon-btn ghost" type="button" data-asset-qr="${asset.id}" title="QR code / etiqueta 8×8" aria-label="QR code e etiqueta">${icon('qr')}</button>
        <button class="icon-btn ghost" type="button" data-asset-edit="${asset.id}" title="Editar" aria-label="Editar">${icon('edit')}</button>
        ${isAdmin() ? `<button class="icon-btn ghost danger" type="button" data-asset-delete="${asset.id}" title="Excluir" aria-label="Excluir">${icon('trash')}</button>` : ''}
      </div>
    </td>
  </tr>`;
}

function tableHtml(items) {
  if (!items.length) {
    return `<div class="empty-state">
      <div class="empty-icon">${icon(hasFilters() ? 'filter' : 'layers')}</div>
      <strong>${hasFilters() ? 'Nenhum ativo com esses filtros' : 'Inventário vazio'}</strong>
      <p>${hasFilters()
        ? 'Ajuste a busca ou limpe os filtros para ver todos os dispositivos cadastrados.'
        : 'Cadastre o primeiro equipamento ou use a descoberta automática para mapear a rede.'}</p>
      ${hasFilters()
        ? `<button class="btn btn-ghost" type="button" data-clear-filters>${icon('refresh')} Limpar filtros</button>`
        : `<button class="btn btn-primary" type="button" data-new-asset>${icon('plus')} Cadastrar ativo</button>`}
    </div>`;
  }
  return `<table class="data">
    <thead>
      <tr>
        ${isAdmin() ? `<th class="select-col"><label class="row-check"><input type="checkbox" data-select-all aria-label="Selecionar todos os ativos"></label></th>` : ''}
        <th>Ativo</th>
        <th>Tipo</th>
        <th>Endereço</th>
        <th>Setor / local</th>
        <th class="hide-sm">Responsável</th>
        <th>Situação</th>
        <th>Rede</th>
        <th aria-label="Ações"></th>
      </tr>
    </thead>
    <tbody>${items.map(assetRow).join('')}</tbody>
  </table>`;
}

async function refreshTable(token) {
  const container = document.getElementById('assets-table-container');
  if (!container) return;
  selectedAssetIds.clear();
  syncSelectionUi();
  container.setAttribute('aria-busy', 'true');
  try {
    const query = queryString();
    const data = await api(`/assets${query ? `?${query}` : ''}`);
    if (token !== state.viewToken) return;
    state.assets = data.items || [];
    container.innerHTML = tableHtml(state.assets);
    syncSelectionUi();
    const count = document.getElementById('assets-count');
    if (count) count.innerHTML = `<b>${data.total}</b> ativo(s) listado(s)${hasFilters() ? ' com os filtros atuais' : ''}`;
  } catch (error) {
    if (token !== state.viewToken) return;
    container.innerHTML = `<div class="empty-state">
      <div class="empty-icon">${icon('alert')}</div>
      <strong>Falha ao carregar o inventário</strong>
      <p>${esc(error.message)}</p>
      <button class="btn btn-ghost" type="button" data-retry-assets>${icon('refresh')} Tentar novamente</button>
    </div>`;
  } finally {
    container.setAttribute('aria-busy', 'false');
  }
}

function syncControls() {
  const filters = state.assetFilters;
  const search = $('#asset-search');
  if (search && document.activeElement !== search) search.value = filters.q;
  const type = $('#filter-type');
  if (type) type.value = filters.type;
  const sector = $('#filter-sector');
  if (sector) sector.value = filters.sector;
  const status = $('#filter-status');
  if (status) status.value = filters.status;
  document.querySelectorAll('[data-online]').forEach((button) => {
    button.classList.toggle('active', button.dataset.online === filters.online);
  });
}

export async function renderAssets(token) {
  const view = document.getElementById('view');
  await ensureMeta();
  if (token !== state.viewToken) return;

  const types = state.meta.device_types || [];
  const sectors = state.meta.sectors || [];
  const statuses = state.meta.statuses || [];

  view.innerHTML = `
    <div class="page-top">
      <div>
        <h1>Inventário de ativos</h1>
        <p>Notebooks, desktops, celulares, tablets, CFTV e toda a infraestrutura de rede da loja em um único lugar.</p>
      </div>
      <div class="page-actions">
        <a class="btn btn-ghost" href="/api/assets/export.csv" download>${icon('download')} Exportar CSV</a>
        <button class="btn btn-primary" type="button" data-new-asset>${icon('plus')} Novo ativo</button>
      </div>
    </div>

    <div class="toolbar">
      <div class="searchbox">
        ${icon('search')}
        <input id="asset-search" type="search" placeholder="Buscar por nome, IP, MAC, patrimônio..." value="${esc(state.assetFilters.q)}" aria-label="Buscar ativos">
      </div>
      <select id="filter-type" aria-label="Filtrar por tipo">
        <option value="">Todos os tipos</option>
        ${types.map((type) => `<option value="${esc(type)}"${type === state.assetFilters.type ? ' selected' : ''}>${esc(getTypeLabel(type))}</option>`).join('')}
      </select>
      <select id="filter-sector" aria-label="Filtrar por setor">
        <option value="">Todos os setores</option>
        ${sectors.map((sector) => `<option value="${esc(sector)}"${sector === state.assetFilters.sector ? ' selected' : ''}>${esc(sector)}</option>`).join('')}
      </select>
      <select id="filter-status" aria-label="Filtrar por situação">
        <option value="">Todas as situações</option>
        ${statuses.map((status) => `<option value="${esc(status)}"${status === state.assetFilters.status ? ' selected' : ''}>${esc(state.meta.status_labels?.[status] || status)}</option>`).join('')}
      </select>
      <div class="segmented" id="online-filter" role="group" aria-label="Filtrar por status de rede">
        <button type="button" data-online="" class="${state.assetFilters.online === '' ? 'active' : ''}">Todos</button>
        <button type="button" data-online="1" class="${state.assetFilters.online === '1' ? 'active' : ''}">Online</button>
        <button type="button" data-online="0" class="${state.assetFilters.online === '0' ? 'active' : ''}">Offline</button>
      </div>
      <div class="toolbar-spacer"></div>
      <button class="icon-btn" type="button" data-clear-filters title="Limpar filtros" aria-label="Limpar filtros">${icon('refresh')}</button>
    </div>

    <div class="results-meta">
      <span id="assets-count">Carregando inventário...</span>
      <span>${state.dashboard ? `Visão geral: ${state.dashboard.totals.online} online · ${state.dashboard.totals.offline} offline` : 'Sincronizado com a rede'}</span>
    </div>

    ${isAdmin() ? `<div class="bulk-bar" id="bulk-bar" hidden>
      <span class="bulk-info"><b id="bulk-count">0</b> ativo(s) selecionado(s)</span>
      <div class="bulk-actions">
        <button class="btn btn-ghost btn-sm" type="button" data-bulk-clear>Limpar seleção</button>
        <button class="btn btn-danger btn-sm" type="button" data-bulk-delete>${icon('trash')} Excluir selecionados</button>
      </div>
    </div>` : ''}

    <div class="table-wrap" id="assets-table-container" aria-live="polite">
      <div class="loading-row"><span class="spinner"></span> Carregando ativos...</div>
    </div>`;

  const search = $('#asset-search');
  const debounced = (() => {
    let timer;
    return () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        state.assetFilters.q = search.value.trim();
        refreshTable(token);
      }, 280);
    };
  })();

  if (search) search.addEventListener('input', debounced);
  $('#filter-type')?.addEventListener('change', (event) => {
    state.assetFilters.type = event.target.value;
    refreshTable(token);
  });
  $('#filter-sector')?.addEventListener('change', (event) => {
    state.assetFilters.sector = event.target.value;
    refreshTable(token);
  });
  $('#filter-status')?.addEventListener('change', (event) => {
    state.assetFilters.status = event.target.value;
    refreshTable(token);
  });
  document.querySelectorAll('[data-online]').forEach((button) => {
    button.addEventListener('click', () => {
      state.assetFilters.online = button.dataset.online;
      syncControls();
      refreshTable(token);
    });
  });

  const handlePageClick = (event) => {
    if (event.target.closest('[data-clear-filters]')) {
      state.assetFilters = { q: '', type: '', sector: '', status: '', online: '' };
      syncControls();
      refreshTable(token);
      return;
    }
    if (event.target.closest('[data-retry-assets]')) {
      refreshTable(token);
      return;
    }
    if (event.target.closest('[data-bulk-clear]')) {
      selectedAssetIds.clear();
      syncSelectionUi();
      return;
    }
    if (event.target.closest('[data-bulk-delete]')) {
      const assets = (state.assets || []).filter((asset) => selectedAssetIds.has(Number(asset.id)));
      if (assets.length) deleteAssetsBulk(assets);
    }
  };
  const handlePageChange = (event) => {
    const box = event.target.closest('[data-select-asset]');
    if (box) {
      const id = Number(box.dataset.selectAsset);
      if (box.checked) selectedAssetIds.add(id);
      else selectedAssetIds.delete(id);
      syncSelectionUi();
      return;
    }
    if (event.target.closest('[data-select-all]')) {
      const checked = event.target.checked;
      document.querySelectorAll('#assets-table-container [data-select-asset]').forEach((item) => {
        const id = Number(item.dataset.selectAsset);
        if (checked) selectedAssetIds.add(id);
        else selectedAssetIds.delete(id);
      });
      syncSelectionUi();
    }
  };
  view.addEventListener('click', handlePageClick);
  view.addEventListener('change', handlePageChange);
  addCleanup(() => {
    selectedAssetIds.clear();
    view.removeEventListener('click', handlePageClick);
    view.removeEventListener('change', handlePageChange);
  });

  await refreshTable(token);
}
