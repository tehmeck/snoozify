import {
  DEFAULT_SETTINGS,
  DEFAULT_STATS,
  STORAGE_KEYS,
  isDiscardableUrl,
  isWhitelisted,
  normalizeWhitelistEntry,
  getHostname
} from './shared/constants.js';
import {
  measureTabMemory,
  measureTabsInBatches,
  getSystemMemory,
  checkTabHasUnsavedForm
} from './shared/memory.js';

const AUTO_SLEEP_ALARM = 'auto-sleep-check';

let settings = { ...DEFAULT_SETTINGS };
let tabMeta = {};
let stats = { ...DEFAULT_STATS };
let initPromise = null;
let saveMetaTimer = null;

async function ensureInitialized() {
  if (!initPromise) {
    initPromise = (async () => {
      try {
        const syncData = await chrome.storage.sync.get(STORAGE_KEYS.SETTINGS);
        if (syncData?.[STORAGE_KEYS.SETTINGS]) {
          settings = { ...DEFAULT_SETTINGS, ...syncData[STORAGE_KEYS.SETTINGS] };
        } else {
          const localSettings = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
          if (localSettings?.[STORAGE_KEYS.SETTINGS]) {
            settings = { ...DEFAULT_SETTINGS, ...localSettings[STORAGE_KEYS.SETTINGS] };
          }
        }
      } catch {
        const localSettings = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
        if (localSettings?.[STORAGE_KEYS.SETTINGS]) {
          settings = { ...DEFAULT_SETTINGS, ...localSettings[STORAGE_KEYS.SETTINGS] };
        }
      }

      const localData = await chrome.storage.local.get([STORAGE_KEYS.TAB_META, STORAGE_KEYS.STATS]);
      tabMeta = localData?.[STORAGE_KEYS.TAB_META] || {};
      stats = { ...DEFAULT_STATS, ...(localData?.[STORAGE_KEYS.STATS] || {}) };

      await syncInitialTabs();
      await applyActionClickBehavior();
      await updateBadge();
    })();
  }
  return initPromise;
}

function scheduleSaveTabMeta() {
  if (saveMetaTimer) clearTimeout(saveMetaTimer);
  saveMetaTimer = setTimeout(() => {
    chrome.storage.local.set({ [STORAGE_KEYS.TAB_META]: tabMeta }).catch(() => {});
  }, 300);
}

async function saveTabMetaNow() {
  if (saveMetaTimer) {
    clearTimeout(saveMetaTimer);
    saveMetaTimer = null;
  }
  await chrome.storage.local.set({ [STORAGE_KEYS.TAB_META]: tabMeta }).catch(() => {});
}

async function saveStats() {
  await chrome.storage.local.set({ [STORAGE_KEYS.STATS]: stats }).catch(() => {});
}

async function saveSettings(partial) {
  settings = { ...settings, ...partial };
  try {
    await chrome.storage.sync.set({ [STORAGE_KEYS.SETTINGS]: settings });
  } catch {
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: settings });
  }
  await applyActionClickBehavior();
  await syncAllAutoDiscardable();
  await updateBadge();
  return settings;
}

function getOrCreateMeta(tab) {
  const key = String(tab.id);
  const now = Date.now();
  if (!tabMeta[key]) {
    tabMeta[key] = {
      createdAt: tab.lastAccessed || now,
      lastAccessed: tab.lastAccessed || now,
      url: tab.url || '',
      lastMemoryBytes: 0,
      lastJsHeapBytes: 0,
      snoozedAt: tab.discarded ? now : null,
      snoozedMemoryBytes: 0
    };
  }
  return tabMeta[key];
}

async function syncInitialTabs() {
  const tabs = await chrome.tabs.query({});
  const activeIds = new Set();
  const now = Date.now();

  for (const tab of tabs) {
    activeIds.add(String(tab.id));
    const meta = getOrCreateMeta(tab);
    if (tab.url) meta.url = tab.url;
    if (tab.lastAccessed && tab.lastAccessed > (meta.lastAccessed || 0)) {
      meta.lastAccessed = tab.lastAccessed;
    }
    if (tab.discarded && !meta.snoozedAt) {
      meta.snoozedAt = now;
    } else if (!tab.discarded && meta.snoozedAt) {
      meta.snoozedAt = null;
    }
  }

  for (const id of Object.keys(tabMeta)) {
    if (!activeIds.has(id)) {
      delete tabMeta[id];
    }
  }

  await saveTabMetaNow();
}

