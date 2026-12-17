/* Mapa da rede: grafo force-directed em SVG, com zoom, pan e arraste. */

import { deviceIcon, esc, typeLabel } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';

function svgEl(name, attrs = {}) {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== undefined && value !== null) node.setAttribute(key, String(value));
  }
  return node;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function truncate(value, limit) {
  const text = String(value || '');
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

export class NetworkMap {
  constructor(svg, { onSelect = null } = {}) {
    this.svg = svg;
    this.onSelect = onSelect;
    this.nodes = [];
    this.links = [];
    this.nodeById = new Map();
    this.groupBy = 'sector';
    this.filterType = '';
    this.filterStatus = '';
    this.search = '';
    this.width = 800;
    this.height = 560;
    this.scale = 1;
    this.pan = { x: 0, y: 0 };
    this.alpha = 0;
    this.raf = null;
    this.dragging = null;
    this.panning = null;
    this.selectedId = null;
    this.destroyed = false;
    this.hasFit = false;
    this.tooltip = null;
    this.ac = new AbortController();
    this._setup();
  }

  _setup() {
    this.svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    this.svg.innerHTML = `
      <defs>
        <linearGradient id="gwGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#b45309"/>
          <stop offset="1" stop-color="#d90429"/>
        </linearGradient>
        <radialGradient id="gwAura" cx="50%" cy="50%" r="50%">
          <stop offset="0" stop-color="#d90429" stop-opacity=".14"/>
          <stop offset="1" stop-color="#d90429" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <g class="map-viewport">
        <g class="map-links"></g>
        <g class="map-nodes"></g>
      </g>`;
    this.viewport = this.svg.querySelector('.map-viewport');
    this.linksLayer = this.svg.querySelector('.map-links');
    this.nodesLayer = this.svg.querySelector('.map-nodes');

    this._resetDimensions();
    this._applyTransform();

    const shell = this.svg.closest('.map-shell');
    this.tooltip = document.createElement('div');
    this.tooltip.className = 'map-tooltip';
    if (shell) shell.appendChild(this.tooltip);

    this._bindEvents();
    this._resizeObserver = new ResizeObserver(() => this._onResize());
    this._resizeObserver.observe(this.svg);
  }

  _resetDimensions() {
    const rect = this.svg.getBoundingClientRect();
    this.width = Math.max(320, Math.round(rect.width || this.svg.clientWidth || 800));
    this.height = Math.max(320, Math.round(rect.height || this.svg.clientHeight || 560));
    this.svg.setAttribute('viewBox', `${-this.width / 2} ${-this.height / 2} ${this.width} ${this.height}`);
  }

  _bindEvents() {
    const { signal } = this.ac;
    this.svg.addEventListener('pointerdown', (event) => this._onPointerDown(event), { signal });
    this.svg.addEventListener('pointermove', (event) => this._onPointerMove(event), { signal });
    this.svg.addEventListener('pointerup', (event) => this._onPointerUp(event), { signal });
    this.svg.addEventListener('pointercancel', (event) => this._onPointerUp(event), { signal });
    this.svg.addEventListener('wheel', (event) => this._onWheel(event), { passive: false, signal });
    this.svg.addEventListener('dblclick', () => this.fitView(), { signal });
  }

  _onResize() {
    if (this.destroyed) return;
    const oldWidth = this.width;
    const oldHeight = this.height;
    this._resetDimensions();
    if (this.width !== oldWidth || this.height !== oldHeight) {
      this._applyTransform();
      if (!this.hasFit) this.fitView();
    }
  }

  _applyTransform() {
    this.viewport.setAttribute(
      'transform',
      `translate(${this.pan.x.toFixed(2)} ${this.pan.y.toFixed(2)}) scale(${this.scale.toFixed(4)})`,
    );
    this.svg.classList.toggle('labels-hidden', this.scale < 0.75);
  }

  _screenToWorld(clientX, clientY) {
    const rect = this.svg.getBoundingClientRect();
    const sx = clientX - rect.left - rect.width / 2;
    const sy = clientY - rect.top - rect.height / 2;
    return {
      x: (sx - this.pan.x) / this.scale,
      y: (sy - this.pan.y) / this.scale,
      sx,
      sy,
    };
  }

  _onWheel(event) {
    event.preventDefault();
    const { sx, sy } = this._screenToWorld(event.clientX, event.clientY);
    const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
    const next = clamp(this.scale * factor, 0.32, 2.8);
    if (next === this.scale) return;
    const worldX = (sx - this.pan.x) / this.scale;
    const worldY = (sy - this.pan.y) / this.scale;
    this.scale = next;
    this.pan.x = sx - worldX * this.scale;
    this.pan.y = sy - worldY * this.scale;
    this.hasFit = true;
    this._applyTransform();
  }

  _onPointerDown(event) {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    const nodeElement = event.target.closest('.map-node');
    this.svg.setPointerCapture?.(event.pointerId);

    if (nodeElement) {
      const node = this.nodeById.get(nodeElement.dataset.id);
      if (!node || node.kind === 'gateway') {
        if (node?.kind === 'gateway') this._selectNode(node);
        return;
      }
      const point = this._screenToWorld(event.clientX, event.clientY);
      this.dragging = {
        node,
        offsetX: node.x - point.x,
        offsetY: node.y - point.y,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
      };
      node.fixed = true;
      this.alpha = Math.max(this.alpha, 0.6);
      this.svg.classList.add('dragging-node');
      this._start();
    } else {
      this.panning = {
        startX: event.clientX,
        startY: event.clientY,
        panX: this.pan.x,
        panY: this.pan.y,
        moved: false,
      };
      this.svg.classList.add('panning');
    }
    event.preventDefault();
  }

  _onPointerMove(event) {
    if (this.dragging) {
      const point = this._screenToWorld(event.clientX, event.clientY);
      const node = this.dragging.node;
      node.x = point.x + this.dragging.offsetX;
      node.y = point.y + this.dragging.offsetY;
      node.vx = 0;
      node.vy = 0;
      if (Math.abs(event.clientX - this.dragging.startX) > 3
        || Math.abs(event.clientY - this.dragging.startY) > 3) {
        this.dragging.moved = true;
      }
      this.alpha = Math.max(this.alpha, 0.5);
      this._render();
      this._start();
      return;
    }
    if (this.panning) {
      const dx = event.clientX - this.panning.startX;
      const dy = event.clientY - this.panning.startY;
      this.pan.x = this.panning.panX + dx;
      this.pan.y = this.panning.panY + dy;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) this.panning.moved = true;
      this.hasFit = true;
      this._applyTransform();
      return;
    }
    const nodeElement = event.target.closest?.('.map-node');
    if (nodeElement) this._showTooltip(nodeElement.dataset.id, event);
  }

  _onPointerUp(event) {
    if (this.dragging) {
      const { node, moved } = this.dragging;
      node.fixed = false;
      this.dragging = null;
      this.svg.classList.remove('dragging-node');
      if (!moved) this._selectNode(node);
      else this.alpha = Math.max(this.alpha, 0.2);
      this._start();
      return;
    }
    if (this.panning) {
      const moved = this.panning.moved;
      this.panning = null;
      this.svg.classList.remove('panning');
      if (!moved) {
        this.selectedId = null;
        this._updateSelection();
        this.onSelect?.(null);
      }
    }
  }

  _showTooltip(id, event) {
    const node = this.nodeById.get(id);
    if (!node || !node.data) return;
    const shell = this.svg.closest('.map-shell');
    if (!shell) return;
    const rect = shell.getBoundingClientRect();
    const data = node.data;
    const status = node.kind === 'hub'
      ? `${node.childrenCount} dispositivo(s)`
      : node.kind === 'gateway'
        ? 'Concentrador da rede'
        : (data.online ? 'Online' : 'Offline');
    this.tooltip.innerHTML = `<strong>${esc(node.label)}</strong><small>${esc(data?.ip || '')}${data?.ip ? ' · ' : ''}${esc(status)}</small>`;
    this.tooltip.style.left = `${event.clientX - rect.left}px`;
    this.tooltip.style.top = `${event.clientY - rect.top}px`;
    this.tooltip.classList.add('show');
  }

  _hideTooltip() {
    this.tooltip?.classList.remove('show');
  }

  _selectNode(node) {
    if (!node || node.kind === 'hub') {
      this.selectedId = null;
      this._updateSelection();
      this.onSelect?.(null);
      return;
    }
    this.selectedId = node.id;
    this._updateSelection();
    this.onSelect?.(node);
  }

  _updateSelection() {
    for (const node of this.nodes) {
      node.el?.classList.toggle('node-selected', node.id === this.selectedId);
    }
    for (const link of this.links) {
      link.el?.classList.toggle(
        'link-selected',
        link.source.id === this.selectedId || link.target.id === this.selectedId,
      );
    }
  }

  setData(payload) {
    this.payload = payload || { nodes: [], gateway: '' };
    this._build();
  }

  setGrouping(mode) {
    if (mode !== 'sector' && mode !== 'type') return;
    if (this.groupBy === mode) return;
    this.groupBy = mode;
    this._build();
  }

  setFilters({ type = '', status = '', search = '' } = {}) {
    this.filterType = type;
    this.filterStatus = status;
    this.search = search;
    this._applyVisibility();
  }

  _build() {
    if (this.destroyed) return;
    this._hideTooltip();
    this.nodesLayer.innerHTML = '';
    this.linksLayer.innerHTML = '';
    this.nodes = [];
    this.links = [];
    this.nodeById.clear();
    this.alpha = 1;
    this.hasFit = false;

    const assets = [...(this.payload?.nodes || [])];
    const groups = new Map();
    for (const asset of assets) {
      const key = (this.groupBy === 'sector' ? asset.sector : asset.device_type) || 'Sem definição';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(asset);
    }
    const groupEntries = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);

    const gateway = {
      id: 'gateway',
      kind: 'gateway',
      label: 'GATEWAY',
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      r: 29,
      fixed: true,
      data: { ip: this.payload?.gateway || '', online: true },
    };
    this._addNode(gateway);

    const hubRadius = groupEntries.length <= 1 ? 165 : groupEntries.length === 2 ? 185 : 215;
    const startAngle = -Math.PI / 2;

    groupEntries.forEach(([key, items], index) => {
      const angle = startAngle + (index / Math.max(groupEntries.length, 1)) * Math.PI * 2;
      const hubX = Math.cos(angle) * hubRadius;
      const hubY = Math.sin(angle) * hubRadius;
      const hub = {
        id: `hub:${key}`,
        kind: 'hub',
        label: this.groupBy === 'sector' ? key : typeLabel(key),
        key,
        x: hubX,
        y: hubY,
        vx: 0,
        vy: 0,
        r: 23,
        anchorX: hubX,
        anchorY: hubY,
        childrenCount: items.length,
        data: null,
      };
      this._addNode(hub);
      this._addLink(gateway, hub, 'hub');

      const count = items.length;
      const ring = 76 + Math.min(88, count * 8);
      items.forEach((asset, itemIndex) => {
        const spread = (itemIndex / Math.max(count, 1)) * Math.PI * 2;
        const jitterSeed = (asset.id * 37) % 100;
        const jitter = ((jitterSeed / 100) - 0.5) * 14;
        const dist = ring + jitter;
        const itemAngle = angle + spread + (count === 1 ? 0 : 0.18);
        const node = {
          id: `asset:${asset.id}`,
          kind: 'device',
          label: asset.label || asset.hostname || asset.ip || `Ativo ${asset.id}`,
          x: hubX + Math.cos(itemAngle) * dist,
          y: hubY + Math.sin(itemAngle) * dist,
          vx: 0,
          vy: 0,
          r: 16,
          fixed: false,
          data: asset,
          hubId: hub.id,
        };
        this._addNode(node);
        this._addLink(hub, node, 'device');
      });
    });

    this._render();
    this.fitView();
    this._applyVisibility();
    this._updateSelection();
    this._start();
  }

  _addNode(node) {
    const isHub = node.kind === 'hub';
    const isGateway = node.kind === 'gateway';
    const online = node.kind === 'device' ? Boolean(node.data?.online) : true;
    const group = svgEl('g', {
      class: `map-node ${isHub ? 'hub-node' : ''} ${isGateway ? 'gateway-node' : ''} ${isHub || isGateway ? '' : (online ? 'node-online' : 'node-offline')}`,
      'data-id': node.id,
      tabindex: isHub ? '-1' : '0',
      role: isHub ? 'presentation' : 'button',
      'aria-label': node.kind === 'device'
        ? `${node.label}, ${node.data?.ip || 'sem IP'}, ${online ? 'online' : 'offline'}`
        : node.label,
    });

    if (isGateway) {
      group.innerHTML = `
        <circle class="gw-ring" r="42" fill="url(#gwAura)"/>
        <circle class="gw-ring" r="33" fill="none"/>
        <circle class="gw-core" r="27"/>
        <use class="gw-icon" href="#i-shield" x="-13" y="-13" width="26" height="26"/>
        <text class="gw-label" y="52">GATEWAY</text>
        <text class="gw-sub" y="64">${esc(node.data?.ip || 'rede local')}</text>`;
    } else if (isHub) {
      group.innerHTML = `
        <circle class="hub-ring" r="30"/>
        <circle class="hub-core" r="22"/>
        <text class="hub-count" y="4">${node.childrenCount}</text>
        <text class="hub-label" y="43">${esc(truncate(node.label, 19))}</text>
        <text class="hub-count" y="53">${this.groupBy === 'sector' ? 'ativos' : 'dispositivos'}</text>`;
    } else {
      const iconSize = 15;
      group.innerHTML = `
        <circle class="node-halo" r="${node.r + 10}"/>
        <circle class="node-core" r="${node.r}"/>
        <use class="node-icon" href="#i-${deviceIcon(node.data?.device_type)}" x="${-iconSize}" y="${-iconSize}" width="${iconSize * 2}" height="${iconSize * 2}"/>
        <circle class="node-status" cx="11" cy="-11" r="4"/>
        <text class="node-label" y="${node.r + 13}">${esc(truncate(node.label, 20))}</text>
        <text class="node-label-sub" y="${node.r + 22}">${esc(node.data?.ip || '')}</text>`;
    }

    group.addEventListener('pointerenter', (event) => this._showTooltip(node.id, event));
    group.addEventListener('pointerleave', () => this._hideTooltip());
    group.addEventListener('pointermove', (event) => this._showTooltip(node.id, event));
    if (!isHub) {
      group.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          this._selectNode(node);
        }
      });
    }

    this.nodesLayer.appendChild(group);
    node.el = group;
    this.nodes.push(node);
    this.nodeById.set(node.id, node);
    return node;
  }

  _addLink(source, target, kind) {
    const path = svgEl('path', {
      class: `map-link ${kind === 'hub' ? 'link-hub' : (target.data?.online ? 'link-online' : 'link-offline')}`,
    });
    this.linksLayer.appendChild(path);
    const link = { source, target, kind, el: path, rest: kind === 'hub' ? 215 : 96 };
    this.links.push(link);
    return link;
  }

  _applyVisibility() {
    const query = this.search.trim().toLowerCase();
    const type = this.filterType;
    const status = this.filterStatus;
    const visibleGroups = new Set();

    for (const node of this.nodes) {
      if (node.kind !== 'device') continue;
      const data = node.data || {};
      let visible = true;
      if (type && data.device_type !== type) visible = false;
      if (status === 'online' && !data.online) visible = false;
      if (status === 'offline' && data.online) visible = false;
      if (query) {
        const haystack = [
          data.label, data.hostname, data.ip, data.mac, data.brand, data.model,
          data.sector, data.responsible, data.location, data.type_label,
        ].join(' ').toLowerCase();
        if (!haystack.includes(query)) visible = false;
      }
      node.visible = visible;
      if (visible) visibleGroups.add(node.hubId);
      node.el?.classList.toggle('node-dim', !visible);
      if (node.el) node.el.style.pointerEvents = visible ? '' : 'none';
    }

    const filtering = Boolean(type || status || query);
    for (const node of this.nodes) {
      if (node.kind === 'hub') {
        const visible = !filtering || visibleGroups.has(node.id);
        node.el?.classList.toggle('node-dim', !visible);
        node.el.style.pointerEvents = visible ? '' : 'none';
      }
    }

    for (const link of this.links) {
      const sourceVisible = link.source.kind === 'hub'
        ? !link.source.el?.classList.contains('node-dim')
        : link.source.visible !== false;
      const targetVisible = link.target.visible !== false
        && !link.target.el?.classList.contains('node-dim');
      const dim = !sourceVisible || !targetVisible;
      link.el.classList.toggle('node-dim', dim);
      link.el.style.opacity = dim ? '0.12' : '';
    }
  }

  fitView() {
    if (!this.nodes.length) return;
    const gatewayNode = this.nodeById.get('gateway');
    const devices = this.nodes.filter((node) => node.kind !== 'hub');
    if (!devices.length) {
      this.scale = 1;
      this.pan = { x: 0, y: 0 };
      this._applyTransform();
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of devices) {
      minX = Math.min(minX, node.x - node.r);
      minY = Math.min(minY, node.y - node.r);
      maxX = Math.max(maxX, node.x + node.r);
      maxY = Math.max(maxY, node.y + node.r);
    }
    if (gatewayNode) {
      minX = Math.min(minX, gatewayNode.x - 40);
      minY = Math.min(minY, gatewayNode.y - 40);
      maxX = Math.max(maxX, gatewayNode.x + 40);
      maxY = Math.max(maxY, gatewayNode.y + 70);
    }
    const boundsWidth = Math.max(240, maxX - minX + 140);
    const boundsHeight = Math.max(240, maxY - minY + 150);
    this.scale = clamp(Math.min(this.width / boundsWidth, this.height / boundsHeight), 0.42, 1.12);
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    this.pan = { x: -centerX * this.scale, y: -centerY * this.scale };
    this.hasFit = true;
    this._applyTransform();
  }

  zoomBy(factor) {
    const next = clamp(this.scale * factor, 0.32, 2.8);
    this.pan.x = 0 - (0 - this.pan.x) * (next / this.scale);
    this.pan.y = 0 - (0 - this.pan.y) * (next / this.scale);
    this.scale = next;
    this.hasFit = true;
    this._applyTransform();
  }

  resetView() {
    this.fitView();
  }

  focusOnAsset(assetId) {
    const node = this.nodeById.get(`asset:${assetId}`);
    if (!node) return;
    this.selectedId = node.id;
    this._updateSelection();
    this.pan.x = -node.x * this.scale;
    this.pan.y = -node.y * this.scale;
    this._applyTransform();
    this.onSelect?.(node);
  }

  _start() {
    if (this.raf || this.destroyed) return;
    this.raf = requestAnimationFrame(() => this._tick());
  }

  _tick() {
    this.raf = null;
    if (this.destroyed) return;
    const interacting = Boolean(this.dragging || this.panning);
    if (this.alpha > 0.018 || interacting) {
      this._simulate();
      this._render();
      this.alpha *= 0.9925;
      this._start();
    } else {
      this._render();
    }
  }

  _simulate() {
    const alpha = this.alpha;
    for (const node of this.nodes) {
      node.fx = 0;
      node.fy = 0;
    }

    for (const link of this.links) {
      const dx = link.target.x - link.source.x;
      const dy = link.target.y - link.source.y;
      const dist = Math.hypot(dx, dy) || 0.001;
      const force = (dist - link.rest) * 0.018 * alpha;
      const ux = dx / dist;
      const uy = dy / dist;
      if (!link.source.fixed) {
        link.source.fx += ux * force;
        link.source.fy += uy * force;
      }
      if (!link.target.fixed) {
        link.target.fx -= ux * force;
        link.target.fy -= uy * force;
      }
    }

    for (let i = 0; i < this.nodes.length; i += 1) {
      const a = this.nodes[i];
      for (let j = i + 1; j < this.nodes.length; j += 1) {
        const b = this.nodes[j];
        if (a.fixed && b.fixed) continue;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy);
        if (dist < 0.01) {
          dx = (i % 2 ? 1 : -1) * 0.5;
          dy = (j % 2 ? 1 : -1) * 0.5;
          dist = 0.7;
        }
        const ux = dx / dist;
        const uy = dy / dist;

        const repulsion = (1050 / (dist * dist)) * alpha;
        if (!a.fixed) {
          a.fx -= ux * repulsion;
          a.fy -= uy * repulsion;
        }
        if (!b.fixed) {
          b.fx += ux * repulsion;
          b.fy += uy * repulsion;
        }

        const minDist = a.r + b.r + 9;
        if (dist < minDist) {
          const push = (minDist - dist) * 0.2;
          if (!a.fixed) {
            a.fx -= ux * push;
            a.fy -= uy * push;
          }
          if (!b.fixed) {
            b.fx += ux * push;
            b.fy += uy * push;
          }
        }
      }
    }

    for (const node of this.nodes) {
      if (node.fixed) {
        node.vx = 0;
        node.vy = 0;
        continue;
      }
      if (node.kind === 'hub') {
        node.fx += (node.anchorX - node.x) * 0.014 * alpha;
        node.fy += (node.anchorY - node.y) * 0.014 * alpha;
      }
      node.vx = (node.vx + node.fx) * 0.84;
      node.vy = (node.vy + node.fy) * 0.84;
      node.vx = clamp(node.vx, -7, 7);
      node.vy = clamp(node.vy, -7, 7);
      node.x += node.vx * alpha;
      node.y += node.vy * alpha;
    }
  }

  _render() {
    for (const node of this.nodes) {
      node.el?.setAttribute('transform', `translate(${node.x.toFixed(2)} ${node.y.toFixed(2)})`);
    }
    for (const link of this.links) {
      const { source, target } = link;
      const dx = target.x - source.x;
      const dy = target.y - source.y;
      const dist = Math.hypot(dx, dy) || 1;
      const curve = (link.kind === 'hub' ? 12 : 5) * (source.id.length % 2 === 0 ? 1 : -1);
      const mx = (source.x + target.x) / 2 + (-dy / dist) * curve;
      const my = (source.y + target.y) / 2 + (dx / dist) * curve;
      link.el.setAttribute(
        'd',
        `M${source.x.toFixed(2)} ${source.y.toFixed(2)} Q${mx.toFixed(2)} ${my.toFixed(2)} ${target.x.toFixed(2)} ${target.y.toFixed(2)}`,
      );
    }
  }

  destroy() {
    this.destroyed = true;
    this.ac.abort();
    if (this.raf) cancelAnimationFrame(this.raf);
    this._resizeObserver?.disconnect();
    this.tooltip?.remove();
    this.tooltip = null;
    this.svg.innerHTML = '';
    this.nodes = [];
    this.links = [];
    this.nodeById.clear();
  }
}
