/* Componentes reutilizáveis: ficha, formulário, drawer, notificações. */

import { api } from './api.js';
import {
  confirmDialog,
  deviceIcon,
  esc,
  fmtDate,
  fmtDateTime,
  formObject,
  icon,
  openModal,
  setButtonLoading,
  statusLabel,
  timeAgo,
  toast,
  typeLabel,
} from './ui.js';
import {
  getStatusLabel,
  getTypeLabel,
  isAdmin,
  STATUS_TONE,
  state,
} from './state.js';
import {
  assetChanged,
  ensureMeta,
  formatPorts,
  getAssetById,
  loadDashboard,
} from './services.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const PATRIMONY_PREFIX = {
  desktop: 'PC', notebook: 'NB', celular: 'CEL', tablet: 'TAB', cftv: 'CFV',
  servidor: 'SRV', impressora: 'IMP', switch: 'SW', roteador: 'RT',
  nobreak: 'UPS', outro: 'ATV',
};

const HARDWARE_TYPES = new Set(['desktop', 'notebook', 'tablet', 'celular']);

function hardwareRows(asset) {
  if (!HARDWARE_TYPES.has(asset?.device_type || 'outro')) return [];
  return [
    ['Processador', asset.cpu],
    ['Memória RAM', asset.ram],
    ['Armazenamento', asset.storage],
  ].filter(([, value]) => value && String(value).trim());
}

export function statusTag(status) {
  const tone = STATUS_TONE[status] || 'tag-muted';
  return `<span class="tag ${tone}"><span class="tag-dot"></span>${esc(getStatusLabel(status))}</span>`;
}

export function netPill(online) {
  return `<span class="net-status ${online ? 'online' : 'offline'}"><i></i>${online ? 'Online' : 'Offline'}</span>`;
}

function optionsHtml(values, labels, selected) {
  return values.map((value) => (
    `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(labels[value] || value)}</option>`
  )).join('');
}

/* ------------------------------------------------------------------ */
/* Modal de ativo                                                     */
/* ------------------------------------------------------------------ */