async function syncTabAutoDiscardable(tab) {
  if (!settings.syncAutoDiscardable || !tab || !isDiscardableUrl(tab.url)) return;
  const shouldProtect = isWhitelisted(tab.url, settings.whitelist);
  const desired = !shouldProtect;
  if (tab.autoDiscardable !== desired) {
    try {
      await chrome.tabs.update(tab.id, { autoDiscardable: desired });
    } catch {
      // ignore tabs that cannot be updated
    }
  }
}

async function syncAllAutoDiscardable() {
  if (!settings.syncAutoDiscardable) return;
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((t) => syncTabAutoDiscardable(t)));
}

async function applyActionClickBehavior() {
  if (settings.leftClickAction === 'popup') {
    await chrome.action.setPopup({ popup: 'popup.html' });
    await chrome.action.setTitle({ title: 'Click: Open Tab Snoozer Menu | Right-click: Quick Actions' });
  } else {
    await chrome.action.setPopup({ popup: '' });
    const label =
      settings.leftClickAction === 'snooze-others'
        ? 'Left-click: Snooze all other tabs | Right-click: Menu'
        : 'Left-click: Snooze current tab | Right-click: Menu';
    await chrome.action.setTitle({ title: label });
  }
}

async function updateBadge() {
  if (!settings.showBadge) {
    await chrome.action.setBadgeText({ text: '' });
    return;
  }
  const tabs = await chrome.tabs.query({});
  const snoozedCount = tabs.filter((t) => t.discarded).length;
  await chrome.action.setBadgeText({ text: snoozedCount > 0 ? String(snoozedCount) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#4f46e5' });
}

async function flashBadge(text, color = '#f59e0b', ms = 1400) {
  try {
    await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setBadgeText({ text });
    setTimeout(() => {
      updateBadge().catch(() => {});
    }, ms);
  } catch {
    // ignore
  }
}

function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    const items = [
      { id: 'ctx-snooze-current', title: 'Snooze Current Tab' },
      { id: 'ctx-snooze-others', title: 'Snooze All Other Tabs' },
      { id: 'ctx-wake-all', title: 'Wake All Snoozed Tabs' },
      { id: 'ctx-whitelist-site', title: 'Toggle Never Auto-Sleep This Site' },
      { id: 'ctx-open-quick-menu', title: 'Open Quick Tab Menu' },
      { id: 'ctx-open-settings', title: 'Settings & Memory Stats' }
    ];
    for (const item of items) {
      chrome.contextMenus.create({
        id: item.id,
        title: item.title,
        contexts: ['action']
      });
    }
  });
}

function ensureAutoSleepAlarm() {
  chrome.alarms.get(AUTO_SLEEP_ALARM, (existing) => {
    if (!existing) {
      chrome.alarms.create(AUTO_SLEEP_ALARM, { periodInMinutes: 1 });
    }
  });
}

async function getTargetNormalWindow(preferredWindowId = null) {
  if (preferredWindowId != null) {
    try {
      const win = await chrome.windows.get(preferredWindowId);
      if (win && win.type === 'normal') return win;
    } catch {
      // fall through
    }
  }
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'], populate: false });
  if (!windows.length) return null;
  const focused = windows.find((w) => w.focused);
  return focused || windows[windows.length - 1];
}

async function getCurrentActiveTab(preferredWindowId = null) {
  const win = await getTargetNormalWindow(preferredWindowId);
  if (!win) return null;
  const tabs = await chrome.tabs.query({ windowId: win.id, active: true });
  return tabs[0] || null;
}

function computeTotalSavedBytes() {
  return Object.values(tabMeta).reduce((sum, meta) => {
    return sum + (meta.snoozedAt ? meta.snoozedMemoryBytes || 0 : 0);
  }, 0);
}

