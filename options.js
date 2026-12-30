import {
  formatBytes,
  formatRelativeTime,
  getDisplayHost,
  getHostname,
  normalizeWhitelistEntry,
  sortTabs
} from './shared/constants.js';
import { MemoryPieChart, buildPieSlices } from './components/pie-chart.js';

// State
let dashboard = null;
let chartMode = 'tabs';
let includeFreed = true;
let statusFilter = 'all';
let windowFilter = 'all';
let sortBy = 'browser-order';
let searchQuery = '';
let highlightedTabId = null;
let pieChart = null;
let toastTimer = null;
let liveRefreshTimer = null;

// Elements
const navTabs = document.querySelectorAll('.nav-tab');
const viewDashboard = document.getElementById('view-dashboard');
const viewSettings = document.getElementById('view-settings');
const quickAutoSleepToggle = document.getElementById('quickAutoSleepToggle');
const quickAutoSleepLabel = document.getElementById('quickAutoSleepLabel');
const refreshBtn = document.getElementById('refreshBtn');

// KPIs
const kpiActiveMem = document.getElementById('kpiActiveMem');
const kpiJsHeap = document.getElementById('kpiJsHeap');
const kpiFreedMem = document.getElementById('kpiFreedMem');
const kpiFreedSub = document.getElementById('kpiFreedSub');
const kpiTabCounts = document.getElementById('kpiTabCounts');
const kpiTabSub = document.getElementById('kpiTabSub');
const kpiSysRam = document.getElementById('kpiSysRam');
const kpiSysRamBar = document.getElementById('kpiSysRamBar');
const kpiSysRamSub = document.getElementById('kpiSysRamSub');

// Chart
const modeButtons = document.querySelectorAll('[data-mode]');
const includeFreedWrap = document.getElementById('includeFreedWrap');
const includeFreedToggle = document.getElementById('includeFreedToggle');
const pieCanvas = document.getElementById('memoryPieCanvas');
const pieTooltip = document.getElementById('pieTooltip');
const pieLegend = document.getElementById('pieLegend');

// Tab manager
const tabsShownLabel = document.getElementById('tabsShownLabel');
const snoozeOthersBtn = document.getElementById('snoozeOthersBtn');
const snoozeInactiveBtn = document.getElementById('snoozeInactiveBtn');
const wakeAllBtn = document.getElementById('wakeAllBtn');
const searchInput = document.getElementById('searchInput');
const filterButtons = document.querySelectorAll('[data-filter]');
const windowFilterSelect = document.getElementById('windowFilter');
const sortSelect = document.getElementById('sortSelect');
const tabsTableBody = document.getElementById('tabsTableBody');
const tabsEmptyState = document.getElementById('tabsEmptyState');

// Settings
const setAutoSleepEnabled = document.getElementById('setAutoSleepEnabled');
const setAutoSleepMinutes = document.getElementById('setAutoSleepMinutes');
const timeoutPresetBtns = document.querySelectorAll('#timeoutPresets .preset-btn');
const setMinAwakeTabs = document.getElementById('setMinAwakeTabs');
const setRamThreshold = document.getElementById('setRamThreshold');
const setProtectPinned = document.getElementById('setProtectPinned');
const setProtectAudible = document.getElementById('setProtectAudible');
const setProtectUnsaved = document.getElementById('setProtectUnsaved');
const setProtectActiveAll = document.getElementById('setProtectActiveAll');
const setProtectGrouped = document.getElementById('setProtectGrouped');
const setManualRespect = document.getElementById('setManualRespect');
const whitelistForm = document.getElementById('whitelistForm');
const whitelistInput = document.getElementById('whitelistInput');
const whitelistChips = document.getElementById('whitelistChips');
const setSyncAutoDiscardable = document.getElementById('setSyncAutoDiscardable');
const setLeftClickAction = document.getElementById('setLeftClickAction');
const setActiveSwitch = document.getElementById('setActiveSwitch');
const setShowBadge = document.getElementById('setShowBadge');
const setTheme = document.getElementById('setTheme');
const exportSettingsBtn = document.getElementById('exportSettingsBtn');
const importSettingsBtn = document.getElementById('importSettingsBtn');
const importFileInput = document.getElementById('importFileInput');
const resetStatsBtn = document.getElementById('resetStatsBtn');
const toastEl = document.getElementById('toast');

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 2200);
}

