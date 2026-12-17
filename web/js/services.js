/* Serviços de dados compartilhados entre as páginas. */

import { api } from './api.js';
import { findCachedAsset, state } from './state.js';

export async function ensureMeta(force = false) {
  if (!force && state.meta?.sectors?.length) return state.meta;
  const meta = await api('/meta');
  state.meta = meta;
  return meta;
}

export async function ensureSettings(force = false) {
  if (!force && state.settings) return state.settings;
  const settings = await api('/settings');
  state.settings = settings;
  return settings;
}

export async function loadDashboard() {
  const dashboard = await api('/dashboard');
  state.dashboard = dashboard;
  window.dispatchEvent(new CustomEvent('sentinela:dashboard', { detail: dashboard }));
  return dashboard;
}

export async function loadCftvAssets() {
  try {
    const data = await api('/assets?type=cftv');
    state.cftvAssets = data.items || [];
    return state.cftvAssets;
  } catch {
    return state.cftvAssets;
  }
}

export async function getAssetById(id) {
  const numeric = Number(id);
  if (!Number.isInteger(numeric) || numeric <= 0) {
    throw new Error('Ativo não identificado neste alerta.');
  }
  const cached = findCachedAsset(numeric);
  if (cached) return cached;
  return api(`/assets/${numeric}`);
}

export function assetChanged() {
  loadDashboard().catch(() => {});
  window.dispatchEvent(new CustomEvent('sentinela:data-changed'));
}

export function formatPorts(ports) {
  if (!ports) return '—';
  return String(ports)
    .split(',')
    .map((port) => port.trim())
    .filter(Boolean)
    .join(' · ');
}