async function snoozeTab(tabId, { isAuto = false, preMeasured = null } = {}) {
  await ensureInitialized();
  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return { ok: false, reason: 'Tab not found' };
  }

  if (tab.discarded) {
    return { ok: true, alreadySnoozed: true, tabId: tab.id, savedBytes: 0 };
  }

  if (!isDiscardableUrl(tab.url)) {
    return { ok: false, reason: 'Cannot snooze internal Chrome or browser pages' };
  }

  const measurement = preMeasured || (await measureTabMemory(tab));
  const meta = getOrCreateMeta(tab);
  meta.lastMemoryBytes = measurement.totalBytes;
  meta.lastJsHeapBytes = measurement.jsHeapUsed;
  meta.url = tab.url || meta.url;

  if (tab.active) {
    const windowTabs = await chrome.tabs.query({ windowId: tab.windowId });
    const awakeOthers = windowTabs.filter((t) => !t.discarded && t.id !== tab.id);

    let target = null;
    if (settings.activeTabSwitchBehavior === 'newtab' || awakeOthers.length === 0) {
      target = null;
    } else if (settings.activeTabSwitchBehavior === 'mru') {
      target = awakeOthers.sort((a, b) => {
        const aTime = tabMeta[String(a.id)]?.lastAccessed || a.lastAccessed || 0;
        const bTime = tabMeta[String(b.id)]?.lastAccessed || b.lastAccessed || 0;
        return bTime - aTime;
      })[0];
    } else {
      // 'nearest' — prefer right neighbor on tie
      target = awakeOthers.sort((a, b) => {
        const da = Math.abs(a.index - tab.index);
        const db = Math.abs(b.index - tab.index);
        if (da !== db) return da - db;
        return b.index - a.index;
      })[0];
    }

    if (target) {
      await chrome.tabs.update(target.id, { active: true });
    } else {
      await chrome.tabs.create({ windowId: tab.windowId, url: 'chrome://newtab', active: true });
    }

    await new Promise((resolve) => setTimeout(resolve, 80));
  }

  let discardedTab;
  try {
    discardedTab = await chrome.tabs.discard(tab.id);
  } catch (err) {
    return { ok: false, reason: err?.message || 'Chrome refused to snooze this tab' };
  }

  const finalId = discardedTab?.id ?? tab.id;
  if (finalId !== tab.id) {
    tabMeta[String(finalId)] = { ...meta };
    delete tabMeta[String(tab.id)];
  }

  const finalMeta = tabMeta[String(finalId)] || meta;
  finalMeta.snoozedAt = Date.now();
  finalMeta.snoozedMemoryBytes = measurement.totalBytes;
  tabMeta[String(finalId)] = finalMeta;

  stats.totalSnoozedCount = (stats.totalSnoozedCount || 0) + 1;
  if (isAuto) {
    stats.lastAutoSleepAt = Date.now();
  }
  const currentSaved = computeTotalSavedBytes();
  if (currentSaved > (stats.peakSavedBytes || 0)) {
    stats.peakSavedBytes = currentSaved;
  }

  await saveTabMetaNow();
  await saveStats();
  await updateBadge();

  return { ok: true, tabId: finalId, savedBytes: measurement.totalBytes };
}

async function snoozeOtherTabs(windowId = null, { allWindows = false } = {}) {
  await ensureInitialized();
  const targetWin = await getTargetNormalWindow(windowId);
  const resolvedWinId = targetWin?.id;

  const query = allWindows ? {} : resolvedWinId != null ? { windowId: resolvedWinId } : {};
  const tabs = await chrome.tabs.query(query);
  const activeTabInCurrent = targetWin
    ? tabs.find((t) => t.windowId === targetWin.id && t.active)
    : tabs.find((t) => t.active);

  const candidates = tabs.filter((t) => {
    if (activeTabInCurrent && t.id === activeTabInCurrent.id) return false;
    if (t.discarded) return false;
    if (!isDiscardableUrl(t.url)) return false;

    if (settings.manualRespectExclusions) {
      if (settings.protectPinned && t.pinned) return false;
      if (settings.protectAudible && t.audible) return false;
      if (settings.protectGrouped && t.groupId != null && t.groupId !== -1) return false;
      if (allWindows && settings.protectActiveAllWindows && t.active) return false;
      if (isWhitelisted(t.url, settings.whitelist)) return false;
    }
    return true;
  });

  if (candidates.length === 0) {
    return { ok: true, count: 0, savedBytes: 0 };
  }

  const measurements = await measureTabsInBatches(candidates, 6);
  let count = 0;
  let savedBytes = 0;

  for (const tab of candidates) {
    const res = await snoozeTab(tab.id, { preMeasured: measurements.get(tab.id) || null });
    if (res.ok && !res.alreadySnoozed) {
      count += 1;
      savedBytes += res.savedBytes || 0;
    }
  }

  return { ok: true, count, savedBytes };
}