function sendMessage(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, reason: chrome.runtime.lastError.message });
      } else {
        resolve(response || { ok: false });
      }
    });
  });
}

function applyTheme(theme) {
  if (theme === 'dark' || theme === 'light') {
    document.documentElement.setAttribute('data-theme', theme);
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
}

async function saveSettingsPatch(patch, toastMsg = null) {
  const res = await sendMessage({ type: 'UPDATE_SETTINGS', settings: patch });
  if (res.ok && dashboard) {
    dashboard.settings = res.settings;
    applyTheme(res.settings.theme);
    renderSettings();
    if (toastMsg) showToast(toastMsg);
  }
}

async function loadDashboard(measure = true) {
  refreshBtn.disabled = true;
  refreshBtn.textContent = measure ? 'Measuring…' : 'Refreshing…';
  const res = await sendMessage({ type: measure ? 'REFRESH_MEMORY' : 'GET_DASHBOARD_DATA', measure });
  refreshBtn.disabled = false;
  refreshBtn.textContent = 'Refresh Memory';

  if (!res.ok || !res.data) {
    showToast(res.reason || 'Could not load dashboard data');
    return;
  }
  dashboard = res.data;
  applyTheme(dashboard.settings?.theme || 'system');
  renderAll();
}

function renderAll() {
  if (!dashboard) return;
  renderKpis();
  renderChart();
  renderWindowSelect();
  renderTabTable();
  renderSettings();
}

function renderKpis() {
  const tabs = dashboard.tabs || [];
  const awake = tabs.filter((t) => !t.discarded);
  const snoozed = tabs.filter((t) => t.discarded);

  const activeBytes = awake.reduce((sum, t) => sum + (t.memoryBytes || 0), 0);
  const jsHeapBytes = awake.reduce((sum, t) => sum + (t.jsHeapBytes || 0), 0);
  const freedBytes = snoozed.reduce((sum, t) => sum + (t.snoozedMemoryBytes || 0), 0);

  kpiActiveMem.textContent = `~${formatBytes(activeBytes)}`;
  kpiJsHeap.textContent = `JS Heap: ${formatBytes(jsHeapBytes)}`;

  kpiFreedMem.textContent = freedBytes > 0 ? `~${formatBytes(freedBytes)}` : '0 MB';
  kpiFreedSub.textContent = `${snoozed.length} snoozed · ${dashboard.stats?.totalSnoozedCount || 0} lifetime`;

  kpiTabCounts.textContent = `${awake.length} / ${tabs.length}`;
  kpiTabSub.textContent = `${awake.length} awake · ${snoozed.length} snoozed`;

  if (dashboard.systemMemory) {
    const sys = dashboard.systemMemory;
    kpiSysRam.textContent = `${sys.usedPercent}%`;
    kpiSysRamBar.style.width = `${sys.usedPercent}%`;
    kpiSysRamBar.style.backgroundColor =
      sys.usedPercent >= 85 ? '#ef4444' : sys.usedPercent >= 70 ? '#f59e0b' : '#6366f1';
    kpiSysRamSub.textContent = `${formatBytes(sys.usedCapacity)} used of ${formatBytes(sys.capacity)}`;
  } else {
    kpiSysRam.textContent = '—';
    kpiSysRamBar.style.width = '0%';
    kpiSysRamSub.textContent = 'System memory API unavailable';
  }

  wakeAllBtn.disabled = snoozed.length === 0;
  wakeAllBtn.textContent = `Wake All Snoozed (${snoozed.length})`;
}

function renderChart() {
  if (!pieChart) {
    pieChart = new MemoryPieChart(pieCanvas, pieTooltip, pieLegend, {
      onSliceClick: (slice) => {
        if (slice.type === 'tab' && slice.tabId) {
          highlightedTabId = slice.tabId;
          searchQuery = '';
          searchInput.value = '';
          statusFilter = 'all';
          syncFilterButtons();
          renderTabTable();
          const row = tabsTableBody.querySelector(`tr[data-tab-id="${slice.tabId}"]`);
          if (row) row.scrollIntoView({ behavior: 'smooth', block: 'center' });
          setTimeout(() => {
            highlightedTabId = null;
            if (row) row.classList.remove('row-highlight');
          }, 2200);
        } else if (slice.type === 'domain' && slice.domain) {
          searchQuery = slice.domain;
          searchInput.value = slice.domain;
          renderTabTable();
        }
      }
    });
  }

  includeFreedWrap.classList.toggle('hidden', chartMode !== 'tabs');
  const slices = buildPieSlices(chartMode, dashboard.tabs, dashboard.systemMemory, includeFreed);

  let centerLabel = '';
  let centerSublabel = '';
  if (chartMode === 'system' && dashboard.systemMemory) {
    centerLabel = `${dashboard.systemMemory.usedPercent}%`;
    centerSublabel = 'System RAM Used';
  } else if (chartMode === 'domains') {
    const awakeTotal = (dashboard.tabs || []).filter((t) => !t.discarded).reduce((s, t) => s + (t.memoryBytes || 0), 0);
    centerLabel = formatBytes(awakeTotal);
    centerSublabel = 'Awake Domains';
  } else {
    const awakeTotal = (dashboard.tabs || []).filter((t) => !t.discarded).reduce((s, t) => s + (t.memoryBytes || 0), 0);
    centerLabel = formatBytes(awakeTotal);
    centerSublabel = includeFreed ? 'Active + Freed' : 'Active Tabs';
  }

  pieChart.update(slices, { centerLabel, centerSublabel });
}

function renderWindowSelect() {
  const windows = dashboard.windows || [];
  if (windows.length <= 1) {
    windowFilterSelect.classList.add('hidden');
    windowFilter = 'all';
    return;
  }
  windowFilterSelect.classList.remove('hidden');
  const current = windowFilter;
  windowFilterSelect.innerHTML = '';

  const allOpt = document.createElement('option');
  allOpt.value = 'all';
  allOpt.textContent = `All Windows (${windows.length})`;
  windowFilterSelect.appendChild(allOpt);

  for (const w of windows) {
    const opt = document.createElement('option');
    opt.value = String(w.id);
    opt.textContent = `Window ${w.order}`;
    windowFilterSelect.appendChild(opt);
  }
  windowFilterSelect.value = current;
}

function syncFilterButtons() {
  filterButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.filter === statusFilter);
  });
}

