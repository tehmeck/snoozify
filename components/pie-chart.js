import { formatBytes, getDisplayHost } from '../shared/constants.js';

const SLICE_PALETTE = [
  '#6366f1', // indigo
  '#8b5cf6', // violet
  '#3b82f6', // blue
  '#06b6d4', // cyan
  '#f59e0b', // amber
  '#ec4899', // pink
  '#f97316', // orange
  '#64748b'  // slate (other)
];

const FREED_COLOR = '#10b981'; // emerald
const FREE_RAM_COLOR = '#334155'; // muted slate

function truncateLabel(text, max = 26) {
  if (!text) return 'Untitled';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function buildPieSlices(mode, tabs, systemMemory = null, includeFreed = true) {
  const safeTabs = Array.isArray(tabs) ? tabs : [];
  const awakeTabs = safeTabs.filter((t) => !t.discarded);
  const snoozedTabs = safeTabs.filter((t) => t.discarded);

  if (mode === 'domains') {
    const byDomain = new Map();
    for (const tab of awakeTabs) {
      const domain = getDisplayHost(tab.url);
      const entry = byDomain.get(domain) || { domain, bytes: 0, count: 0 };
      entry.bytes += tab.memoryBytes || 0;
      entry.count += 1;
      byDomain.set(domain, entry);
    }

    const sorted = Array.from(byDomain.values())
      .filter((d) => d.bytes > 0)
      .sort((a, b) => b.bytes - a.bytes);

    const top = sorted.slice(0, 7);
    const rest = sorted.slice(7);

    const slices = top.map((item, idx) => ({
      id: `domain:${item.domain}`,
      label: truncateLabel(item.domain, 28),
      sublabel: `${item.count} ${item.count === 1 ? 'tab' : 'tabs'}`,
      value: item.bytes,
      color: SLICE_PALETTE[idx % (SLICE_PALETTE.length - 1)],
      type: 'domain',
      domain: item.domain
    }));

    if (rest.length > 0) {
      const otherBytes = rest.reduce((sum, r) => sum + r.bytes, 0);
      const otherCount = rest.reduce((sum, r) => sum + r.count, 0);
      slices.push({
        id: 'domain:__other__',
        label: `Other Domains (${rest.length})`,
        sublabel: `${otherCount} tabs`,
        value: otherBytes,
        color: SLICE_PALETTE[7],
        type: 'other'
      });
    }

    return slices;
  }

  if (mode === 'system' && systemMemory && systemMemory.capacity > 0) {
    const activeTabsBytes = awakeTabs.reduce((sum, t) => sum + (t.memoryBytes || 0), 0);
    const clampedTabsBytes = Math.min(activeTabsBytes, systemMemory.usedCapacity);
    const otherUsedBytes = Math.max(0, systemMemory.usedCapacity - clampedTabsBytes);
    const availableBytes = Math.max(0, systemMemory.availableCapacity);

    return [
      {
        id: 'sys:tabs',
        label: 'Active Chrome Tabs (Est.)',
        sublabel: `${awakeTabs.length} awake tabs`,
        value: clampedTabsBytes,
        color: SLICE_PALETTE[0],
        type: 'system'
      },
      {
        id: 'sys:other',
        label: 'Other Apps & Browser',
        sublabel: 'OS, Chrome UI, other apps',
        value: otherUsedBytes,
        color: SLICE_PALETTE[4],
        type: 'system'
      },
      {
        id: 'sys:free',
        label: 'Available System RAM',
        sublabel: 'Free memory',
        value: availableBytes,
        color: FREED_COLOR,
        type: 'system'
      }
    ].filter((s) => s.value > 0);
  }

  // Default: 'tabs'
  const sortedAwake = [...awakeTabs]
    .filter((t) => (t.memoryBytes || 0) > 0)
    .sort((a, b) => (b.memoryBytes || 0) - (a.memoryBytes || 0));

  const top = sortedAwake.slice(0, 7);
  const rest = sortedAwake.slice(7);

  const slices = top.map((tab, idx) => ({
    id: `tab:${tab.id}`,
    label: truncateLabel(tab.title || getDisplayHost(tab.url), 28),
    sublabel: getDisplayHost(tab.url),
    value: tab.memoryBytes || 0,
    color: SLICE_PALETTE[idx % (SLICE_PALETTE.length - 1)],
    type: 'tab',
    tabId: tab.id
  }));

  if (rest.length > 0) {
    const otherBytes = rest.reduce((sum, t) => sum + (t.memoryBytes || 0), 0);
    slices.push({
      id: 'tab:__other__',
      label: `Other Active Tabs (${rest.length})`,
      sublabel: 'Combined estimate',
      value: otherBytes,
      color: SLICE_PALETTE[7],
      type: 'other'
    });
  }

  if (includeFreed && snoozedTabs.length > 0) {
    const freedBytes = snoozedTabs.reduce((sum, t) => sum + (t.snoozedMemoryBytes || 0), 0);
    if (freedBytes > 0) {
      slices.push({
        id: 'tab:__freed__',
        label: `Freed by Snoozed (${snoozedTabs.length})`,
        sublabel: 'Memory reclaimed (using 0 MB)',
        value: freedBytes,
        color: FREED_COLOR,
        type: 'freed'
      });
    }
  }

  return slices;
}

export class MemoryPieChart {
  constructor(canvas, tooltipEl, legendEl, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.tooltipEl = tooltipEl;
    this.legendEl = legendEl;
    this.onSliceClick = options.onSliceClick || null;
    this.slices = [];
    this.arcs = [];
    this.total = 0;
    this.hoveredIndex = -1;
    this.centerLabel = '';
    this.centerSublabel = '';

    this.handleMouseMove = this.handleMouseMove.bind(this);
    this.handleMouseLeave = this.handleMouseLeave.bind(this);
    this.handleClick = this.handleClick.bind(this);

    this.canvas.addEventListener('mousemove', this.handleMouseMove);
    this.canvas.addEventListener('mouseleave', this.handleMouseLeave);
    this.canvas.addEventListener('click', this.handleClick);
  }

  update(slices, { centerLabel = '', centerSublabel = '' } = {}) {
    this.slices = Array.isArray(slices) ? slices.filter((s) => s.value > 0) : [];
    this.total = this.slices.reduce((sum, s) => sum + s.value, 0);
    this.centerLabel = centerLabel || formatBytes(this.total);
    this.centerSublabel = centerSublabel;
    this.hoveredIndex = -1;
    this.hideTooltip();
    this.render();
    this.renderLegend();
  }

  render() {
    const rect = this.canvas.getBoundingClientRect();
    const size = Math.max(200, Math.min(rect.width || 260, rect.height || 260));
    const dpr = window.devicePixelRatio || 1;

    this.canvas.width = Math.round(size * dpr);
    this.canvas.height = Math.round(size * dpr);
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    const cx = size / 2;
    const cy = size / 2;
    const outerR = size * 0.43;
    const innerR = outerR * 0.62;

    const styles = getComputedStyle(document.documentElement);
    const textPrimary = styles.getPropertyValue('--text-primary').trim() || '#f1f5f9';
    const textMuted = styles.getPropertyValue('--text-muted').trim() || '#94a3b8';
    const cardBg = styles.getPropertyValue('--bg-surface').trim() || '#1e293b';

    this.arcs = [];

    if (this.slices.length === 0 || this.total <= 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
      ctx.arc(cx, cy, innerR, 0, Math.PI * 2, true);
      ctx.fillStyle = FREE_RAM_COLOR;
      ctx.globalAlpha = 0.25;
      ctx.fill();
      ctx.globalAlpha = 1;

      ctx.fillStyle = textPrimary;
      ctx.font = '700 18px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('0 MB', cx, cy - 8);

      ctx.fillStyle = textMuted;
      ctx.font = '500 12px system-ui, -apple-system, sans-serif';
      ctx.fillText('No active data', cx, cy + 12);
      return;
    }

    let startAngle = -Math.PI / 2;
    const gap = this.slices.length > 1 ? 0.018 : 0;

    this.slices.forEach((slice, index) => {
      const fraction = slice.value / this.total;
      const sweep = Math.max(0.004, fraction * Math.PI * 2);
      const endAngle = startAngle + sweep;
      const isHovered = index === this.hoveredIndex;
      const expand = isHovered ? 6 : 0;

      const midAngle = (startAngle + endAngle) / 2;
      const ox = Math.cos(midAngle) * expand;
      const oy = Math.sin(midAngle) * expand;

      ctx.beginPath();
      ctx.arc(cx + ox, cy + oy, outerR, startAngle + gap / 2, Math.max(startAngle + gap / 2, endAngle - gap / 2));
      ctx.arc(cx + ox, cy + oy, innerR, Math.max(startAngle + gap / 2, endAngle - gap / 2), startAngle + gap / 2, true);
      ctx.closePath();

      ctx.fillStyle = slice.color;
      ctx.globalAlpha = this.hoveredIndex === -1 || isHovered ? 1 : 0.55;
      ctx.fill();
      ctx.globalAlpha = 1;

      if (this.slices.length > 1) {
        ctx.strokeStyle = cardBg;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      this.arcs.push({ startAngle, endAngle, innerR, outerR, cx, cy, slice });
      startAngle = endAngle;
    });

    // Center text
    const activeSlice = this.hoveredIndex >= 0 ? this.slices[this.hoveredIndex] : null;
    const mainText = activeSlice ? formatBytes(activeSlice.value) : this.centerLabel;
    const subText = activeSlice
      ? `${((activeSlice.value / this.total) * 100).toFixed(1)}%`
      : this.centerSublabel || 'Total';

    ctx.fillStyle = textPrimary;
    ctx.font = '700 20px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(mainText, cx, cy - 8);

    ctx.fillStyle = textMuted;
    ctx.font = '500 12px system-ui, -apple-system, sans-serif';
    ctx.fillText(subText, cx, cy + 14);
  }

  renderLegend() {
    if (!this.legendEl) return;
    this.legendEl.innerHTML = '';

    if (this.slices.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'legend-empty';
      empty.textContent = 'No memory data to display yet.';
      this.legendEl.appendChild(empty);
      return;
    }

    this.slices.forEach((slice, index) => {
      const pct = this.total > 0 ? ((slice.value / this.total) * 100).toFixed(1) : '0.0';
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'legend-item';
      item.dataset.index = String(index);

      const dot = document.createElement('span');
      dot.className = 'legend-dot';
      dot.style.backgroundColor = slice.color;

      const textWrap = document.createElement('span');
      textWrap.className = 'legend-text';

      const title = document.createElement('span');
      title.className = 'legend-label';
      title.textContent = slice.label;

      textWrap.appendChild(title);
      if (slice.sublabel) {
        const sub = document.createElement('span');
        sub.className = 'legend-sub';
        sub.textContent = slice.sublabel;
        textWrap.appendChild(sub);
      }

      const value = document.createElement('span');
      value.className = 'legend-value';
      value.textContent = `${formatBytes(slice.value)} · ${pct}%`;

      item.appendChild(dot);
      item.appendChild(textWrap);
      item.appendChild(value);

      item.addEventListener('mouseenter', () => {
        this.hoveredIndex = index;
        this.render();
      });
      item.addEventListener('mouseleave', () => {
        this.hoveredIndex = -1;
        this.render();
      });
      item.addEventListener('click', () => {
        if (this.onSliceClick) this.onSliceClick(slice);
      });

      this.legendEl.appendChild(item);
    });
  }

  hitTest(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (this.arcs.length === 0) return -1;

    const { cx, cy, innerR, outerR } = this.arcs[0];
    const dx = x - cx;
    const dy = y - cy;
    const dist = Math.hypot(dx, dy);
    if (dist < innerR - 4 || dist > outerR + 10) return -1;

    let angle = Math.atan2(dy, dx);
    if (angle < -Math.PI / 2) {
      angle += Math.PI * 2;
    }

    for (let i = 0; i < this.arcs.length; i++) {
      const arc = this.arcs[i];
      if (angle >= arc.startAngle && angle <= arc.endAngle) {
        return i;
      }
    }
    return -1;
  }

  handleMouseMove(event) {
    const idx = this.hitTest(event.clientX, event.clientY);
    if (idx !== this.hoveredIndex) {
      this.hoveredIndex = idx;
      this.render();
    }

    if (idx >= 0 && this.tooltipEl) {
      const slice = this.slices[idx];
      const pct = ((slice.value / this.total) * 100).toFixed(1);
      this.tooltipEl.innerHTML = '';

      const title = document.createElement('div');
      title.className = 'tooltip-title';
      title.textContent = slice.label;

      const meta = document.createElement('div');
      meta.className = 'tooltip-meta';
      meta.textContent = `${formatBytes(slice.value)} (${pct}%)`;

      this.tooltipEl.appendChild(title);
      this.tooltipEl.appendChild(meta);

      if (slice.sublabel) {
        const sub = document.createElement('div');
        sub.className = 'tooltip-sub';
        sub.textContent = slice.sublabel;
        this.tooltipEl.appendChild(sub);
      }

      const parentRect = this.canvas.parentElement.getBoundingClientRect();
      this.tooltipEl.style.left = `${event.clientX - parentRect.left + 14}px`;
      this.tooltipEl.style.top = `${event.clientY - parentRect.top - 10}px`;
      this.tooltipEl.classList.add('visible');
      this.canvas.style.cursor = 'pointer';
    } else {
      this.hideTooltip();
      this.canvas.style.cursor = 'default';
    }
  }

  handleMouseLeave() {
    this.hoveredIndex = -1;
    this.hideTooltip();
    this.render();
  }

  handleClick(event) {
    const idx = this.hitTest(event.clientX, event.clientY);
    if (idx >= 0 && this.onSliceClick) {
      this.onSliceClick(this.slices[idx]);
    }
  }

  hideTooltip() {
    if (this.tooltipEl) {
      this.tooltipEl.classList.remove('visible');
    }
  }
}