async function snoozeInactiveTabs(minutes = settings.autoSleepMinutes) {
  await ensureInitialized();
  const cutoff = Date.now() - minutes * 60 * 1000;
  const tabs = await chrome.tabs.query({});
  const candidates = tabs.filter((t) => {
    if (t.discarded || t.active || !isDiscardableUrl(t.url)) return false;
    if (settings.protectPinned && t.pinned) return false;
    if (settings.protectAudible && t.audible) return false;
    if (settings.protectGrouped && t.groupId != null && t.groupId !== -1) return false;
    if (isWhitelisted(t.url, settings.whitelist)) return false;
    const lastAccessed = tabMeta[String(t.id)]?.lastAccessed || t.lastAccessed || 0;
    return lastAccessed <= cutoff;
  });

  const measurements = await measureTabsInBatches(candidates, 6);
  let count = 0;
  let savedBytes = 0;
  for (const tab of candidates) {
    const res = await snoozeTab(tab.id, { isAuto: true, preMeasured: measurements.get(tab.id) || null });
    if (res.ok && !res.alreadySnoozed) {
      count += 1;
      savedBytes += res.savedBytes || 0;
    }
  }
  return { ok: true, count, savedBytes };
}

async function wakeTab(tabId) {
  await ensureInitialized();
  try {
    await chrome.tabs.reload(tabId);
    const meta = tabMeta[String(tabId)];
    if (meta) {
      meta.snoozedAt = null;
      meta.lastAccessed = Date.now();
    }
    stats.totalWokenCount = (stats.totalWokenCount || 0) + 1;
    await saveTabMetaNow();
    await saveStats();
    await updateBadge();
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err?.message || 'Failed to wake tab' };
  }
}

async function wakeAllSnoozedTabs(windowId = null) {
  await ensureInitialized();
  const query = windowId != null ? { discarded: true, windowId } : { discarded: true };
  const tabs = await chrome.tabs.query(query);
  let count = 0;
  for (const tab of tabs) {
    try {
      await chrome.tabs.reload(tab.id);
      const meta = tabMeta[String(tab.id)];
      if (meta) {
        meta.snoozedAt = null;
        meta.lastAccessed = Date.now();
      }
      count += 1;
    } catch {
      // ignore
    }
  }
  if (count > 0) {
    stats.totalWokenCount = (stats.totalWokenCount || 0) + count;
    await saveTabMetaNow();
    await saveStats();
    await updateBadge();
  }
  return { ok: true, count };
}

async function toggleWhitelistForUrl(url) {
  await ensureInitialized();
  const host = getHostname(url).replace(/^www\./, '');
  if (!host) {
    return { ok: false, reason: 'Cannot whitelist this page' };
  }
  const normalizedList = (settings.whitelist || []).map(normalizeWhitelistEntry).filter(Boolean);
  const exists = normalizedList.includes(host);
  const nextList = exists
    ? normalizedList.filter((item) => item !== host)
    : [...normalizedList, host];

  await saveSettings({ whitelist: nextList });
  return { ok: true, host, whitelisted: !exists, whitelist: nextList };
}