function renderTabTable() {
  const allTabs = dashboard?.tabs || [];
  const q = searchQuery.trim().toLowerCase();

  let filtered = allTabs.filter((tab) => {
    if (statusFilter === 'awake' && tab.discarded) return false;
    if (statusFilter === 'snoozed' && !tab.discarded) return false;
    if (windowFilter !== 'all' && String(tab.windowId) !== windowFilter) return false;
    if (q) {
      const hay = `${tab.title} ${tab.url}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered = sortTabs(filtered, sortBy);
  tabsShownLabel.textContent = `Showing ${filtered.length} of ${allTabs.length} tabs`;
  tabsTableBody.innerHTML = '';

  if (filtered.length === 0) {
    tabsEmptyState.classList.remove('hidden');
    return;
  }
  tabsEmptyState.classList.add('hidden');

  const multiWindow = (dashboard.windows || []).length > 1;
  const now = Date.now();

  for (const tab of filtered) {
    const tr = document.createElement('tr');
    tr.dataset.tabId = String(tab.id);
    if (tab.discarded) tr.classList.add('snoozed');
    if (tab.id === highlightedTabId) tr.classList.add('row-highlight');

    // Position
    const posTd = document.createElement('td');
    posTd.className = 'col-pos';
    posTd.textContent = multiWindow ? `W${tab.windowOrder} #${tab.index + 1}` : `#${tab.index + 1}`;
    tr.appendChild(posTd);

    // Tab info
    const tabTd = document.createElement('td');
    const cell = document.createElement('div');
    cell.className = 'tab-cell';

    const icon = document.createElement('img');
    icon.className = 'tab-favicon';
    icon.src = tab.favIconUrl && tab.favIconUrl.startsWith('http') ? tab.favIconUrl : 'icons/icon16.png';
    icon.alt = '';
    icon.addEventListener('error', () => {
      icon.src = 'icons/icon16.png';
    });

    const info = document.createElement('div');
    info.className = 'tab-cell-info';

    const title = document.createElement('span');
    title.className = 'tab-cell-title';
    title.textContent = tab.title;
    title.title = tab.url;
    title.addEventListener('click', () => {
      sendMessage({ type: 'FOCUS_TAB', tabId: tab.id });
    });

    const meta = document.createElement('div');
    meta.className = 'tab-cell-meta';
    const host = document.createElement('span');
    host.textContent = getDisplayHost(tab.url);
    meta.appendChild(host);

    if (tab.active) meta.appendChild(makeBadge('Active', 'active'));
    if (tab.discarded) meta.appendChild(makeBadge('Snoozed', 'snoozed'));
    if (tab.pinned) meta.appendChild(makeBadge('Pinned', 'pinned'));
    if (tab.audible) meta.appendChild(makeBadge('Audio', 'audio'));
    if (tab.whitelisted) meta.appendChild(makeBadge('Whitelisted', 'whitelisted'));

    info.appendChild(title);
    info.appendChild(meta);
    cell.appendChild(icon);
    cell.appendChild(info);
    tabTd.appendChild(cell);
    tr.appendChild(tabTd);

    // Last Accessed
    const accessedTd = document.createElement('td');
    accessedTd.className = 'col-time';
    accessedTd.textContent = formatRelativeTime(tab.lastAccessed, now);
    accessedTd.title = new Date(tab.lastAccessed).toLocaleString();
    tr.appendChild(accessedTd);

    // Created
    const createdTd = document.createElement('td');
    createdTd.className = 'col-time';
    createdTd.textContent = formatRelativeTime(tab.createdAt, now);
    createdTd.title = new Date(tab.createdAt).toLocaleString();
    tr.appendChild(createdTd);

    // Memory
    const memTd = document.createElement('td');
    memTd.className = 'col-mem';
    const memMain = document.createElement('div');
    memMain.className = `mem-main${tab.discarded ? ' snoozed' : ''}`;
    const memSub = document.createElement('div');
    memSub.className = 'mem-sub';

    if (tab.discarded) {
      memMain.textContent = '0 MB';
      memSub.textContent = tab.snoozedMemoryBytes > 0 ? `Freed ~${formatBytes(tab.snoozedMemoryBytes)}` : 'Sleeping';
    } else {
      memMain.textContent = `~${formatBytes(tab.memoryBytes)}`;
      memSub.textContent = tab.jsHeapBytes > 0 ? `JS: ${formatBytes(tab.jsHeapBytes)}` : tab.memorySource === 'measured' ? 'Live DOM' : 'Estimated';
    }
    memTd.appendChild(memMain);
    memTd.appendChild(memSub);
    tr.appendChild(memTd);

    // Actions
    const actTd = document.createElement('td');
    actTd.className = 'col-actions';
    const actWrap = document.createElement('div');
    actWrap.className = 'row-actions';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    if (tab.discarded) {
      toggleBtn.className = 'row-btn wake';
      toggleBtn.textContent = 'Wake';
      toggleBtn.addEventListener('click', async () => {
        toggleBtn.disabled = true;
        await sendMessage({ type: 'WAKE_TAB', tabId: tab.id });
        showToast('Tab woken up');
        await loadDashboard(false);
      });
    } else {
      toggleBtn.className = 'row-btn';
      toggleBtn.textContent = 'Snooze';
      toggleBtn.disabled = !tab.discardable;
      toggleBtn.addEventListener('click', async () => {
        toggleBtn.disabled = true;
        const res = await sendMessage({ type: 'SNOOZE_TAB', tabId: tab.id });
        if (res.ok) {
          showToast(res.savedBytes ? `Snoozed · Freed ~${formatBytes(res.savedBytes)}` : 'Tab snoozed');
        } else {
          showToast(res.reason || 'Could not snooze tab');
        }
        await loadDashboard(false);
      });
    }

    const hostName = getHostname(tab.url);
    const wlBtn = document.createElement('button');
    wlBtn.type = 'button';
    wlBtn.className = `row-btn${tab.whitelisted ? ' wl-active' : ''}`;
    wlBtn.textContent = tab.whitelisted ? 'Protected' : 'Protect';
    wlBtn.title = hostName ? `Toggle never auto-sleep for ${hostName}` : 'Not available for internal pages';
    wlBtn.disabled = !hostName;
    wlBtn.addEventListener('click', async () => {
      const res = await sendMessage({ type: 'TOGGLE_WHITELIST', url: tab.url });
      if (res.ok) {
        showToast(res.whitelisted ? `Added ${res.host} to whitelist` : `Removed ${res.host}`);
        await loadDashboard(false);
      }
    });

    actWrap.appendChild(toggleBtn);
    actWrap.appendChild(wlBtn);
    actTd.appendChild(actWrap);
    tr.appendChild(actTd);

    tabsTableBody.appendChild(tr);
  }
}

function makeBadge(label, cls) {
  const b = document.createElement('span');
  b.className = `badge ${cls}`;
  b.textContent = label;
  return b;
}

function renderSettings() {
  const s = dashboard?.settings;
  if (!s) return;

  quickAutoSleepToggle.checked = Boolean(s.autoSleepEnabled);
  quickAutoSleepLabel.textContent = s.autoSleepEnabled ? `Auto-Sleep (${s.autoSleepMinutes}m)` : 'Auto-Sleep Off';

  setAutoSleepEnabled.checked = Boolean(s.autoSleepEnabled);
  setAutoSleepMinutes.value = String(s.autoSleepMinutes);
  timeoutPresetBtns.forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.minutes) === Number(s.autoSleepMinutes));
  });
  setMinAwakeTabs.value = String(s.minAwakeTabs);
  setRamThreshold.value = String(s.ramThresholdPercent || 0);
  setProtectPinned.checked = Boolean(s.protectPinned);
  setProtectAudible.checked = Boolean(s.protectAudible);
  setProtectUnsaved.checked = Boolean(s.protectUnsavedForms);
  setProtectActiveAll.checked = Boolean(s.protectActiveAllWindows);
  setProtectGrouped.checked = Boolean(s.protectGrouped);
  setManualRespect.checked = Boolean(s.manualRespectExclusions);
  setSyncAutoDiscardable.checked = Boolean(s.syncAutoDiscardable);
  setLeftClickAction.value = s.leftClickAction || 'snooze-current';
  setActiveSwitch.value = s.activeTabSwitchBehavior || 'nearest';
  setShowBadge.checked = Boolean(s.showBadge);
  setTheme.value = s.theme || 'system';

  // Whitelist chips
  whitelistChips.innerHTML = '';
  const list = s.whitelist || [];
  if (list.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'card-sub';
    empty.textContent = 'No domains whitelisted yet.';
    whitelistChips.appendChild(empty);
  } else {
    for (const entry of list) {
      const chip = document.createElement('span');
      chip.className = 'chip';
      const text = document.createElement('span');
      text.textContent = entry;
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'chip-remove';
      removeBtn.textContent = '×';
      removeBtn.title = `Remove ${entry}`;
      removeBtn.addEventListener('click', () => {
        const next = list.filter((item) => item !== entry);
        saveSettingsPatch({ whitelist: next }, `Removed ${entry}`).then(() => loadDashboard(false));
      });
      chip.appendChild(text);
      chip.appendChild(removeBtn);
      whitelistChips.appendChild(chip);
    }
  }
}