export async function openAssetModal(asset = null) {
  try {
    await ensureMeta();
  } catch {
    /* usa os metadados padrão */
  }

  const types = state.meta.device_types?.length ? state.meta.device_types : Object.keys({
    desktop: 1, notebook: 1, celular: 1, tablet: 1, cftv: 1, servidor: 1,
    impressora: 1, switch: 1, roteador: 1, nobreak: 1, outro: 1,
  });
  const statuses = state.meta.statuses?.length ? state.meta.statuses : ['em_uso', 'estoque', 'manutencao', 'baixado'];
  const sectors = state.meta.sectors || [];
  const value = (key) => esc(asset?.[key] ?? '');
  const isEdit = Boolean(asset?.id);
  const hardwareHidden = HARDWARE_TYPES.has(asset?.device_type || 'desktop') ? '' : ' hidden';

  const body = `
    <form id="asset-form" class="form-grid" autocomplete="off" novalidate>
      <div id="asset-form-error" class="form-error span-2" role="alert" hidden></div>

      <div class="form-section">${icon('tag')} Identificação</div>
      <label class="field"><span>Número patrimonial</span>
        <input name="tag" value="${value('tag')}" placeholder="Automático — PC 0000001" maxlength="40">
        ${isEdit ? '' : '<small class="field-hint">Gerado automaticamente ao cadastrar (PC, NB, IMP, CFV...).</small>'}
      </label>
      <label class="field"><span>Hostname / nome do ativo</span>
        <input name="hostname" value="${value('hostname')}" placeholder="PDV-CAIXA-05" maxlength="120">
      </label>
      <label class="field"><span>Tipo de dispositivo</span>
        <select name="device_type">${optionsHtml(types, state.meta.device_labels || {}, asset?.device_type || 'desktop')}</select>
      </label>
      <label class="field"><span>Situação</span>
        <select name="status">${optionsHtml(statuses, state.meta.status_labels || {}, asset?.status || 'em_uso')}</select>
      </label>

      <div class="form-section">${icon('wifi')} Rede</div>
      <label class="field"><span>Endereço IP</span>
        <input name="ip" value="${value('ip')}" placeholder="192.168.0.35" maxlength="45" inputmode="decimal">
      </label>
      <label class="field"><span>Endereço MAC</span>
        <input name="mac" value="${value('mac')}" placeholder="AA:BB:CC:DD:EE:FF" maxlength="32">
      </label>

      <div class="form-section">${icon('cpu')} Equipamento</div>
      <label class="field"><span>Marca</span>
        <input name="brand" value="${value('brand')}" placeholder="Dell, Lenovo, Intelbras..." maxlength="80">
      </label>
      <label class="field"><span>Modelo</span>
        <input name="model" value="${value('model')}" placeholder="OptiPlex 7090" maxlength="120">
      </label>
      <label class="field"><span>Número de série</span>
        <input name="serial" value="${value('serial')}" placeholder="SN-..." maxlength="80">
      </label>
      <label class="field"><span>Sistema operacional / firmware</span>
        <input name="os" value="${value('os')}" placeholder="Windows 11 Pro" maxlength="80">
      </label>

      <div class="form-section" data-hardware-section${hardwareHidden}>${icon('cpu')} Hardware</div>
      <label class="field" data-hardware-field${hardwareHidden}><span>Processador</span>
        <input name="cpu" value="${value('cpu')}" placeholder="Intel Core i5-12400" maxlength="80">
      </label>
      <label class="field" data-hardware-field${hardwareHidden}><span>Memória RAM</span>
        <input name="ram" value="${value('ram')}" placeholder="16 GB DDR4" maxlength="40">
      </label>
      <label class="field" data-hardware-field${hardwareHidden}><span>Armazenamento</span>
        <input name="storage" value="${value('storage')}" placeholder="SSD 512 GB NVMe" maxlength="80">
      </label>

      <div class="form-section">${icon('pin')} Localização e responsável</div>
      <label class="field"><span>Setor</span>
        <input name="sector" value="${value('sector')}" list="asset-sector-options" placeholder="Frente de Loja" maxlength="80">
      </label>
      <label class="field"><span>Local físico</span>
        <input name="location" value="${value('location')}" placeholder="Caixa 05 — balcão" maxlength="120">
      </label>
      <label class="field span-2"><span>Responsável</span>
        <input name="responsible" value="${value('responsible')}" placeholder="Nome do colaborador ou equipe" maxlength="120">
      </label>
      <datalist id="asset-sector-options">
        ${sectors.map((sector) => `<option value="${esc(sector)}"></option>`).join('')}
      </datalist>

      <div class="form-section">${icon('calendar')} Aquisição e observações</div>
      <label class="field"><span>Garantia até</span>
        <input name="warranty_until" type="date" value="${value('warranty_until')}">
      </label>
      <label class="field"><span>Data de aquisição</span>
        <input name="acquired_at" type="date" value="${value('acquired_at')}">
      </label>
      <label class="field span-2"><span>Observações</span>
        <textarea name="notes" placeholder="Informações adicionais, histórico de manutenção..." maxlength="2000">${value('notes')}</textarea>
      </label>
      <p class="form-hint">O patrimônio em branco é gerado pelo sistema. Os campos de rede também podem ser preenchidos automaticamente pela Descoberta.</p>
    </form>`;

  const modal = openModal({
    title: isEdit ? 'Editar ativo' : 'Cadastrar novo ativo',
    subtitle: isEdit ? `${asset.hostname || asset.ip || asset.tag || 'Ativo'} · atualize os dados do inventário` : 'Preencha a ficha do dispositivo para adicioná-lo ao inventário',
    icon: isEdit ? 'edit' : 'plus',
    body,
    footer: `
      <span class="foot-info">${isEdit ? 'As alterações ficam registradas na auditoria.' : 'O ativo entra como cadastro manual.'}</span>
      <button class="btn btn-ghost" type="button" data-cancel>Cancelar</button>
      <button class="btn btn-primary" type="submit" form="asset-form" data-save>${icon(isEdit ? 'check' : 'plus')} ${isEdit ? 'Salvar alterações' : 'Cadastrar ativo'}</button>`,
    onMount(el, close) {
      const form = $('#asset-form', el);
      const errorBox = $('#asset-form-error', el);
      const save = $('[data-save]', el);
      $('[data-cancel]', el).addEventListener('click', close);

      const typeSelect = form.querySelector('[name=device_type]');
      const hardwareSection = form.querySelector('[data-hardware-section]');
      const hardwareFields = $$('[data-hardware-field]', form);
      const hardwareInputs = $$('[name=cpu], [name=ram], [name=storage]', form);
      const syncHardware = () => {
        const enabled = HARDWARE_TYPES.has(typeSelect?.value || '');
        if (hardwareSection) hardwareSection.hidden = !enabled;
        hardwareFields.forEach((field) => { field.hidden = !enabled; });
        if (!enabled) hardwareInputs.forEach((input) => { input.value = ''; });
      };
      const syncTagPlaceholder = () => {
        if (isEdit || !typeSelect) return;
        const tagInput = form.querySelector('[name=tag]');
        if (!tagInput) return;
        const prefix = PATRIMONY_PREFIX[typeSelect.value] || 'ATV';
        tagInput.placeholder = `Automático — ${prefix} 0000001`;
      };
      typeSelect?.addEventListener('change', () => {
        syncTagPlaceholder();
        syncHardware();
      });
      syncTagPlaceholder();
      syncHardware();

      const fail = (message) => {
        errorBox.textContent = message;
        errorBox.hidden = false;
        errorBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      };

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        errorBox.hidden = true;

        const payload = formObject(form);
        if (payload.ip && !/^(\d{1,3}\.){3}\d{1,3}$/.test(payload.ip.trim())) {
          fail('Endereço IP inválido. Use o formato 192.168.0.10.');
          return;
        }
        if (payload.mac && !/^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/.test(payload.mac.trim())) {
          fail('Endereço MAC inválido. Use o formato AA:BB:CC:DD:EE:FF.');
          return;
        }

        try {
          setButtonLoading(save, true, 'Salvando...');
          let created = null;
          if (isEdit) {
            await api(`/assets/${asset.id}`, { method: 'PATCH', body: payload });
          } else {
            created = await api('/assets', { method: 'POST', body: payload });
          }
          close();
          toast(
            'success',
            isEdit ? 'Ativo atualizado' : 'Ativo cadastrado',
            isEdit
              ? 'A ficha foi atualizada no inventário.'
              : `${created?.tag || payload.hostname || payload.ip} entrou no inventário.`,
          );
          if (created) openAssetQrModal(created, { onClose: assetChanged });
          else assetChanged();
        } catch (error) {
          setButtonLoading(save, false);
          fail(error.message || 'Não foi possível salvar o ativo.');
        }
      });
    },
  });
  return modal;
}

