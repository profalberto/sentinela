/* Página: mapa vivo da rede. */

import { api } from '../api.js';
import { NetworkMap } from '../map.js';
import { openAssetDrawer } from '../components.js';
import { esc, icon, timeAgo, toast } from '../ui.js';
import { addCleanup, getTypeLabel, state } from '../state.js';

const $ = (selector, root = document) => root.querySelector(selector);

function mapStats(nodes) {
  const total = nodes.length;
  const online = nodes.filter((node) => node.online).length;
  const offline = total - online;
  const cftv = nodes.filter((node) => node.device_type === 'cftv').length;
  return `<div class="map-stat"><i></i><b>${total}</b> ativos</div>
    <div class="map-stat green"><i></i><b>${online}</b> online</div>
    <div class="map-stat red"><i></i><b>${offline}</b> offline</div>
    <div class="map-stat violet"><i></i><b>${cftv}</b> CFTV</div>`;
}

function detailsHtml(node) {
  const data = node.data || {};
  const rows = [
    ['Tipo', getTypeLabel(data.device_type)],
    ['Setor', data.sector || 'Sem setor'],
    ['Local', data.location || '—'],
    ['Responsável', data.responsible || '—'],
    ['Último contato', data.last_seen ? timeAgo(data.last_seen) : '—'],
    ['Portas', data.ports ? data.ports.split(',').join(' · ') : '—'],
  ];
  return `<div class="map-details">
    <div class="map-details-head">
      <span class="tag ${data.online ? 'tag-green' : 'tag-red'}"><span class="tag-dot"></span>${data.online ? 'Online' : 'Offline'}</span>
      <button class="icon-btn ghost" type="button" data-map-close aria-label="Fechar detalhes">${icon('close')}</button>
    </div>
    <div class="map-details-body">
      <div class="asset-cell" style="margin-bottom:4px">
        <div class="type-tile t-${esc(data.device_type || 'outro')}">${icon(deviceIconFor(data.device_type))}</div>
        <div class="asset-name" style="flex:1">
          <h3 style="font-size:14.5px">${esc(data.label || data.hostname || data.ip)}</h3>
          <span class="sub mono">${esc(data.ip || 'sem IP')}${data.mac ? ` · ${esc(data.mac)}` : ''}</span>
        </div>
      </div>
      <div class="detail-list">
        ${rows.map(([label, value]) => `<div class="detail-row"><span>${esc(label)}</span><b>${esc(value)}</b></div>`).join('')}
      </div>
      <button class="btn btn-ghost btn-block mt-16" type="button" data-map-ficha>${icon('eye')} Ver ficha completa</button>
    </div>
  </div>`;
}

function deviceIconFor(type) {
  const map = {
    desktop: 'desktop', notebook: 'laptop', celular: 'phone', tablet: 'tablet',
    cftv: 'camera', servidor: 'server', impressora: 'printer', switch: 'switch',
    roteador: 'router', nobreak: 'nobreak', outro: 'generic',
  };
  return map[type] || 'generic';
}