// --- Event Wiring ---

navTabs.forEach((btn) => {
  btn.addEventListener('click', () => {
    const view = btn.dataset.view;
    navTabs.forEach((b) => {
      const active = b.dataset.view === view;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    viewDashboard.classList.toggle('active', view === 'dashboard');
    viewSettings.classList.toggle('active', view === 'settings');
    if (view === 'dashboard' && pieChart) {
      setTimeout(() => pieChart.render(), 20);
    }
  });
});

quickAutoSleepToggle.addEventListener('change', () => {
  saveSettingsPatch(
    { autoSleepEnabled: quickAutoSleepToggle.checked },
    quickAutoSleepToggle.checked ? 'Auto-sleep enabled' : 'Auto-sleep paused'
  );
});

refreshBtn.addEventListener('click', () => loadDashboard(true));

modeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    chartMode = btn.dataset.mode;
    modeButtons.forEach((b) => b.classList.toggle('active', b === btn));
    renderChart();
  });
});

includeFreedToggle.addEventListener('change', () => {
  includeFreed = includeFreedToggle.checked;
  renderChart();
});

searchInput.addEventListener('input', () => {
  searchQuery = searchInput.value;
  renderTabTable();
});

filterButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    statusFilter = btn.dataset.filter;
    syncFilterButtons();
    renderTabTable();
  });
});