async function runAutoSleepCheck() {
  await ensureInitialized();
  if (!settings.autoSleepEnabled) return;

  if (settings.ramThresholdPercent > 0) {
    const sysMem = await getSystemMemory();
    if (sysMem && sysMem.usedPercent < settings.ramThresholdPercent) return;
  }

  const tabs = await chrome.tabs.query({});
  const awakeTabs = tabs.filter((t) => !t.discarded);
  if (awakeTabs.length <= settings.minAwakeTabs) return;

  const focusedWindow = await getTargetNormalWindow();
  const cutoff = Date.now() - settings.autoSleepMinutes * 60 * 1000;

  const candidates = awakeTabs
    .slice()
    .sort((a, b) => {
      const aTime = tabMeta[String(a.id)]?.lastAccessed || a.lastAccessed || 0;
      const bTime = tabMeta[String(b.id)]?.lastAccessed || b.lastAccessed || 0;
      return aTime - bTime;
    });

  let remainingAwake = awakeTabs.length;
  for (const tab of candidates) {
    if (remainingAwake <= settings.minAwakeTabs) break;
    if (!isDiscardableUrl(tab.url)) continue;

    const lastAccessed = tabMeta[String(tab.id)]?.lastAccessed || tab.lastAccessed || 0;
    if (lastAccessed > cutoff) continue;

    if (tab.active && (settings.protectActiveAllWindows || tab.windowId === focusedWindow?.id)) continue;
    if (settings.protectPinned && tab.pinned) continue;
    if (settings.protectAudible && tab.audible) continue;
    if (settings.protectGrouped && tab.groupId != null && tab.groupId !== -1) continue;
    if (isWhitelisted(tab.url, settings.whitelist)) continue;

    if (settings.protectUnsavedForms) {
      const hasUnsaved = await checkTabHasUnsavedForm(tab.id);
      if (hasUnsaved) continue;
    }

    const res = await snoozeTab(tab.id, { isAuto: true });
    if (res.ok && !res.alreadySnoozed) {
      remainingAwake -= 1;
    }
  }
}

async function buildDashboardData({ measure = true, windowId = null } = {}) {
  await ensureInitialized();
  const [windows, tabs, systemMemory] = await Promise.all([
    chrome.windows.getAll({ windowTypes: ['normal'], populate: false }),
    chrome.tabs.query({}),
    getSystemMemory()
  ]);

  const windowOrderMap = new Map();
  windows.forEach((w, idx) => windowOrderMap.set(w.id, idx + 1));

  let measurements = new Map();
  if (measure) {
    const awakeTabs = tabs.filter((t) => !t.discarded);
    measurements = await measureTabsInBatches(awakeTabs, 6);
  }

  const now = Date.now();
  const enrichedTabs = tabs.map((tab) => {
    const meta = getOrCreateMeta(tab);
    const measured = measurements.get(tab.id);
    if (measured) {
      meta.lastMemoryBytes = measured.totalBytes;
      meta.lastJsHeapBytes = measured.jsHeapUsed;
    }
    const memoryBytes = tab.discarded
      ? 0
      : measured?.totalBytes ?? meta.lastMemoryBytes ?? 0;
    const jsHeapBytes = tab.discarded
      ? 0
      : measured?.jsHeapUsed ?? meta.lastJsHeapBytes ?? 0;

    return {
      id: tab.id,
      windowId: tab.windowId,
      windowOrder: windowOrderMap.get(tab.windowId) ?? 99,
      index: tab.index,
      title: tab.title || tab.url || 'New Tab',
      url: tab.url || '',
      favIconUrl: tab.favIconUrl || '',
      active: Boolean(tab.active),
      pinned: Boolean(tab.pinned),
      audible: Boolean(tab.audible),
      discarded: Boolean(tab.discarded),
      groupId: tab.groupId ?? -1,
      discardable: isDiscardableUrl(tab.url),
      whitelisted: isWhitelisted(tab.url, settings.whitelist),
      createdAt: meta.createdAt || tab.lastAccessed || now,
      lastAccessed: meta.lastAccessed || tab.lastAccessed || now,
      snoozedAt: tab.discarded ? meta.snoozedAt || now : null,
      snoozedMemoryBytes: tab.discarded ? meta.snoozedMemoryBytes || meta.lastMemoryBytes || 0 : 0,
      memoryBytes,
      jsHeapBytes,
      memorySource: tab.discarded ? 'discarded' : measured?.source || (meta.lastMemoryBytes ? 'cached' : 'estimated')
    };
  });

  if (measure) {
    scheduleSaveTabMeta();
  }

  const targetWin = await getTargetNormalWindow(windowId);
  return {
    tabs: enrichedTabs,
    windows: windows.map((w, idx) => ({ id: w.id, order: idx + 1, focused: w.focused })),
    activeWindowId: targetWin?.id ?? null,
    systemMemory,
    settings,
    stats: {
      ...stats,
      currentlySavedBytes: enrichedTabs
        .filter((t) => t.discarded)
        .reduce((sum, t) => sum + (t.snoozedMemoryBytes || 0), 0)
    }
  };
}