/* ------------------------------------------------------------------ */
/* QR code e etiqueta patrimonial                                     */
/* ------------------------------------------------------------------ */

export function openAssetQrModal(asset, { onClose = null } = {}) {
  if (!asset?.id) return null;
  const label = asset.tag || `Ativo ${asset.id}`;
  const name = asset.hostname || asset.ip || label;
  const rows = [
    ['Hostname', asset.hostname || '—'],
    ['IP', asset.ip || '—'],
    ['MAC', asset.mac || '—'],
    ['Tipo', getTypeLabel(asset.device_type || 'outro')],
    ['Marca / modelo', [asset.brand, asset.model].filter(Boolean).join(' · ') || '—'],
    ['Número de série', asset.serial || '—'],
    ...hardwareRows(asset),
    ['Setor / local', [asset.sector, asset.location].filter(Boolean).join(' · ') || '—'],
    ['Responsável', asset.responsible || '—'],
  ];
  const qrSrc = `/api/assets/${asset.id}/qrcode.svg?ts=${Date.now()}`;

  return openModal({
    title: 'QR code do patrimônio',
    subtitle: `${label} · etiqueta de 8 × 8 cm`,
    icon: 'qr',
    body: `
      <div class="qr-layout">
        <div class="qr-preview">
          <span class="qr-preview-tag">${esc(label)}</span>
          <img src="${qrSrc}" alt="QR code do ativo ${esc(label)}" width="280" height="280">
          <span class="qr-preview-note">Leia com a câmera para consultar os dados do equipamento.</span>
        </div>
        <div class="qr-info">
          <h4>${esc(name)}</h4>
          <div class="detail-list">
            ${rows.map(([rowLabel, val]) => `<div class="detail-row"><span>${esc(rowLabel)}</span><b>${esc(val)}</b></div>`).join('')}
          </div>
          <p class="form-hint">A etiqueta traz o número patrimonial acima do QR code. Na impressão, use papel 8 × 8 cm e escala 100% (tamanho real).</p>
        </div>
      </div>`,
    footer: `
      <span class="foot-info">Patrimônio ${esc(label)}</span>
      <button class="btn btn-ghost" type="button" data-qr-close>Fechar</button>
      <button class="btn btn-primary" type="button" data-qr-print>${icon('printer')} Imprimir etiqueta 8×8</button>`,
    onMount(el, close) {
      $('[data-qr-close]', el).addEventListener('click', close);
      $('[data-qr-print]', el).addEventListener('click', () => printAssetLabel(asset));
    },
    onClose,
  });
}