windowFilterSelect.addEventListener('change', () => {
  windowFilter = windowFilterSelect.value;
  renderTabTable();
});

sortSelect.addEventListener('change', () => {
  sortBy = sortSelect.value;
  renderTabTable();
});

snoozeOthersBtn.addEventListener('click', async () => {
  snoozeOthersBtn.disabled = true;
  const res = await sendMessage({ type: 'SNOOZE_OTHERS' });
  snoozeOthersBtn.disabled = false;
  if (res.ok) {
    showToast(`Snoozed ${res.count} tabs · Freed ~${formatBytes(res.savedBytes)}`);
    await loadDashboard(false);
  }
});

snoozeInactiveBtn.addEventListener('click', async () => {
  snoozeInactiveBtn.disabled = true;
  const res = await sendMessage({ type: 'SNOOZE_INACTIVE' });
  snoozeInactiveBtn.disabled = false;
  if (res.ok) {
    showToast(`Snoozed ${res.count} inactive tabs · Freed ~${formatBytes(res.savedBytes)}`);
    await loadDashboard(false);
  }
});

wakeAllBtn.addEventListener('click', async () => {
  wakeAllBtn.disabled = true;
  const res = await sendMessage({ type: 'WAKE_ALL' });
  if (res.ok) {
    showToast(`Woke ${res.count} snoozed tabs`);
    await loadDashboard(false);
  }
});

