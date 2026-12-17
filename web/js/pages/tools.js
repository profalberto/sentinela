/* Ferramentas de diagnóstico: ping na internet e teste de velocidade. */

import { api } from '../api.js';
import { esc, fmtDateTime, icon, setButtonLoading, toast } from '../ui.js';
import { state } from '../state.js';

if (!state.tools) state.tools = { ping: null, speed: null };

const $ = (selector, root = document) => root.querySelector(selector);

const FALLBACK_TARGETS = [
  { value: '1.1.1.1', label: 'Cloudflare DNS' },
  { value: '8.8.8.8', label: 'Google DNS' },
  { value: 'google.com', label: 'Google' },
];

function targets() {
  return state.meta.ping_targets?.length ? state.meta.ping_targets : FALLBACK_TARGETS;
}

function mbps(value) {
  if (value === null || value === undefined) return '—';
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
}

function megabytes(bytes) {
  if (!bytes) return '—';
  return `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(bytes / 1_000_000)} MB`;
}

function metric(label, value, unit = '') {
  return `<div class="tool-metric">
    <span>${esc(label)}</span>
    <strong>${esc(value ?? '—')}${unit ? ` <small>${esc(unit)}</small>` : ''}</strong>
  </div>`;
}

function placeholder(iconName, title, copy) {
  return `<div class="tool-placeholder">
    ${icon(iconName)}
    <strong>${esc(title)}</strong>
    <p>${esc(copy)}</p>
  </div>`;
}

function pingResultHtml(result) {
  if (!result) {
    return placeholder('activity', 'Nenhum ping executado', 'Escolha um destino e execute o teste de conectividade.');
  }
  const reachable = Boolean(result.reachable);
  const times = result.times || [];
  const maximum = Math.max(...times, 1);
  const bars = times.length
    ? `<div class="ping-bars" aria-label="Latência de cada pacote">
        ${times.map((time) => {
          const height = Math.max(10, Math.round((time / maximum) * 100));
          return `<span title="${esc(time)} ms"><i style="--h:${height}%"></i><b>${esc(time)}</b></span>`;
        }).join('')}
      </div>`
    : '';
  return `<div class="tool-result ${reachable ? 'ok' : 'fail'}">
    <div class="tool-result-head">
      <span class="tool-state">${icon(reachable ? 'check' : 'alert')} ${reachable ? 'Destino alcançável' : 'Sem resposta'}</span>
      <span class="tool-target mono">${esc(result.host)}${result.resolved && result.resolved !== result.host ? ` · ${esc(result.resolved)}` : ''}</span>
    </div>
    <div class="tool-metrics">
      ${metric('Latência média', result.avg_ms, 'ms')}
      ${metric('Mínima', result.min_ms, 'ms')}
      ${metric('Máxima', result.max_ms, 'ms')}
      ${metric('Jitter', result.jitter_ms, 'ms')}
      ${metric('Perda de pacotes', result.loss, '%')}
      ${metric('Pacotes', `${result.received}/${result.sent}`)}
    </div>
    ${bars}
  </div>`;
}

function speedResultHtml(result) {
  if (!result) {
    return placeholder('wifi', 'Nenhum teste executado', 'Meça a velocidade de download e upload da conexão de internet do servidor.');
  }
  const upload = result.upload_mbps === null || result.upload_mbps === undefined
    ? `<div class="speed-metric"><span>${icon('activity')} Upload</span><strong>—</strong><em>não medido</em></div>`
    : `<div class="speed-metric"><span>${icon('activity')} Upload</span><strong>${esc(mbps(result.upload_mbps))}<small>Mbps</small></strong><em>${esc(megabytes(result.upload_bytes))} em ${esc(result.upload_seconds)} s</em></div>`;
  return `<div class="speed-result">
    <div class="speed-grid">
      <div class="speed-metric">
        <span>${icon('download')} Download</span>
        <strong>${esc(mbps(result.download_mbps))}<small>Mbps</small></strong>
        <em>${esc(megabytes(result.download_bytes))} em ${esc(result.download_seconds)} s</em>
      </div>
      ${upload}
    </div>
    <div class="speed-meta">${icon('globe')} ${esc(result.provider)} · ${esc(result.server)} · ${esc(fmtDateTime(result.tested_at))}</div>
  </div>`;
}

