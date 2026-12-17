/* Página: descoberta automática de dispositivos. */

import { api } from '../api.js';
import {
  esc,
  icon,
  setButtonLoading,
  timeAgo,
  toast,
} from '../ui.js';
import {
  addCleanup,
  getTypeLabel,
  state,
} from '../state.js';
import { ensureMeta, loadDashboard } from '../services.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function scanKey(device) {
  return device.ip || device.mac || device.hostname || '';
}

function stopPolling() {
  if (state.discovery.polling) {
    clearTimeout(state.discovery.polling);
    state.discovery.polling = null;
  }
}

function scanCidrFor(item) {
  if (!item) return '';
  const prefix = Number(item.prefix || 24);
  if (prefix >= 22) return item.cidr;
  const octets = String(item.ip || '').split('.').map(Number);
  if (octets.length !== 4 || octets.some((value) => Number.isNaN(value))) return item.cidr;
  const value = octets.reduce((acc, octet) => (acc * 256) + octet, 0);
  const base = Math.floor(value / 1024) * 1024;
  const parts = [24, 16, 8, 0].map((shift) => Math.floor(base / (2 ** shift)) % 256);
  return `${parts.join('.')}/22`;
}

function cidrValue() {
  const scan = state.discovery.scan;
  if (scan?.cidr) return scan.cidr;
  if (state.discovery.defaultCidr) return state.discovery.defaultCidr;
  const primary = state.discovery.interfaces.find((item) => item.is_primary) || state.discovery.interfaces[0];
  return scanCidrFor(primary);
}

function interfaceListHtml() {
  const interfaces = state.discovery.interfaces || [];
  if (!interfaces.length) {
    return `<div class="scan-note">${icon('alert')}<span>Não foi possível detectar automaticamente a rede local. Informe o range manualmente.</span></div>`;
  }
  return interfaces.map((item) => {
    const safe = scanCidrFor(item);
    const narrowed = safe && safe !== item.cidr;
    return `
    <div class="interface-item">
      ${icon('wifi')}
      <div style="min-width:0">
        <strong>${esc(item.name)}</strong>
        <small>${esc(item.cidr)}${item.gateway ? ` · gateway ${esc(item.gateway)}` : ''}${narrowed ? ` · varredura ${esc(safe)}` : ''}</small>
      </div>
      <button class="btn btn-ghost btn-sm use-net" type="button" data-use-cidr="${esc(safe || item.cidr)}">Usar</button>
    </div>`;
  }).join('');
}

function resultsPlaceholder() {
  const scan = state.discovery.scan;
  if (!scan) {
    return `<section class="card">
      <div class="empty-state">
        <div class="empty-icon">${icon('radar')}</div>
        <strong>Nenhuma varredura nesta sessão</strong>
        <p>Informe o range da rede e inicie uma varredura. Os dispositivos encontrados aparecerão aqui para revisão antes de entrar no inventário.</p>
      </div>
    </section>`;
  }
  if (scan.status === 'running') {
    return `<section class="card"><div class="loading-row"><span class="spinner"></span> Varredura em andamento — os resultados aparecem ao concluir...</div></section>`;
  }
  if (scan.status === 'error') {
    return `<section class="card"><div class="empty-state">
      <div class="empty-icon">${icon('alert')}</div>
      <strong>A varredura falhou</strong>
      <p>${esc(scan.error || 'Erro inesperado durante a varredura.')}</p>
      <button class="btn btn-ghost" type="button" data-restart-scan>${icon('refresh')} Tentar novamente</button>
    </div></section>`;
  }
  if (!scan.results?.length) {
    return `<section class="card"><div class="empty-state">
      <div class="empty-icon">${icon('wifi-off')}</div>
      <strong>Nenhum dispositivo respondeu</strong>
      <p>O range ${esc(scan.cidr)} não retornou dispositivos. Verifique se a máquina está na mesma rede e se o firewall permite ICMP/ARP.</p>
    </div></section>`;
  }
  return '';
}

function typeSelect(device) {
  const types = state.meta.device_types || [];
  const key = scanKey(device);
  return `<select data-scan-type="${esc(key)}" aria-label="Tipo do dispositivo ${esc(key)}">
    ${types.map((type) => `<option value="${esc(type)}"${type === device.device_type ? ' selected' : ''}>${esc(getTypeLabel(type))}</option>`).join('')}
  </select>`;
}