// Settings controls
setAutoSleepEnabled.addEventListener('change', () => {
  saveSettingsPatch({ autoSleepEnabled: setAutoSleepEnabled.checked }, 'Saved');
});

timeoutPresetBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const minutes = Number(btn.dataset.minutes);
    saveSettingsPatch({ autoSleepMinutes: minutes }, `Auto-sleep set to ${minutes}m`);
  });
});

setAutoSleepMinutes.addEventListener('change', () => {
  const val = Math.max(1, Math.min(10080, Number(setAutoSleepMinutes.value) || 30));
  saveSettingsPatch({ autoSleepMinutes: val }, `Auto-sleep set to ${val}m`);
});

setMinAwakeTabs.addEventListener('change', () => {
  const val = Math.max(0, Math.min(50, Number(setMinAwakeTabs.value) || 0));
  saveSettingsPatch({ minAwakeTabs: val }, 'Saved');
});

setRamThreshold.addEventListener('change', () => {
  saveSettingsPatch({ ramThresholdPercent: Number(setRamThreshold.value) || 0 }, 'Saved');
});

setProtectPinned.addEventListener('change', () => saveSettingsPatch({ protectPinned: setProtectPinned.checked }, 'Saved'));
setProtectAudible.addEventListener('change', () => saveSettingsPatch({ protectAudible: setProtectAudible.checked }, 'Saved'));
setProtectUnsaved.addEventListener('change', () => saveSettingsPatch({ protectUnsavedForms: setProtectUnsaved.checked }, 'Saved'));
setProtectActiveAll.addEventListener('change', () => saveSettingsPatch({ protectActiveAllWindows: setProtectActiveAll.checked }, 'Saved'));
setProtectGrouped.addEventListener('change', () => saveSettingsPatch({ protectGrouped: setProtectGrouped.checked }, 'Saved'));
setManualRespect.addEventListener('change', () => saveSettingsPatch({ manualRespectExclusions: setManualRespect.checked }, 'Saved'));
setSyncAutoDiscardable.addEventListener('change', () => saveSettingsPatch({ syncAutoDiscardable: setSyncAutoDiscardable.checked }, 'Saved'));
setLeftClickAction.addEventListener('change', () => saveSettingsPatch({ leftClickAction: setLeftClickAction.value }, 'Icon left-click updated'));
setActiveSwitch.addEventListener('change', () => saveSettingsPatch({ activeTabSwitchBehavior: setActiveSwitch.value }, 'Saved'));
setShowBadge.addEventListener('change', () => saveSettingsPatch({ showBadge: setShowBadge.checked }, 'Saved'));
setTheme.addEventListener('change', () => {
  saveSettingsPatch({ theme: setTheme.value }, 'Theme updated').then(() => {
    if (pieChart) pieChart.render();
  });
});

whitelistForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const entry = normalizeWhitelistEntry(whitelistInput.value);
  if (!entry) return;
  const current = dashboard?.settings?.whitelist || [];
  if (current.includes(entry)) {
    showToast(`${entry} is already whitelisted`);
    return;
  }
  whitelistInput.value = '';
  await saveSettingsPatch({ whitelist: [...current, entry] }, `Added ${entry}`);
  await loadDashboard(false);
});

exportSettingsBtn.addEventListener('click', () => {
  if (!dashboard?.settings) return;
  const blob = new Blob([JSON.stringify(dashboard.settings, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'tab-snoozer-settings.json';
  a.click();
  URL.revokeObjectURL(url);
  showToast('Settings exported');
});

importSettingsBtn.addEventListener('click', () => importFileInput.click());

importFileInput.addEventListener('change', async () => {
  const file = importFileInput.files?.[0];
  importFileInput.value = '';
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (typeof parsed !== 'object' || !parsed) throw new Error('Invalid JSON');
    await saveSettingsPatch(parsed, 'Settings imported');
    await loadDashboard(false);
  } catch {
    showToast('Invalid settings file');
  }
});

resetStatsBtn.addEventListener('click', async () => {
  const res = await sendMessage({ type: 'RESET_STATS' });
  if (res.ok) {
    showToast('Statistics reset');
    await loadDashboard(false);
  }
});

// Live updates when tabs change in Chrome
function scheduleLiveRefresh() {
  if (liveRefreshTimer) clearTimeout(liveRefreshTimer);
  liveRefreshTimer = setTimeout(() => loadDashboard(false), 450);
}

chrome.tabs.onCreated.addListener(scheduleLiveRefresh);
chrome.tabs.onRemoved.addListener(scheduleLiveRefresh);
chrome.tabs.onUpdated.addListener((_id, info) => {
  if (typeof info.discarded === 'boolean' || info.title || info.url) {
    scheduleLiveRefresh();
  }
});
chrome.tabs.onActivated.addListener(scheduleLiveRefresh);

// Initial load
loadDashboard(false).then(() => loadDashboard(true));