// --- Event Listeners ---

chrome.runtime.onInstalled.addListener(async () => {
  await ensureInitialized();
  setupContextMenus();
  ensureAutoSleepAlarm();
  await applyActionClickBehavior();
  await updateBadge();
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureInitialized();
  setupContextMenus();
  ensureAutoSleepAlarm();
  await applyActionClickBehavior();
  await updateBadge();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === AUTO_SLEEP_ALARM) {
    runAutoSleepCheck().catch(() => {});
  }
});

chrome.action.onClicked.addListener(async (tab) => {
  await ensureInitialized();
  if (settings.leftClickAction === 'snooze-others') {
    const res = await snoozeOtherTabs(tab.windowId);
    if (res.count === 0) {
      await flashBadge('0', '#64748b', 900);
    }
  } else {
    const res = await snoozeTab(tab.id);
    if (!res.ok) {
      await flashBadge('!', '#f59e0b', 1500);
    }
  }
});

chrome.contextMenus.onClicked.addListener(async (info) => {
  await ensureInitialized();
  switch (info.menuItemId) {
    case 'ctx-snooze-current': {
      const tab = await getCurrentActiveTab();
      if (tab) {
        const res = await snoozeTab(tab.id);
        if (!res.ok) await flashBadge('!', '#f59e0b', 1500);
      }
      break;
    }
    case 'ctx-snooze-others': {
      const win = await getTargetNormalWindow();
      if (win) await snoozeOtherTabs(win.id);
      break;
    }
    case 'ctx-wake-all':
      await wakeAllSnoozedTabs();
      break;
    case 'ctx-whitelist-site': {
      const tab = await getCurrentActiveTab();
      if (tab?.url) {
        const res = await toggleWhitelistForUrl(tab.url);
        if (res.ok) {
          await flashBadge(res.whitelisted ? 'ON' : 'OFF', res.whitelisted ? '#10b981' : '#64748b', 1200);
        }
      }
      break;
    }
    case 'ctx-open-quick-menu':
      await chrome.windows.create({
        url: chrome.runtime.getURL('popup.html?standalone=1'),
        type: 'popup',
        width: 390,
        height: 580
      });
      break;
    case 'ctx-open-settings':
      await chrome.runtime.openOptionsPage();
      break;
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  await ensureInitialized();
  if (command === 'snooze-current') {
    const tab = await getCurrentActiveTab();
    if (tab) await snoozeTab(tab.id);
  } else if (command === 'snooze-others') {
    const win = await getTargetNormalWindow();
    if (win) await snoozeOtherTabs(win.id);
  } else if (command === 'wake-all') {
    await wakeAllSnoozedTabs();
  }
});

chrome.tabs.onCreated.addListener(async (tab) => {
  await ensureInitialized();
  const now = Date.now();
  tabMeta[String(tab.id)] = {
    createdAt: now,
    lastAccessed: now,
    url: tab.url || tab.pendingUrl || '',
    lastMemoryBytes: 0,
    lastJsHeapBytes: 0,
    snoozedAt: null,
    snoozedMemoryBytes: 0
  };
  scheduleSaveTabMeta();
  await syncTabAutoDiscardable(tab);
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  await ensureInitialized();
  const key = String(tabId);
  if (!tabMeta[key]) {
    tabMeta[key] = {
      createdAt: Date.now(),
      lastAccessed: Date.now(),
      url: '',
      lastMemoryBytes: 0,
      lastJsHeapBytes: 0,
      snoozedAt: null,
      snoozedMemoryBytes: 0
    };
  } else {
    tabMeta[key].lastAccessed = Date.now();
    if (tabMeta[key].snoozedAt) {
      tabMeta[key].snoozedAt = null;
      await updateBadge();
    }
  }
  scheduleSaveTabMeta();
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  await ensureInitialized();
  const meta = getOrCreateMeta(tab);
  if (changeInfo.url) {
    meta.url = changeInfo.url;
    await syncTabAutoDiscardable(tab);
    scheduleSaveTabMeta();
  }
  if (typeof changeInfo.discarded === 'boolean') {
    if (changeInfo.discarded) {
      if (!meta.snoozedAt) meta.snoozedAt = Date.now();
    } else {
      meta.snoozedAt = null;
      meta.lastAccessed = Date.now();
    }
    scheduleSaveTabMeta();
    await updateBadge();
  }
});

chrome.tabs.onReplaced.addListener(async (addedTabId, removedTabId) => {
  await ensureInitialized();
  const oldKey = String(removedTabId);
  const newKey = String(addedTabId);
  if (tabMeta[oldKey]) {
    tabMeta[newKey] = { ...tabMeta[oldKey] };
    delete tabMeta[oldKey];
    scheduleSaveTabMeta();
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await ensureInitialized();
  delete tabMeta[String(tabId)];
  scheduleSaveTabMeta();
  await updateBadge();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      await ensureInitialized();
      switch (message?.type) {
        case 'GET_DASHBOARD_DATA': {
          const data = await buildDashboardData({
            measure: message.measure !== false,
            windowId: message.windowId ?? null
          });
          sendResponse({ ok: true, data });
          break;
        }
        case 'REFRESH_MEMORY': {
          const data = await buildDashboardData({ measure: true, windowId: message.windowId ?? null });
          sendResponse({ ok: true, data });
          break;
        }
        case 'SNOOZE_TAB': {
          const res = await snoozeTab(message.tabId);
          sendResponse(res);
          break;
        }
        case 'SNOOZE_CURRENT': {
          const tab = await getCurrentActiveTab(message.windowId ?? null);
          if (!tab) {
            sendResponse({ ok: false, reason: 'No active tab found' });
          } else {
            sendResponse(await snoozeTab(tab.id));
          }
          break;
        }
        case 'SNOOZE_OTHERS': {
          const res = await snoozeOtherTabs(message.windowId ?? null, {
            allWindows: Boolean(message.allWindows)
          });
          sendResponse(res);
          break;
        }
        case 'SNOOZE_INACTIVE': {
          const res = await snoozeInactiveTabs(message.minutes ?? settings.autoSleepMinutes);
          sendResponse(res);
          break;
        }
        case 'WAKE_TAB': {
          sendResponse(await wakeTab(message.tabId));
          break;
        }
        case 'WAKE_ALL': {
          sendResponse(await wakeAllSnoozedTabs(message.windowId ?? null));
          break;
        }
        case 'FOCUS_TAB': {
          const tab = await chrome.tabs.update(message.tabId, { active: true });
          if (tab?.windowId != null) {
            await chrome.windows.update(tab.windowId, { focused: true });
          }
          sendResponse({ ok: true });
          break;
        }
        case 'TOGGLE_WHITELIST': {
          sendResponse(await toggleWhitelistForUrl(message.url));
          break;
        }
        case 'UPDATE_SETTINGS': {
          const updated = await saveSettings(message.settings || {});
          sendResponse({ ok: true, settings: updated });
          break;
        }
        case 'RESET_STATS': {
          stats = { ...DEFAULT_STATS };
          await saveStats();
          sendResponse({ ok: true, stats });
          break;
        }
        case 'OPEN_OPTIONS': {
          await chrome.runtime.openOptionsPage();
          sendResponse({ ok: true });
          break;
        }
        default:
          sendResponse({ ok: false, reason: `Unknown message type: ${message?.type}` });
      }
    } catch (err) {
      sendResponse({ ok: false, reason: err?.message || 'Unexpected error' });
    }
  })();
  return true;
});