function resultsHtml(scan) {
  if (!scan?.results?.length) return resultsPlaceholder();
  const selected = state.discovery.selected;
  const allSelected = scan.results.every((device) => selected.has(scanKey(device)));
  return `<section class="card discovery-results">
    <div class="card-head">
      <div class="card-title">${icon('scan')} Dispositivos encontrados <span class="tag tag-cyan">${scan.results.length}</span></div>
      <span class="card-sub">Revise, classifique e importe para o inventário</span>
    </div>
    <div class="table-wrap scan-result-table" style="border:0;border-radius:0">
      <table class="data scan-table">
        <thead>
          <tr>
            <th style="width:36px"><input type="checkbox" id="scan-select-all" ${allSelected ? 'checked' : ''} aria-label="Selecionar todos"></th>
            <th>Dispositivo</th>
            <th>MAC / fabricante</th>
            <th>Tipo sugerido</th>
            <th class="hide-sm">Serviços</th>
            <th>Origem</th>
          </tr>
        </thead>
        <tbody>
          ${scan.results.map((device) => {
            const key = scanKey(device);
            return `<tr data-scan-row="${esc(key)}">
              <td><input type="checkbox" data-scan-select="${esc(key)}" ${selected.has(key) ? 'checked' : ''} aria-label="Selecionar ${esc(key)}"></td>
              <td>
                <div class="asset-cell">
                  <div class="type-tile t-${esc(device.device_type || 'outro')}">${icon('generic')}</div>
                  <div class="asset-name">
                    <strong>${esc(device.hostname || 'Dispositivo sem nome')}</strong>
                    <small>${esc(device.ip || '—')}</small>
                  </div>
                </div>
              </td>
              <td>
                <div class="mono" style="font-size:10px">${esc(device.mac || 'MAC não visível')}</div>
                <div class="dim" style="font-size:9.5px">${esc(device.vendor || 'Fabricante não identificado')}</div>
              </td>
              <td>${typeSelect(device)}</td>
              <td class="hide-sm">
                <div class="mono" style="font-size:9.5px;color:var(--muted)">${esc((device.services || []).slice(0, 4).join(' · ') || '—')}</div>
                <div class="scan-reason">${esc(device.reason || '')}</div>
              </td>
              <td>
                ${device.known
                  ? `<span class="tag tag-violet"><span class="tag-dot"></span>Já cadastrado</span><div class="dim" style="font-size:9px;margin-top:3px">${esc(device.asset_sector || device.sector || 'sincronizar')}</div>`
                  : `<span class="tag tag-green"><span class="tag-dot"></span>Novo</span>`}
              </td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>
    <div class="import-bar">
      <div class="import-count" id="import-count"><b>${selected.size}</b> selecionado(s)</div>
      <input id="import-sector" list="import-sector-options" placeholder="Setor de destino (opcional)" aria-label="Setor de destino">
      <datalist id="import-sector-options">
        ${(state.meta.sectors || []).map((sector) => `<option value="${esc(sector)}"></option>`).join('')}
      </datalist>
      <button class="btn btn-primary" type="button" id="import-selected" ${selected.size ? '' : 'disabled'}>
        ${icon('download')} Importar selecionados
      </button>
    </div>
  </section>`;
}

function renderScanResults(scan) {
  const root = $('#scan-results-root');
  if (!root) return;
  if (scan && state.discovery.selectionScanId !== scan.id) {
    state.discovery.selectionScanId = scan.id;
    state.discovery.selected = new Set(
      (scan.results || []).filter((device) => !device.known).map(scanKey),
    );
  }
  root.innerHTML = resultsHtml(scan);
  state.discovery.renderedScanId = scan?.id || null;
  updateImportUi();
}

function updateImportUi() {
  const count = state.discovery.selected.size;
  const countEl = $('#import-count');
  if (countEl) countEl.innerHTML = `<b>${count}</b> selecionado(s)`;
  const button = $('#import-selected');
  if (button) button.disabled = count === 0;
  const selectAll = $('#scan-select-all');
  if (selectAll) {
    const total = state.discovery.scan?.results?.length || 0;
    selectAll.checked = total > 0 && count === total;
    selectAll.indeterminate = count > 0 && count < total;
  }
}

function updateScanUi() {
  const scan = state.discovery.scan;
  const running = scan?.status === 'running';
  const found = scan?.results?.length || scan?.stats?.found || 0;
  const progress = scan?.progress || 0;
  const percent = Math.round(progress);
  const scanned = scan?.scanned || 0;
  const total = scan?.total || 0;

  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };
  setText('scan-percent', `${percent}%`);
  setText('scan-phase', scan?.phase || 'Pronto para iniciar');
  setText('scan-radar-count', String(running ? scanned : found));
  setText('scan-radar-label', running ? 'sondados' : 'encontrados');
  const progressEl = document.getElementById('scan-progress');
  if (progressEl) progressEl.style.width = `${Math.max(progress, 2)}%`;
  setText('scan-found', String(scan?.stats?.found ?? found));
  setText('scan-new', String(scan?.stats?.new ?? 0));
  setText('scan-known', String(scan?.stats?.known ?? 0));
  setText('scan-updated', String(scan?.stats?.updated ?? 0));

  const statusTag = document.getElementById('scan-status-tag');
  if (statusTag) {
    const map = {
      running: ['tag-cyan', 'Em andamento'],
      done: ['tag-green', 'Concluída'],
      error: ['tag-red', 'Falha'],
    };
    const [tone, label] = map[scan?.status] || ['tag-muted', 'Pronta'];
    statusTag.className = `tag ${tone}`;
    statusTag.innerHTML = `<span class="tag-dot"></span>${label}`;
  }

  const start = document.querySelector('[data-start-scan]');
  if (start) {
    start.disabled = running;
    start.innerHTML = running
      ? `<span class="spinner" style="width:15px;height:15px;border-width:2px"></span> Varredura em andamento`
      : `${icon('radar')} ${scan?.status === 'done' ? 'Nova varredura' : 'Iniciar varredura'}`;
  }

  const indicator = document.getElementById('scan-indicator');
  if (indicator) {
    indicator.textContent = running
      ? `Varrendo ${scan?.cidr || 'rede'}`
      : 'Sistema em espera';
  }

  const err = document.getElementById('scan-error');
  if (err) {
    err.hidden = scan?.status !== 'error';
    err.textContent = scan?.error || '';
  }
}

async function importSelected() {
  const scan = state.discovery.scan;
  if (!scan?.results?.length) return;
  const keys = state.discovery.selected;
  const chosen = scan.results.filter((device) => keys.has(scanKey(device)));
  if (!chosen.length) return;

  const sector = ($('#import-sector')?.value || '').trim();
  const devices = chosen.map((device) => {
    const key = scanKey(device);
    const select = $$('[data-scan-type]').find((el) => el.dataset.scanType === key);
    return {
      ip: device.ip || null,
      mac: device.mac || null,
      hostname: device.hostname || null,
      vendor: device.vendor || null,
      device_type: select?.value || device.device_type || 'outro',
      ports: device.ports || [],
      reason: device.reason || null,
    };
  });

  const button = $('#import-selected');
  try {
    setButtonLoading(button, true, 'Importando...');
    const result = await api('/discovery/import', {
      method: 'POST',
      body: { devices, sector },
    });
    chosen.forEach((device) => {
      device.known = true;
      if (sector) device.sector = sector;
    });
    state.discovery.selected.clear();
    renderScanResults(scan);
    toast(
      'success',
      'Importação concluída',
      `${result.created} novo(s) ativo(s) e ${result.updated} sincronizado(s)${result.skipped ? `, ${result.skipped} ignorado(s)` : ''}.`,
    );
    loadDashboard().catch(() => {});
  } catch (error) {
    setButtonLoading(button, false);
    toast('error', 'Falha na importação', error.message);
  }
}

async function pollScan(scanId) {
  stopPolling();
  const tick = async () => {
    if (state.route !== 'discovery') return;
    try {
      const scan = await api(`/discovery/scan/${scanId}`);
      if (state.route !== 'discovery') return;
      state.discovery.scan = scan;
      updateScanUi();
      if (scan.status === 'running') {
        state.discovery.polling = setTimeout(tick, 1200);
      } else {
        state.discovery.polling = null;
        if (scan.status === 'done') {
          renderScanResults(scan);
          toast(
            'success',
            'Varredura concluída',
            `${scan.stats?.found || 0} dispositivo(s) encontrados em ${scan.cidr}.`,
          );
          loadDashboard().catch(() => {});
        } else if (scan.status === 'error') {
          toast('error', 'A varredura falhou', scan.error || 'Erro inesperado.');
          renderScanResults(scan);
        }
      }
    } catch {
      if (state.route === 'discovery') state.discovery.polling = setTimeout(tick, 2500);
    }
  };
  tick();
}

async function startScan(button) {
  const input = $('#scan-cidr');
  const cidr = (input?.value || '').trim();
  if (!cidr) {
    toast('warn', 'Informe o range da rede', 'Exemplo: 192.168.0.0/24');
    input?.focus();
    return;
  }
  const deep = Boolean($('#scan-deep')?.checked);
  try {
    setButtonLoading(button, true, 'Iniciando...');
    const result = await api('/discovery/scan', {
      method: 'POST',
      body: { cidr, deep },
    });
    state.discovery.scan = result.scan;
    state.discovery.selected.clear();
    state.discovery.selectionScanId = null;
    state.discovery.renderedScanId = null;
    updateScanUi();
    renderScanResults(result.scan);
    toast('info', 'Varredura iniciada', `Sondando ${result.scan.cidr} — isso pode levar alguns segundos.`);
    pollScan(result.scan.id);
  } catch (error) {
    setButtonLoading(button, false);
    toast('error', 'Não foi possível iniciar', error.message);
  }
}

export async function renderDiscovery(token) {
  const view = document.getElementById('view');
  stopPolling();
  addCleanup(stopPolling);

  view.innerHTML = `<div class="loading-row"><span class="spinner"></span> Detectando interfaces de rede e preparando a descoberta...</div>`;

  await ensureMeta();
  let data;
  try {
    data = await api('/discovery/interfaces');
  } catch (error) {
    if (token !== state.viewToken) return;
    view.innerHTML = `<div class="page-top"><div><h1>Descoberta de dispositivos</h1><p>Varredura automática da rede local.</p></div></div>
      <div class="card"><div class="empty-state">
        <div class="empty-icon">${icon('alert')}</div>
        <strong>Não foi possível consultar as interfaces</strong>
        <p>${esc(error.message)}</p>
        <button class="btn btn-ghost" type="button" data-retry-discovery>${icon('refresh')} Tentar novamente</button>
      </div></div>`;
    $('#view [data-retry-discovery]')?.addEventListener('click', () => renderDiscovery(state.viewToken));
    return;
  }
  if (token !== state.viewToken) return;

  state.discovery.interfaces = data.interfaces || [];
  state.discovery.defaultCidr = data.default_cidr || '';
  state.discovery.scan = data.scan || null;
  const scan = state.discovery.scan;
  const cidr = cidrValue();

  view.innerHTML = `
    <div class="page-top">
      <div>
        <h1>Descoberta de dispositivos</h1>
        <p>Varredura ICMP, ARP e portas TCP da rede local. Revise o que foi encontrado e importe para o inventário com um clique.</p>
      </div>
      <div class="page-actions">
        <button class="btn btn-ghost" type="button" id="refresh-interfaces">${icon('refresh')} Detectar interfaces</button>
        <button class="btn btn-primary" type="button" data-new-asset>${icon('plus')} Cadastrar manual</button>
      </div>
    </div>

    <div class="discovery-grid">
      <section class="card scan-card">
        <div class="card-head">
          <div class="card-title">${icon('radar')} Nova varredura</div>
          <span class="chip chip-cyan">ICMP · ARP · TCP</span>
        </div>
        <div class="card-body">
          <div class="scan-field-row">
            <div class="cidr-field">
              <label for="scan-cidr">Range da rede (CIDR)</label>
              <div class="cidr-input-wrap">
                ${icon('globe')}
                <input id="scan-cidr" value="${esc(cidr)}" placeholder="192.168.0.0/24" spellcheck="false">
              </div>
            </div>
            <button class="btn btn-primary" type="button" data-start-scan style="height:46px">${icon('radar')} Iniciar varredura</button>
          </div>

          <div class="scan-options">
            <label class="checkbox"><input type="checkbox" id="scan-deep" checked> Identificar portas, serviços e fabricante</label>
            <span class="tag tag-muted">somente leitura</span>
          </div>

          <div>
            <div class="section-label" style="margin:2px 0 8px">Interfaces detectadas</div>
            <div class="interface-list" id="interface-list">${interfaceListHtml()}</div>
          </div>

          <div class="scan-note">
            ${icon('shield')}
            <span>A varredura não altera configurações dos equipamentos. Execute apenas em redes da empresa e mantenha o inventário revisado.</span>
          </div>
        </div>
      </section>

      <section class="card radar-card">
        <div class="card-head">
          <div class="card-title">${icon('activity')} Telemetria</div>
          <span class="tag tag-muted" id="scan-status-tag"><span class="tag-dot"></span>Pronta</span>
        </div>
        <div class="card-body">
          <div class="radar-stage">
            <div class="radar-visual">
              <span class="radar-ring"></span>
              <span class="radar-ring r2"></span>
              <span class="radar-ring r3"></span>
              <span class="radar-sweep"></span>
              <span class="radar-blip b1"></span><span class="radar-blip b2"></span>
              <span class="radar-blip b3"></span><span class="radar-blip b4"></span>
              <div class="radar-center">
                <strong id="scan-radar-count">${scan?.status === 'done' ? (scan.stats?.found || 0) : 0}</strong>
                <small id="scan-radar-label">encontrados</small>
              </div>
            </div>
          </div>

          <div class="scan-progress-block">
            <div class="scan-progress-head">
              <span id="scan-phase">${esc(scan?.phase || 'Pronto para iniciar')}</span>
              <b id="scan-percent">${scan?.progress || 0}%</b>
            </div>
            <div class="progress-track"><div class="progress-fill" id="scan-progress" style="width:${Math.max(scan?.progress || 0, 2)}%"></div></div>
            <div class="scan-progress-head" style="font-size:9.5px">
              <span>${scan ? `Última varredura ${esc(timeAgo(scan.finished_at || scan.started_at))}` : 'Nenhuma varredura executada'}</span>
              <span>${scan?.total ? `${scan.scanned || 0}/${scan.total} hosts` : ''}</span>
            </div>
          </div>

          <div class="scan-summary" style="margin-top:10px">
            <div><strong id="scan-found">${scan?.stats?.found ?? 0}</strong><small>Encontrados</small></div>
            <div><strong id="scan-new">${scan?.stats?.new ?? 0}</strong><small>Novos</small></div>
            <div><strong id="scan-known">${scan?.stats?.known ?? 0}</strong><small>Já cadastrados</small></div>
            <div><strong id="scan-updated">${scan?.stats?.updated ?? 0}</strong><small>Atualizados</small></div>
          </div>
          <div class="scan-note" id="scan-error" ${scan?.status === 'error' ? '' : 'hidden'} style="margin-top:10px">${icon('alert')}<span>${esc(scan?.error || '')}</span></div>
        </div>
      </section>
    </div>

    <div id="scan-results-root"></div>`;

  updateScanUi();
  renderScanResults(scan);

  const handleDiscoveryClick = async (event) => {
    const target = event.target;

    if (target.closest('[data-start-scan]')) {
      await startScan(target.closest('[data-start-scan]'));
      return;
    }
    if (target.closest('[data-use-cidr]')) {
      const input = $('#scan-cidr');
      if (input) input.value = target.closest('[data-use-cidr]').dataset.useCidr;
      return;
    }
    if (target.closest('[data-restart-scan]')) {
      await startScan($('[data-start-scan]'));
      return;
    }
    if (target.closest('#refresh-interfaces')) {
      renderDiscovery(state.viewToken);
    }
  };
  view.addEventListener('click', handleDiscoveryClick);
  addCleanup(() => view.removeEventListener('click', handleDiscoveryClick));

  $('#scan-results-root')?.addEventListener('change', (event) => {
    const selectAll = event.target.closest('#scan-select-all');
    if (selectAll) {
      const keys = (state.discovery.scan?.results || []).map(scanKey);
      state.discovery.selected = new Set(selectAll.checked ? keys : []);
      $$('[data-scan-select]').forEach((box) => { box.checked = selectAll.checked; });
      updateImportUi();
      return;
    }
    const checkbox = event.target.closest('[data-scan-select]');
    if (checkbox) {
      const key = checkbox.dataset.scanSelect;
      if (checkbox.checked) state.discovery.selected.add(key);
      else state.discovery.selected.delete(key);
      updateImportUi();
    }
  });

  $('#scan-results-root')?.addEventListener('click', (event) => {
    if (event.target.closest('#import-selected')) importSelected();
  });

  if (scan?.status === 'running') pollScan(scan.id);
}
