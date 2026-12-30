export const STORAGE_KEYS = {
  SETTINGS: 'settings',
  TAB_META: 'tabMeta',
  STATS: 'stats'
};

export const DEFAULT_SETTINGS = {
  autoSleepEnabled: true,
  autoSleepMinutes: 30,
  minAwakeTabs: 2,
  ramThresholdPercent: 0,
  protectPinned: true,
  protectAudible: true,
  protectUnsavedForms: true,
  protectActiveAllWindows: true,
  protectGrouped: false,
  manualRespectExclusions: false,
  syncAutoDiscardable: true,
  whitelist: [],
  leftClickAction: 'snooze-current', // 'snooze-current' | 'snooze-others' | 'popup'
  activeTabSwitchBehavior: 'nearest', // 'nearest' | 'mru' | 'newtab'
  showBadge: true,
  theme: 'system' // 'system' | 'dark' | 'light'
};

export const DEFAULT_STATS = {
  totalSnoozedCount: 0,
  totalWokenCount: 0,
  peakSavedBytes: 0,
  lastAutoSleepAt: null
};

export function isDiscardableUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'file:';
  } catch {
    return false;
  }
}

export function getHostname(url) {
  if (!url || typeof url !== 'string') return '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.hostname.toLowerCase();
    }
    return '';
  } catch {
    return '';
  }
}

export function getDisplayHost(url) {
  if (!url || typeof url !== 'string') return 'New Tab';
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.hostname.replace(/^www\./i, '').toLowerCase();
    }
    if (parsed.protocol === 'file:') return 'local file';
    if (parsed.protocol === 'chrome:') return `chrome://${parsed.hostname || 'page'}`;
    if (parsed.protocol === 'chrome-extension:') return 'extension';
    return parsed.protocol.replace(/:$/, '');
  } catch {
    return 'unknown';
  }
}

export function normalizeWhitelistEntry(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let entry = raw.trim().toLowerCase();
  if (!entry) return '';
  if (entry.includes('://')) {
    try {
      entry = new URL(entry).hostname.toLowerCase();
    } catch {
      // keep trimmed raw string
    }
  }
  entry = entry.replace(/^www\./, '').split('/')[0].trim();
  return entry;
}

export function isWhitelisted(url, whitelist) {
  if (!url || !Array.isArray(whitelist) || whitelist.length === 0) return false;
  const host = getHostname(url).replace(/^www\./, '');
  const lowerUrl = url.toLowerCase();

  return whitelist.some((raw) => {
    const entry = normalizeWhitelistEntry(raw);
    if (!entry) return false;
    if (entry.startsWith('*.')) {
      const suffix = entry.slice(2);
      return host === suffix || host.endsWith('.' + suffix);
    }
    if (host && (host === entry || host.endsWith('.' + entry))) {
      return true;
    }
    return lowerUrl.includes(entry);
  });
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB`;
  }
  if (mb >= 100) {
    return `${Math.round(mb)} MB`;
  }
  if (mb >= 1) {
    return `${mb.toFixed(1)} MB`;
  }
  const kb = bytes / 1024;
  if (kb >= 1) {
    return `${Math.round(kb)} KB`;
  }
  return `${Math.round(bytes)} B`;
}

export function formatRelativeTime(timestamp, now = Date.now()) {
  if (!timestamp || !Number.isFinite(timestamp)) return 'Unknown';
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    const remMin = diffMin % 60;
    return remMin > 0 ? `${diffHr}h ${remMin}m ago` : `${diffHr}h ago`;
  }
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

function compareBrowserOrder(a, b) {
  const winA = a.windowOrder ?? a.windowId ?? 0;
  const winB = b.windowOrder ?? b.windowId ?? 0;
  if (winA !== winB) return winA - winB;
  return (a.index ?? 0) - (b.index ?? 0);
}

function getEffectiveMemory(tab) {
  if (tab.discarded) return 0;
  return tab.memoryBytes ?? 0;
}

export function sortTabs(tabs, sortBy = 'browser-order') {
  const copy = Array.isArray(tabs) ? [...tabs] : [];
  copy.sort((a, b) => {
    switch (sortBy) {
      case 'memory-desc': {
        const diff = getEffectiveMemory(b) - getEffectiveMemory(a);
        return diff !== 0 ? diff : compareBrowserOrder(a, b);
      }
      case 'memory-asc': {
        const diff = getEffectiveMemory(a) - getEffectiveMemory(b);
        return diff !== 0 ? diff : compareBrowserOrder(a, b);
      }
      case 'accessed-desc': {
        const diff = (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0);
        return diff !== 0 ? diff : compareBrowserOrder(a, b);
      }
      case 'accessed-asc': {
        const diff = (a.lastAccessed ?? 0) - (b.lastAccessed ?? 0);
        return diff !== 0 ? diff : compareBrowserOrder(a, b);
      }
      case 'created-desc': {
        const diff = (b.createdAt ?? 0) - (a.createdAt ?? 0);
        return diff !== 0 ? diff : compareBrowserOrder(a, b);
      }
      case 'created-asc': {
        const diff = (a.createdAt ?? 0) - (b.createdAt ?? 0);
        return diff !== 0 ? diff : compareBrowserOrder(a, b);
      }
      case 'browser-order':
      default:
        return compareBrowserOrder(a, b);
    }
  });
  return copy;
}