export async function renderTools(token) {
  const view = document.getElementById('view');
  const savedPing = state.tools?.ping || null;
  const savedSpeed = state.tools?.speed || null;
  const presets = targets();
  const initialHost = savedPing?.host || presets[0]?.value || '1.1.1.1';

  view.innerHTML = `
    <div id="tools-page">
      <div class="page-top">
        <div>
          <h1>Ferramentas de rede</h1>
          <p>Teste a conectividade com a internet e meça a velocidade de download e upload do servidor.</p>
        </div>
      </div>

      <div class="tools-grid">
        <section class="card tools-card">
          <div class="card-head">
            <div class="card-title">${icon('activity')} Ping na internet</div>
            <span class="card-sub">ICMP</span>
          </div>
          <div class="card-body">
            <p class="tools-copy">Verifique se o servidor alcança um destino na internet e acompanhe latência, jitter e perda de pacotes.</p>
            <div class="tools-form">
              <label class="field"><span>Destino</span>
                <input id="ping-host" value="${esc(initialHost)}" maxlength="253" spellcheck="false" placeholder="Ex.: 1.1.1.1 ou google.com" aria-label="Host para ping">
              </label>
              <button class="btn btn-primary" id="ping-run" type="button">${icon('activity')} Executar ping</button>
            </div>
            <div class="tools-presets">
              ${presets.map((target) => `<button class="preset-chip" type="button" data-ping-target="${esc(target.value)}">${esc(target.label)} · ${esc(target.value)}</button>`).join('')}
            </div>
            <div id="ping-result">${pingResultHtml(savedPing)}</div>
          </div>
        </section>

        <section class="card tools-card">
          <div class="card-head">
            <div class="card-title">${icon('wifi')} Velocidade da internet</div>
            <span class="card-sub">Cloudflare</span>
          </div>
          <div class="card-body">
            <p class="tools-copy">Mede o download e o upload da conexão do servidor usando os endpoints públicos da Cloudflare. Nenhum dado da loja é enviado.</p>
            <div class="tools-form">
              <button class="btn btn-primary" id="speed-run" type="button">${icon('download')} Iniciar teste</button>
              <span class="form-hint" style="margin:0">O teste pode levar alguns segundos.</span>
            </div>
            <div id="speed-result">${speedResultHtml(savedSpeed)}</div>
          </div>
        </section>
      </div>

      <div class="tools-note">
        ${icon('info')}
        <span>O ping e o teste de velocidade usam a conexão do computador que executa o SENTINELA. Se a internet estiver indisponível, a ferramenta informa a falha sem afetar o inventário ou a operação local. As execuções ficam registradas na auditoria.</span>
      </div>
    </div>`;

  const page = document.getElementById('tools-page');
  if (!page) return;

  const pingInput = $('#ping-host', page);
  const pingButton = $('#ping-run', page);
  const speedButton = $('#speed-run', page);
  const pingOutput = $('#ping-result', page);
  const speedOutput = $('#speed-result', page);
  let pingBusy = false;
  let speedBusy = false;

  const runPing = async (host) => {
    if (pingBusy) return;
    const target = String(host || pingInput?.value || '').trim();
    if (!target) {
      pingInput?.focus();
      toast('warn', 'Informe um destino', 'Digite um IP ou domínio para executar o ping.');
      return;
    }
    pingBusy = true;
    setButtonLoading(pingButton, true, 'Testando...');
    if (pingOutput) {
      pingOutput.innerHTML = `<div class="tool-loading"><span class="spinner"></span> Executando ping em ${esc(target)}...</div>`;
    }
    try {
      const result = await api('/tools/ping', { method: 'POST', body: { host: target } });
      state.tools.ping = result;
      if (token !== state.viewToken) return;
      if (pingInput) pingInput.value = result.host;
      if (pingOutput) pingOutput.innerHTML = pingResultHtml(result);
      toast(
        result.reachable ? 'success' : 'warn',
        result.reachable ? 'Ping concluído' : 'Destino sem resposta',
        result.reachable
          ? `${result.host}: média de ${result.avg_ms} ms · perda de ${result.loss}%`
          : `${result.host} não respondeu ao ping.`,
      );
    } catch (error) {
      if (token !== state.viewToken) return;
      if (pingOutput) {
        pingOutput.innerHTML = `<div class="tool-result fail">
          <div class="tool-result-head"><span class="tool-state">${icon('alert')} Falha no ping</span></div>
          <p class="tool-error">${esc(error.message)}</p>
        </div>`;
      }
      toast('error', 'Falha no ping', error.message);
    } finally {
      pingBusy = false;
      if (token === state.viewToken) setButtonLoading(pingButton, false);
    }
  };

  const runSpeed = async () => {
    if (speedBusy) return;
    speedBusy = true;
    setButtonLoading(speedButton, true, 'Medindo...');
    if (speedOutput) {
      speedOutput.innerHTML = `<div class="tool-loading"><span class="spinner"></span> Testando download e upload...</div>
        <div class="tools-progress" role="progressbar" aria-label="Teste de velocidade em andamento"><i></i></div>`;
    }
    try {
      const result = await api('/tools/speedtest', { method: 'POST', body: { include_upload: true } });
      state.tools.speed = result;
      if (token !== state.viewToken) return;
      if (speedOutput) speedOutput.innerHTML = speedResultHtml(result);
      toast(
        'success',
        'Teste concluído',
        `Download ${mbps(result.download_mbps)} Mbps · upload ${mbps(result.upload_mbps)} Mbps`,
      );
    } catch (error) {
      if (token !== state.viewToken) return;
      if (speedOutput) {
        speedOutput.innerHTML = `<div class="tool-result fail">
          <div class="tool-result-head"><span class="tool-state">${icon('alert')} Falha no teste</span></div>
          <p class="tool-error">${esc(error.message)}</p>
        </div>`;
      }
      toast('error', 'Falha no teste de velocidade', error.message);
    } finally {
      speedBusy = false;
      if (token === state.viewToken) setButtonLoading(speedButton, false);
    }
  };

  pingButton?.addEventListener('click', () => runPing(pingInput?.value));
  pingInput?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    runPing(pingInput.value);
  });
  page.querySelectorAll('[data-ping-target]').forEach((button) => {
    button.addEventListener('click', () => {
      if (pingInput) pingInput.value = button.dataset.pingTarget;
      runPing(button.dataset.pingTarget);
    });
  });
  speedButton?.addEventListener('click', runSpeed);
}
