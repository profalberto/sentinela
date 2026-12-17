/* Estado compartilhado da aplicação. */

import { STATUS_LABEL, TYPE_LABEL } from './ui.js';

export const state = {
  me: null,
  company: { name: 'SuperMercado Dona Novinha', unit: 'Itacoatiara · Amazonas' },
  version: '1.0.0',
  meta: {
    device_types: Object.keys(TYPE_LABEL),
    device_labels: { ...TYPE_LABEL },
    statuses: Object.keys(STATUS_LABEL),
    status_labels: { ...STATUS_LABEL },
    sectors: [],
    product_types: [],
    supplier_statuses: ['ativo', 'inativo'],
    purchase_kinds: ['produto', 'servico'],
    purchase_statuses: ['pago', 'pendente', 'cancelado'],
  },
  settings: null,
  dashboard: null,
  cftvAssets: [],
  assets: [],
  assetFilters: { q: '', type: '', sector: '', status: '', online: '' },
  mapData: null,
  mapFilters: { type: '', status: '', search: '' },
  users: [],
  audit: [],
  suppliers: [],
  purchases: [],
  purchaseTotals: null,
  purchaseSuppliers: [],
  tickets: [],
  ticketCounts: null,
  ticketUsers: [],
  agenda: {
    date: null,
    items: [],
    counts: null,
    users: [],
    dayCounts: {},
    filters: { status: '', kind: '', assigned: '' },
  },
  tools: { ping: null, speed: null },
  procurement: {
    supplierFilters: { q: '', status: '' },
    purchaseFilters: { q: '', supplier: '', kind: '', status: '', from: '', to: '' },
  },
  discovery: {
    interfaces: [],
    defaultCidr: '',
    scan: null,
    selected: new Set(),
    selectionScanId: null,
    renderedScanId: null,
    polling: null,
    loading: false,
  },
  route: 'dashboard',
  viewToken: 0,
  pendingMapFocus: null,
  cleanup: [],
};

export const ROUTE_META = {
  dashboard: { eyebrow: 'Painel', title: 'Visão geral' },
  assets: { eyebrow: 'Inventário', title: 'Ativos' },
  map: { eyebrow: 'Topologia', title: 'Mapa da rede' },
  discovery: { eyebrow: 'Descoberta', title: 'Varredura de rede' },
  tools: { eyebrow: 'Diagnóstico', title: 'Ferramentas de rede' },
  suppliers: { eyebrow: 'Suprimentos', title: 'Fornecedores de TI' },
  purchases: { eyebrow: 'Suprimentos', title: 'Histórico de compras' },
  chamados: { eyebrow: 'Helpdesk', title: 'Chamados de TI' },
  agenda: { eyebrow: 'Operação', title: 'Agenda do dia' },
  users: { eyebrow: 'Administração', title: 'Usuários' },
  settings: { eyebrow: 'Sistema', title: 'Configurações' },
};

export const ACTION_LABELS = {
  login: 'Acesso',
  logout: 'Saída',
  scan: 'Varredura',
  tool_ping: 'Ping executado',
  tool_speedtest: 'Teste de velocidade',
  asset_create: 'Ativo cadastrado',
  asset_update: 'Ativo atualizado',
  asset_delete: 'Ativo removido',
  asset_import: 'Importação',
  supplier_create: 'Fornecedor criado',
  supplier_update: 'Fornecedor atualizado',
  supplier_delete: 'Fornecedor removido',
  purchase_create: 'Compra registrada',
  purchase_update: 'Compra atualizada',
  purchase_delete: 'Compra removida',
  ticket_create: 'Chamado aberto',
  ticket_update: 'Chamado atualizado',
  ticket_delete: 'Chamado removido',
  agenda_create: 'Agendamento criado',
  agenda_update: 'Agendamento atualizado',
  agenda_delete: 'Agendamento removido',
  user_create: 'Usuário criado',
  user_update: 'Usuário atualizado',
  user_delete: 'Usuário removido',
  password_change: 'Senha alterada',
  settings_update: 'Configuração alterada',
  backup_export: 'Backup exportado',
  backup_import: 'Backup importado',
};

export const ACTION_ICONS = {
  login: 'logout',
  logout: 'power',
  scan: 'radar',
  tool_ping: 'activity',
  tool_speedtest: 'wifi',
  asset_create: 'plus',
  asset_update: 'edit',
  asset_delete: 'trash',
  asset_import: 'download',
  supplier_create: 'truck',
  supplier_update: 'truck',
  supplier_delete: 'trash',
  purchase_create: 'receipt',
  purchase_update: 'receipt',
  purchase_delete: 'trash',
  ticket_create: 'info',
  ticket_update: 'edit',
  ticket_delete: 'trash',
  agenda_create: 'calendar-check',
  agenda_update: 'calendar',
  agenda_delete: 'trash',
  user_create: 'users',
  user_update: 'users',
  user_delete: 'trash',
  password_change: 'key',
  settings_update: 'settings',
};

export const STATUS_TONE = {
  em_uso: 'tag-green',
  estoque: 'tag-cyan',
  manutencao: 'tag-amber',
  baixado: 'tag-muted',
};

export function isAdmin() {
  return state.me?.role === 'admin';
}

export function getTypeLabel(type) {
  return state.meta.device_labels?.[type] || TYPE_LABEL[type] || type || 'Outro';
}

export function getStatusLabel(status) {
  return state.meta.status_labels?.[status] || STATUS_LABEL[status] || status || '—';
}

export function addCleanup(fn) {
  if (typeof fn === 'function') state.cleanup.push(fn);
}

export function runCleanup() {
  const tasks = state.cleanup.splice(0);
  for (const task of tasks) {
    try { task(); } catch { /* noop */ }
  }
}

export function findCachedAsset(id) {
  const numeric = Number(id);
  return state.assets.find((item) => item.id === numeric)
    || state.cftvAssets.find((item) => item.id === numeric)
    || state.mapData?.nodes?.find((item) => item.id === numeric)
    || null;
}
