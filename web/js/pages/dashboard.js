/* Página: visão geral. */

import { deviceIcon, esc, icon, timeAgo, fmtDate, TYPE_COLOR } from '../ui.js';
import { getTypeLabel, state } from '../state.js';
import { loadCftvAssets, loadDashboard } from '../services.js';

function kpi({ tone, iconName, value, label, foot, trend = '' }) {
  return `<article class="kpi ${tone}">
    <div class="kpi-top">
      <span class="kpi-icon">${icon(iconName)}</span>
      ${trend ? `<span class="kpi-trend">${trend}</span>` : ''}
    </div>
    <div class="kpi-value">${esc(value)}</div>
    <div class="kpi-label">${esc(label)}</div>
    <div class="kpi-foot"><span class="dot"></span>${foot}</div>
  </article>`;
}

const ALERT_ICONS = { cftv: 'camera', offline: 'wifi-off', warranty: 'calendar', maintenance: 'settings' };
const ACTIVITY_ICONS = {
  login: 'logout', logout: 'power', scan: 'radar', asset_create: 'plus',
  asset_update: 'edit', asset_delete: 'trash', asset_import: 'download',
  user_create: 'users', user_update: 'users', user_delete: 'trash',
  password_change: 'key', settings_update: 'settings',
};

function donut(types) {
  const total = types.reduce((sum, item) => sum + item.count, 0) || 1;
  const radius = 62;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const circles = types.map((item) => {
    const length = circumference * (item.count / total);
    const visible = Math.max(length - 2.6, 0.5);
    const color = TYPE_COLOR[item.type] || '#9ca3af';
    const segment = `<circle cx="80" cy="80" r="${radius}" fill="none" stroke="${color}"
      stroke-width="17" stroke-dasharray="${visible.toFixed(2)} ${(circumference - visible).toFixed(2)}"
      stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 80 80)"
      style="filter:drop-shadow(0 0 4px ${color}55)"></circle>`;
    offset += length;
    return segment;
  }).join('');

  return `<div class="donut-row">
    <div class="donut-wrap">
      <svg viewBox="0 0 160 160" aria-hidden="true">
        <circle cx="80" cy="80" r="${radius}" fill="none" stroke="rgba(217,4,41,.08)" stroke-width="17"></circle>
        ${circles}
      </svg>
      <div class="donut-center"><strong>${total}</strong><small>ativos</small></div>
    </div>
    <div class="legend">
      ${types.map((item) => `<div class="legend-item"><i style="background:${TYPE_COLOR[item.type] || '#9ca3af'}"></i>${esc(item.label)}<b>${item.count}</b></div>`).join('')}
    </div>
  </div>`;
}