export function assetLabelHtml(asset) {
  const label = asset.tag || `Ativo ${asset.id}`;
  const hostname = asset.hostname || asset.ip || '';
  const type = getTypeLabel(asset.device_type || 'outro');
  const qrUrl = `${location.origin}/api/assets/${asset.id}/qrcode.svg?ts=${Date.now()}`;
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <title>Etiqueta ${esc(label)}</title>
  <style>
    @page { size: 80mm 80mm; margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; }
    body { font-family: "Segoe UI", Arial, sans-serif; color: #111827; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .label { width: 80mm; height: 80mm; padding: 4mm; display: flex; flex-direction: column; align-items: center; justify-content: space-between; overflow: hidden; }
    .patrimony { text-align: center; line-height: 1; }
    .patrimony small { display: block; font-size: 6pt; letter-spacing: .18em; text-transform: uppercase; color: #4b5563; margin-bottom: 1.4mm; }
    .patrimony strong { display: block; font-size: 15pt; font-weight: 800; letter-spacing: .04em; }
    .qr { width: 56mm; height: 56mm; }
    .qr img { display: block; width: 100%; height: 100%; }
    .meta { width: 100%; display: flex; justify-content: space-between; gap: 2mm; font-size: 6.5pt; color: #374151; }
    .meta span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .toolbar { position: fixed; top: 8px; right: 8px; display: flex; gap: 8px; }
    .toolbar button { font: inherit; font-size: 12px; padding: 8px 14px; border: 1px solid #d1d5db; border-radius: 8px; background: #fff; color: #111827; cursor: pointer; }
    @media print { .toolbar { display: none; } }
  </style>
</head>
<body>
  <div class="toolbar"><button type="button" id="print-btn">Imprimir</button><button type="button" id="close-btn">Fechar</button></div>
  <div class="label">
    <div class="patrimony"><small>Patrimônio</small><strong>${esc(label)}</strong></div>
    <div class="qr"><img id="qr-img" src="${qrUrl}" alt="QR code ${esc(label)}"></div>
    <div class="meta"><span>${esc(hostname || 'Sem hostname')}</span><span>${esc(type)}</span></div>
  </div>
</body>
</html>`;
}

export function printAssetLabel(asset) {
  if (!asset?.id) return;
  const printWindow = window.open('', '_blank', 'width=520,height=680');
  if (!printWindow) {
    toast('warn', 'Impressão bloqueada', 'Permita janelas pop-up para abrir a etiqueta.');
    return;
  }
  printWindow.document.open();
  printWindow.document.write(assetLabelHtml(asset));
  printWindow.document.close();

  const doc = printWindow.document;
  const image = doc.getElementById('qr-img');
  const trigger = () => setTimeout(() => printWindow.print(), 350);
  if (image?.complete) trigger();
  else image?.addEventListener('load', trigger, { once: true });
  doc.getElementById('print-btn')?.addEventListener('click', () => printWindow.print());
  doc.getElementById('close-btn')?.addEventListener('click', () => printWindow.close());
}

/* ------------------------------------------------------------------ */
/* Drawer de detalhes                                                 */
/* ------------------------------------------------------------------ */

export function closeDrawer() {
  const root = document.getElementById('drawer-root');
  if (!root) return;
  root.innerHTML = '';
  if (!document.querySelector('.modal-overlay')) document.body.style.overflow = '';
}

export function openAssetDrawer(asset) {
  if (!asset) return;
  closeDrawer();
  const root = document.getElementById('drawer-root');
  if (!root) return;

  const type = asset.device_type || 'outro';
  const name = asset.hostname || asset.ip || asset.tag || `Ativo ${asset.id}`;
  const rows = [
    ['Tipo', getTypeLabel(type)],
    ['Setor', asset.sector || '—'],
    ['Local físico', asset.location || '—'],
    ['Responsável', asset.responsible || '—'],
    ['Sistema / firmware', asset.os || '—'],
    ...hardwareRows(asset),
    ['Marca / modelo', [asset.brand, asset.model].filter(Boolean).join(' · ') || '—'],
    ['Número de série', asset.serial || '—'],
    ['Garantia até', asset.warranty_until ? fmtDate(asset.warranty_until) : '—'],
    ['Data de aquisição', asset.acquired_at ? fmtDate(asset.acquired_at) : '—'],
    ['Último contato', asset.last_seen ? fmtDateTime(asset.last_seen) : '—'],
    ['Portas observadas', formatPorts(asset.ports)],
    ['Origem do cadastro', asset.source === 'scan' ? 'Descoberta automática' : 'Cadastro manual'],
  ];

  root.innerHTML = `
    <div class="drawer-overlay" data-drawer-close></div>
    <aside class="drawer" role="dialog" aria-modal="true" aria-label="Ficha do ativo">
      <div class="drawer-head">
        <div class="modal-head-icon">${icon(deviceIcon(type))}</div>
        <div style="min-width:0">
          <strong style="display:block;font-size:12px">Ficha do ativo</strong>
          <span class="dim" style="font-size:10px">${esc(asset.tag || 'Sem patrimônio vinculado')}</span>
        </div>
        <button class="icon-btn ghost" type="button" data-drawer-close aria-label="Fechar" style="margin-left:auto">${icon('close')}</button>
      </div>
      <div class="drawer-body">
        <div class="drawer-hero">
          <div class="type-tile t-${esc(type)}">${icon(deviceIcon(type))}</div>
          <h3>${esc(name)}</h3>
          <p>${esc(asset.ip || 'sem IP')}${asset.mac ? ` · ${esc(asset.mac)}` : ''}</p>
          <div class="flex items-center gap-8" style="margin-top:4px">
            ${netPill(Boolean(asset.online))}
            ${statusTag(asset.status)}
          </div>
        </div>
        <div class="detail-list">
          ${rows.map(([label, val]) => `<div class="detail-row"><span>${esc(label)}</span><b>${esc(val)}</b></div>`).join('')}
        </div>
        ${asset.notes ? `<div class="scan-note" style="margin-top:14px">${icon('info')}<span>${esc(asset.notes)}</span></div>` : ''}
      </div>
      <div class="drawer-actions">
        <button class="btn btn-primary" type="button" data-drawer-edit>${icon('edit')} Editar</button>
        <button class="btn btn-ghost" type="button" data-drawer-qr>${icon('qr')} QR / etiqueta</button>
        <button class="btn btn-ghost" type="button" data-drawer-map>${icon('map')} Mapa</button>
        ${isAdmin() ? `<button class="btn btn-danger" type="button" data-drawer-delete aria-label="Excluir ativo">${icon('trash')}</button>` : ''}
      </div>
    </aside>`;

  document.body.style.overflow = 'hidden';

  $$('[data-drawer-close]', root).forEach((el) => el.addEventListener('click', closeDrawer));
  $('[data-drawer-edit]', root)?.addEventListener('click', () => {
    closeDrawer();
    openAssetModal(asset);
  });
  $('[data-drawer-qr]', root)?.addEventListener('click', () => openAssetQrModal(asset));
  $('[data-drawer-map]', root)?.addEventListener('click', () => {
    closeDrawer();
    window.dispatchEvent(new CustomEvent('sentinela:focus-map', { detail: asset.id }));
  });
  $('[data-drawer-delete]', root)?.addEventListener('click', () => deleteAsset(asset));
}

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (document.querySelector('.modal-overlay')) return;
  if (document.getElementById('drawer-root')?.children.length) closeDrawer();
});

export async function deleteAssetsBulk(assets) {
  const list = (Array.isArray(assets) ? assets : []).filter(Boolean);
  if (!list.length) return;
  const count = list.length;
  const names = list
    .slice(0, 5)
    .map((asset) => asset.hostname || asset.tag || asset.ip || `Ativo ${asset.id}`)
    .join(', ');
  const suffix = count > 5 ? '…' : '';
  const confirmed = await confirmDialog({
    title: count > 1 ? `Excluir ${count} ativos do inventário?` : 'Excluir ativo do inventário?',
    message: count > 1
      ? `Os ${count} ativos selecionados serão removidos permanentemente do cadastro: ${names}${suffix}.`
      : `O ativo “${names}” será removido permanentemente do cadastro.`,
    detail: 'O histórico de auditoria é preservado, mas os dados dos equipamentos não poderão ser recuperados.',
    confirmLabel: count > 1 ? `Excluir ${count} ativos` : 'Excluir ativo',
    danger: true,
    icon: 'trash',
  });
  if (!confirmed) return;
  try {
    const result = await api('/assets/bulk-delete', {
      method: 'POST',
      body: { ids: list.map((asset) => asset.id) },
    });
    closeDrawer();
    toast(
      'success',
      count > 1 ? 'Ativos excluídos' : 'Ativo excluído',
      `${result?.deleted ?? count} registro(s) removido(s) do inventário.`,
    );
    assetChanged();
  } catch (error) {
    toast('error', 'Não foi possível excluir', error.message);
  }
}

export async function deleteAsset(asset) {
  const confirmed = await confirmDialog({
    title: 'Excluir ativo do inventário?',
    message: `O ativo “${asset.hostname || asset.tag || asset.ip}” será removido permanentemente do cadastro.`,
    detail: 'O histórico de auditoria é preservado, mas os dados do equipamento não poderão ser recuperados.',
    confirmLabel: 'Excluir ativo',
    danger: true,
    icon: 'trash',
  });
  if (!confirmed) return;
  try {
    await api(`/assets/${asset.id}`, { method: 'DELETE' });
    closeDrawer();
    toast('success', 'Ativo excluído', 'O registro foi removido do inventário.');
    assetChanged();
  } catch (error) {
    toast('error', 'Não foi possível excluir', error.message);
  }
}

/* ------------------------------------------------------------------ */
/* Alteração de senha                                                 */
/* ------------------------------------------------------------------ */

export function openPasswordModal() {
  const body = `
    <div class="about-list" style="margin-bottom:18px">
      <div class="about-row"><span>Usuário</span><b>${esc(state.me?.username || '')}</b></div>
      <div class="about-row"><span>Perfil</span><b>${state.me?.role === 'admin' ? 'Administrador' : 'Usuário'}</b></div>
    </div>
    <form id="account-password-form" class="form-grid" autocomplete="off" novalidate>
      <div id="account-password-error" class="form-error span-2" hidden></div>
      <label class="field span-2"><span>Senha atual</span>
        <input name="current_password" type="password" autocomplete="current-password" placeholder="••••••••" required>
      </label>
      <label class="field"><span>Nova senha</span>
        <input name="new_password" type="password" autocomplete="new-password" placeholder="Mínimo 6 caracteres" required>
      </label>
      <label class="field"><span>Confirmar nova senha</span>
        <input name="confirm_password" type="password" autocomplete="new-password" placeholder="Repita a nova senha" required>
      </label>
      <p class="form-hint">Use ao menos 6 caracteres. A troca é registrada na trilha de auditoria.</p>
    </form>`;

  openModal({
    title: 'Minha conta e segurança',
    subtitle: 'Altere a senha de acesso ao SENTINELA',
    icon: 'key',
    size: 'sm',
    body,
    footer: `
      <button class="btn btn-ghost" type="button" data-cancel>Cancelar</button>
      <button class="btn btn-primary" type="submit" form="account-password-form" data-save>${icon('check')} Alterar senha</button>`,
    onMount(el, close) {
      $('[data-cancel]', el).addEventListener('click', close);
      const form = $('#account-password-form', el);
      const errorBox = $('#account-password-error', el);
      const save = $('[data-save]', el);

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        errorBox.hidden = true;
        const data = formObject(form);
        if (!data.new_password || data.new_password.length < 6) {
          errorBox.textContent = 'A nova senha deve ter ao menos 6 caracteres.';
          errorBox.hidden = false;
          return;
        }
        if (data.new_password !== data.confirm_password) {
          errorBox.textContent = 'A confirmação não confere com a nova senha.';
          errorBox.hidden = false;
          return;
        }
        try {
          setButtonLoading(save, true, 'Alterando...');
          await api('/auth/password', {
            method: 'POST',
            body: {
              current_password: data.current_password,
              new_password: data.new_password,
            },
          });
          close();
          toast('success', 'Senha alterada', 'Use a nova senha no próximo acesso.');
        } catch (error) {
          setButtonLoading(save, false);
          errorBox.textContent = error.message;
          errorBox.hidden = false;
        }
      });
    },
  });
}

/* ------------------------------------------------------------------ */
/* Notificações                                                       */
/* ------------------------------------------------------------------ */

const ALERT_ICON = {
  cftv: 'camera',
  offline: 'wifi-off',
  warranty: 'calendar',
  maintenance: 'settings',
};

export function updateNotifications(alerts = []) {
  const badge = document.getElementById('notif-badge');
  const panel = document.getElementById('notif-list');
  const count = document.getElementById('notif-count');
  if (!badge || !panel) return;

  const total = alerts.length;
  badge.textContent = total > 99 ? '99+' : String(total);
  badge.classList.toggle('hidden', total === 0);
  if (count) count.textContent = String(total);

  if (!total) {
    panel.innerHTML = `<div class="empty-state" style="min-height:150px;padding:30px 20px">
      <div class="empty-icon" style="width:44px;height:44px;border-radius:12px">${icon('shield')}</div>
      <strong style="font-size:12.5px">Nenhum alerta</strong>
      <p style="font-size:10.5px">A rede está sem ocorrências no momento.</p>
    </div>`;
    return;
  }

  panel.innerHTML = alerts.map((alert) => `
    <button class="notif-item ${esc(alert.severity || 'medium')}" type="button"
      data-notif-kind="${esc(alert.kind || '')}"
      ${alert.ticket_id ? `data-notif-ticket="${esc(alert.ticket_id)}"` : `data-notif-asset="${esc(alert.asset_id ?? '')}"`}
      style="width:100%;background:none;border:0;border-bottom:1px solid rgba(217,4,41,.08);text-align:left;color:inherit;cursor:pointer">
      <span class="sev"></span>
      <span style="min-width:0">
        <strong>${esc(alert.title)}</strong>
        <small>${esc(alert.detail)}</small>
      </span>
      <span class="alert-time" style="margin-left:auto">${esc(alert.kind === 'warranty' ? fmtDate(alert.when) : timeAgo(alert.when))}</span>
    </button>`).join('');
}

export function initNotifications() {
  const button = document.getElementById('notif-btn');
  const panel = document.getElementById('notif-panel');
  if (!button || !panel) return;

  const close = () => {
    panel.classList.add('hidden');
    button.setAttribute('aria-expanded', 'false');
  };

  button.addEventListener('click', (event) => {
    event.stopPropagation();
    const willOpen = panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !willOpen);
    button.setAttribute('aria-expanded', String(willOpen));
    // Revalida a lista ao abrir, para não mostrar alertas já resolvidos.
    if (willOpen) loadDashboard().catch(() => {});
  });

  panel.addEventListener('click', async (event) => {
    const item = event.target.closest('[data-notif-asset], [data-notif-ticket]');
    if (!item) return;
    event.stopPropagation();
    close();

    const ticketId = item.dataset.notifTicket;
    if (ticketId) {
      window.location.hash = `#/chamados?ticket=${encodeURIComponent(ticketId)}`;
      return;
    }

    const assetId = item.dataset.notifAsset;
    if (!/^\d+$/.test(assetId || '')) {
      toast('warn', 'Alerta sem vínculo', 'Este alerta não aponta para um ativo cadastrado.');
      return;
    }
    try {
      const asset = await getAssetById(assetId);
      openAssetDrawer(asset);
    } catch (error) {
      toast('error', 'Ativo indisponível', error.message);
    }
  });

  document.addEventListener('click', (event) => {
    if (!event.target.closest('.notif-wrap')) close();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  });
}