export async function renderNetworkMap(token) {
  const view = document.getElementById('view');
  const types = state.meta.device_types || [];
  const filters = state.mapFilters;

  view.innerHTML = `
    <div class="map-page">
      <div class="map-head">
        <div>
          <h1>Mapa da rede</h1>
          <p>Topologia viva dos dispositivos do SuperMercado Dona Novinha — online e offline.</p>
        </div>
        <div class="map-stats" id="map-stats"><div class="map-stat"><i></i>Carregando...</div></div>
      </div>

      <div class="map-shell" id="map-shell">
        <div class="map-toolbar">
          <div class="searchbox">
            ${icon('search')}
            <input id="map-search" type="search" placeholder="Localizar no mapa..." value="${esc(filters.search)}" aria-label="Buscar no mapa">
          </div>
          <div class="segmented" id="map-group-buttons" role="group" aria-label="Agrupar por">
            <button type="button" data-group="sector" class="${(filters.group || 'sector') === 'sector' ? 'active' : ''}">Setor</button>
            <button type="button" data-group="type" class="${filters.group === 'type' ? 'active' : ''}">Tipo</button>
          </div>
          <select id="map-type-filter" aria-label="Filtrar por tipo">
            <option value="">Todos os tipos</option>
            ${types.map((type) => `<option value="${esc(type)}"${type === filters.type ? ' selected' : ''}>${esc(getTypeLabel(type))}</option>`).join('')}
          </select>
          <select id="map-status-filter" aria-label="Filtrar por status">
            <option value="">Online e offline</option>
            <option value="online"${filters.status === 'online' ? ' selected' : ''}>Somente online</option>
            <option value="offline"${filters.status === 'offline' ? ' selected' : ''}>Somente offline</option>
          </select>
          <div class="grow"></div>
          <button class="icon-btn" type="button" id="map-refresh" title="Atualizar mapa" aria-label="Atualizar mapa">${icon('refresh')}</button>
          <button class="btn btn-ghost" type="button" id="map-fit">${icon('maximize')} Ajustar</button>
        </div>

        <svg id="map-svg" class="map-svg" role="img" aria-label="Mapa topológico da rede"></svg>

        <div class="map-legend">
          <span class="lg-online"><i></i>Online</span>
          <span class="lg-offline"><i></i>Offline</span>
          <span class="lg-hub"><i></i>Agrupamento</span>
          <span class="lg-gw"><i></i>Gateway</span>
        </div>

        <div class="zoom-controls">
          <button class="icon-btn" type="button" data-zoom="in" title="Aproximar" aria-label="Aproximar">${icon('zoom-in')}</button>
          <button class="icon-btn" type="button" data-zoom="out" title="Afastar" aria-label="Afastar">${icon('zoom-out')}</button>
          <button class="icon-btn" type="button" data-zoom="fit" title="Ajustar à tela" aria-label="Ajustar à tela">${icon('maximize')}</button>
        </div>

        <div id="map-details-root"></div>
      </div>
    </div>`;

  const svg = $('#map-svg');
  if (!svg) return;

  let map;
  try {
    const data = await api('/map');
    if (token !== state.viewToken) return;
    state.mapData = data;
    $('#map-stats').innerHTML = mapStats(data.nodes || []);
    map = new NetworkMap(svg, {
      onSelect(node) {
        const root = $('#map-details-root');
        if (!root) return;
        if (!node) {
          root.innerHTML = '';
          return;
        }
        root.innerHTML = detailsHtml(node);
      },
    });
    addCleanup(() => map.destroy());
    map.groupBy = filters.group === 'type' ? 'type' : 'sector';
    map.setData(data);
    map.setFilters({ type: filters.type, status: filters.status, search: filters.search });

    const detailsRoot = $('#map-details-root');
    detailsRoot?.addEventListener('click', (event) => {
      if (event.target.closest('[data-map-close]')) {
        detailsRoot.innerHTML = '';
        map.selectedId = null;
        map._updateSelection();
        return;
      }
      if (event.target.closest('[data-map-ficha]')) {
        const selected = map.nodeById.get(map.selectedId);
        if (selected?.data) openAssetDrawer(selected.data);
      }
    });

    if (state.pendingMapFocus) {
      const focusId = state.pendingMapFocus;
      state.pendingMapFocus = null;
      requestAnimationFrame(() => map.focusOnAsset(focusId));
    }
  } catch (error) {
    if (token !== state.viewToken) return;
    const shell = $('#map-shell');
    if (shell) {
      shell.innerHTML = `<div class="empty-state">
        <div class="empty-icon">${icon('alert')}</div>
        <strong>Não foi possível carregar o mapa</strong>
        <p>${esc(error.message)}</p>
        <button class="btn btn-ghost" type="button" data-retry-map>${icon('refresh')} Tentar novamente</button>
      </div>`;
      $('#map-shell [data-retry-map]')?.addEventListener('click', () => renderNetworkMap(state.viewToken));
    }
    return;
  }

  $('#map-group-buttons')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-group]');
    if (!button) return;
    const mode = button.dataset.group;
    state.mapFilters.group = mode;
    document.querySelectorAll('#map-group-buttons [data-group]').forEach((item) => item.classList.toggle('active', item === button));
    map.setGrouping(mode);
    map.setFilters({ type: state.mapFilters.type, status: state.mapFilters.status, search: state.mapFilters.search });
    $('#map-details-root').innerHTML = '';
  });

  $('#map-type-filter')?.addEventListener('change', (event) => {
    state.mapFilters.type = event.target.value;
    map.setFilters({ type: state.mapFilters.type, status: state.mapFilters.status, search: state.mapFilters.search });
  });

  $('#map-status-filter')?.addEventListener('change', (event) => {
    state.mapFilters.status = event.target.value;
    map.setFilters({ type: state.mapFilters.type, status: state.mapFilters.status, search: state.mapFilters.search });
  });

  const search = $('#map-search');
  let searchTimer;
  search?.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.mapFilters.search = search.value.trim();
      map.setFilters({ type: state.mapFilters.type, status: state.mapFilters.status, search: state.mapFilters.search });
    }, 180);
  });

  $('#map-fit')?.addEventListener('click', () => map.fitView());
  document.querySelector('.zoom-controls')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-zoom]');
    if (!button) return;
    if (button.dataset.zoom === 'in') map.zoomBy(1.2);
    else if (button.dataset.zoom === 'out') map.zoomBy(1 / 1.2);
    else map.fitView();
  });

  $('#map-refresh')?.addEventListener('click', async () => {
    const button = $('#map-refresh');
    if (!button) return;
    button.disabled = true;
    try {
      const data = await api('/map');
      state.mapData = data;
      $('#map-stats').innerHTML = mapStats(data.nodes || []);
      map.setData(data);
      map.setFilters({ type: state.mapFilters.type, status: state.mapFilters.status, search: state.mapFilters.search });
      $('#map-details-root').innerHTML = '';
    } catch (error) {
      toast('error', 'Falha ao atualizar o mapa', error.message);
    } finally {
      button.disabled = false;
    }
  });
}