export async function renderDashboard(token) {
  const view = document.getElementById('view');
  await Promise.all([loadDashboard(), loadCftvAssets()]);
  if (token !== state.viewToken) return;

  const data = state.dashboard;
  if (!data) return;
  const totals = data.totals;
  const types = data.by_type || [];
  const sectors = (data.by_sector || []).slice(0, 8);
  const cftv = state.cftvAssets || [];
  const cftvOffline = cftv.filter((asset) => !asset.online).length;
  const firstName = (state.me?.name || 'Operador').split(' ')[0];
  const maxSector = Math.max(...sectors.map((item) => item.count), 1);
  const circumference = 2 * Math.PI * 29;
  const health = totals.health || 0;
  const greeting = (() => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Bom dia';
    if (hour < 18) return 'Boa tarde';
    return 'Boa noite';
  })();

  const alerts = data.alerts || [];
  const activity = data.activity || [];

  const alertsHtml = alerts.length
    ? alerts.map((alert) => `
      <button class="alert-row" type="button" data-asset-view="${alert.asset_id}" style="width:100%;background:none;border:0;text-align:left;color:inherit">
        <span class="alert-ico ${esc(alert.severity)}">${icon(ALERT_ICONS[alert.kind] || 'alert')}</span>
        <span class="alert-copy">
          <strong>${esc(alert.title)}</strong>
          <small>${esc(alert.detail)}</small>
        </span>
        <span class="alert-time">${esc(alert.kind === 'warranty' ? fmtDate(alert.when) : timeAgo(alert.when))}</span>
      </button>`).join('')
    : `<div class="empty-state" style="min-height:250px;padding:38px 22px">
        <div class="empty-icon" style="width:48px;height:48px;border-radius:13px">${icon('shield')}</div>
        <strong style="font-size:13px">Tudo sob controle</strong>
        <p style="font-size:11px">Nenhum alerta crítico no momento.</p>
      </div>`;

  const cftvHtml = cftv.length
    ? cftv.slice(0, 10).map((asset) => `
      <button class="cftv-chip ${asset.online ? 'online' : 'offline'}" type="button" data-asset-view="${asset.id}" style="text-align:left;color:inherit">
        ${icon('camera')}<span>${esc(asset.hostname || asset.ip)}</span>
      </button>`).join('')
    : `<p class="dim" style="font-size:11px">Nenhum dispositivo de CFTV cadastrado.</p>`;

  view.innerHTML = `
    <section class="command-bar">
      <div class="command-copy">
        <span class="eyebrow"><span class="pulse-dot"></span> ${totals.online} de ${totals.assets} ativos online</span>
        <h1>${greeting}, ${esc(firstName)}.</h1>
        <p>Aqui está o pulso da rede do ${esc(state.company.name)}. Última leitura ${esc(timeAgo(data.generated_at))}.</p>
      </div>
      <div class="command-actions">
        <a class="btn btn-primary" href="#/discovery">${icon('radar')} Nova varredura</a>
        <button class="btn btn-ghost" type="button" data-new-asset>${icon('plus')} Cadastrar ativo</button>
      </div>
      <div class="health-ring" title="Ativos online / total">
        <svg viewBox="0 0 72 72" aria-hidden="true">
          <defs><linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#d90429"/><stop offset="1" stop-color="#b45309"/>
          </linearGradient></defs>
          <circle class="ring-bg" cx="36" cy="36" r="29" fill="none" stroke-width="5"></circle>
          <circle class="ring-fg" cx="36" cy="36" r="29" fill="none" stroke-width="5"
            stroke-dasharray="${circumference.toFixed(1)}" stroke-dashoffset="${(circumference * (1 - health / 100)).toFixed(1)}"></circle>
        </svg>
        <div><strong>${health}%</strong><small>Disponibilidade</small></div>
      </div>
    </section>

    <div class="kpi-grid">
      ${kpi({
        tone: 'tone-cyan', iconName: 'layers', value: totals.assets, label: 'Ativos cadastrados',
        foot: `${types.length} categorias mapeadas`,
      })}
      ${kpi({
        tone: 'tone-green', iconName: 'wifi', value: totals.online, label: 'Online agora',
        foot: `${health}% da frota conectada`,
      })}
      ${kpi({
        tone: 'tone-red', iconName: 'wifi-off', value: totals.offline, label: 'Offline / sem resposta',
        foot: `${cftvOffline} ponto(s) de CFTV fora do ar`,
      })}
      ${kpi({
        tone: 'tone-violet', iconName: 'camera', value: `${totals.cftv_online}/${totals.cftv}`, label: 'CFTV operacional',
        foot: totals.cftv ? `${totals.cftv - totals.cftv_online} câmera(s) ou gravador(es) offline` : 'Nenhum CFTV cadastrado',
      })}
    </div>

    <div class="dash-grid">
      <div class="stack">
        <section class="card">
          <div class="card-head">
            <div class="card-title">${icon('grid')} Distribuição por tipo</div>
            <span class="card-sub">${totals.assets} ativos</span>
          </div>
          <div class="card-body">
            ${types.length ? donut(types) : `<p class="dim" style="font-size:11px">Nenhum ativo cadastrado.</p>`}
          </div>
        </section>

        <section class="card">
          <div class="card-head">
            <div class="card-title">${icon('pin')} Ativos por setor</div>
            <a class="card-sub" href="#/assets">Inventário completo</a>
          </div>
          <div class="card-body">
            <div class="bars">
              ${sectors.map((item, index) => `
                <div class="bar-row">
                  <div class="bar-head"><span>${esc(item.sector)}</span><b>${item.count}</b></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${(item.count / maxSector * 100).toFixed(1)}%;animation-delay:${(index * 60)}ms"></div></div>
                </div>`).join('') || '<p class="dim" style="font-size:11px">Sem dados de setor.</p>'}
            </div>
          </div>
        </section>

        <section class="card">
          <div class="card-head">
            <div class="card-title">${icon('camera')} Sistema de CFTV</div>
            <span class="tag ${cftvOffline ? 'tag-red' : 'tag-green'}"><span class="tag-dot"></span>${totals.cftv_online}/${totals.cftv} online</span>
          </div>
          <div class="card-body">
            <div class="cftv-grid">${cftvHtml}</div>
          </div>
        </section>
      </div>

      <div class="stack">
        <section class="card">
          <div class="card-head">
            <div class="card-title">${icon('alert')} Alertas da rede</div>
            <span class="tag ${alerts.length ? 'tag-amber' : 'tag-green'}">${alerts.length}</span>
          </div>
          <div class="card-body flush" style="padding:8px">
            <div class="alert-list">${alertsHtml}</div>
          </div>
        </section>

        <section class="card">
          <div class="card-head">
            <div class="card-title">${icon('activity')} Atividade recente</div>
            <span class="card-sub">auditoria</span>
          </div>
          <div class="card-body flush" style="padding:8px 12px">
            <div class="activity">
              ${activity.map((entry) => `
                <div class="activity-item">
                  <div class="activity-dot">${icon(ACTIVITY_ICONS[entry.action] || 'activity')}</div>
                  <div class="activity-copy">
                    <strong>${esc(entry.username || 'sistema')} <em>${esc(entry.action_label || entry.action)}</em></strong>
                    <small>${esc(entry.target || '')}${entry.details ? ` — ${esc(entry.details)}` : ''}</small>
                  </div>
                  <span class="activity-when">${esc(timeAgo(entry.created_at))}</span>
                </div>`).join('') || '<p class="dim" style="font-size:11px;padding:20px">Sem atividades registradas.</p>'}
            </div>
          </div>
        </section>
      </div>
    </div>`;
}
