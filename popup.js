import { formatBytes, getDisplayHost, getHostname, sortTabs } from './shared/constants.js';

const countsLabel = document.getElementById('countsLabel');
const currentTabHint = document.getElementById('currentTabHint');
const otherTabsHint = document.getElementById('otherTabsHint');
const snoozeCurrentBtn = document.getElementById('snoozeCurrentBtn');
const snoozeOthersBtn = document.getElementById('snoozeOthersBtn');
const wakeAllBtn = document.getElementById('wakeAllBtn');
const whitelistBtn = document.getElementById('whitelistBtn');
const activeMemVal = document.getElementById('activeMemVal');
const freedMemVal = document.getElementById('freedMemVal');
const sysRamVal = document.getElementById('sysRamVal');
const sysRamBar = document.getElementById('sysRamBar');
const windowTabCount = document.getElementById('windowTabCount');
const tabList = document.getElementById('tabList');
const openSettingsTop = document.getElementById('openSettingsTop');
const openDashboardBtn = document.getElementById('openDashboardBtn');
const toastEl = document.getElementById('toast');

let state = {
  targetWindowId: null,
  currentTab: null,
  dashboard: null
};

let toastTimer = null;

function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add('visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 1800);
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

async function resolveTargetWindowId() {
  const params = new URLSearchParams(window.location.search);
  const isStandalone = params.get('standalone') === '1';

  if (!isStandalone) {
    try {
      const current = await chrome.windows.getCurrent();
      if (current && current.type === 'normal') return current.id;
    } catch {
      // fall back to querying normal windows
    }
  }

  const windows = await chrome.windows.getAll({ windowTypes: ['normal'], populate: false });
  if (!windows.length) return null;
  const focused = windows.find((w) => w.focused);
  return (focused || windows[windows.length - 1]).id;
}

function applyTheme(theme) {
  if (theme === 'dark' || theme === 'light') {
    document.documentElement.setAttribute('data-theme', theme);
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
}

async function loadData(measure = true) {
  state.targetWindowId = await resolveTargetWindowId();
  const res = await sendMessage({
    type: 'GET_DASHBOARD_DATA',
    measure,
    windowId: state.targetWindowId
  });
  if (!res.ok || !res.data) {
    showToast(res.reason || 'Failed to load tabs');
    return;
  }

  state.dashboard = res.data;
  applyTheme(res.data.settings?.theme || 'system');
  render();
}

function render() {
  const data = state.dashboard;
  if (!data) return;

  const allTabs = data.tabs || [];
  const winId = state.targetWindowId ?? data.activeWindowId;
  const windowTabs = sortTabs(
    allTabs.filter((t) => t.windowId === winId),
    'browser-order'
  );
  const currentTab = windowTabs.find((t) => t.active) || windowTabs[0] || null;
  state.currentTab = currentTab;

  const awakeTotal = allTabs.filter((t) => !t.discarded).length;
  const snoozedTotal = allTabs.filter((t) => t.discarded).length;
  countsLabel.textContent = `${awakeTotal} awake · ${snoozedTotal} snoozed`;

  // Current tab button
  if (currentTab && currentTab.discardable && !currentTab.discarded) {
    snoozeCurrentBtn.disabled = false;
    currentTabHint.textContent = getDisplayHost(currentTab.url);
  } else {
    snoozeCurrentBtn.disabled = true;
    currentTabHint.textContent = currentTab ? 'Protected browser page' : 'No active tab';
  }

  // Snooze others button
  const otherAwake = windowTabs.filter(
    (t) => (!currentTab || t.id !== currentTab.id) && !t.discarded && t.discardable
  );
  snoozeOthersBtn.disabled = otherAwake.length === 0;
  otherTabsHint.textContent = `${otherAwake.length} awake ${otherAwake.length === 1 ? 'tab' : 'tabs'}`;

  // Wake all button
  wakeAllBtn.textContent = `Wake All Snoozed (${snoozedTotal})`;
  wakeAllBtn.disabled = snoozedTotal === 0;

  // Whitelist button
  const host = currentTab ? getHostname(currentTab.url).replace(/^www\./, '') : '';
  if (host) {
    whitelistBtn.disabled = false;
    const isWl = Boolean(currentTab.whitelisted);
    whitelistBtn.classList.toggle('active', isWl);
    whitelistBtn.textContent = isWl ? `✓ Never Sleep (${host})` : `Never Sleep Site`;
  } else {
    whitelistBtn.disabled = true;
    whitelistBtn.classList.remove('active');
    whitelistBtn.textContent = 'Never Sleep Site';
  }

  // Memory summary
  const activeBytes = allTabs.filter((t) => !t.discarded).reduce((sum, t) => sum + (t.memoryBytes || 0), 0);
  const freedBytes = allTabs.filter((t) => t.discarded).reduce((sum, t) => sum + (t.snoozedMemoryBytes || 0), 0);
  activeMemVal.textContent = `~${formatBytes(activeBytes)}`;
  freedMemVal.textContent = freedBytes > 0 ? `~${formatBytes(freedBytes)}` : '0 MB';

  if (data.systemMemory) {
    sysRamVal.textContent = `${data.systemMemory.usedPercent}%`;
    sysRamBar.style.width = `${data.systemMemory.usedPercent}%`;
    sysRamBar.style.backgroundColor =
      data.systemMemory.usedPercent >= 85
        ? '#ef4444'
        : data.systemMemory.usedPercent >= 70
          ? '#f59e0b'
          : '#6366f1';
  } else {
    sysRamVal.textContent = '—';
    sysRamBar.style.width = '0%';
  }

  // Tab list for current window
  windowTabCount.textContent = `${windowTabs.length} ${windowTabs.length === 1 ? 'tab' : 'tabs'}`;
  tabList.innerHTML = '';

  for (const tab of windowTabs) {
    const row = document.createElement('div');
    row.className = `tab-row${tab.discarded ? ' snoozed' : ''}`;

    const icon = document.createElement('img');
    icon.className = 'tab-favicon';
    icon.src = tab.favIconUrl && tab.favIconUrl.startsWith('http') ? tab.favIconUrl : 'icons/icon16.png';
    icon.alt = '';
    icon.addEventListener('error', () => {
      icon.src = 'icons/icon16.png';
    });

    const info = document.createElement('div');
    info.className = 'tab-info';
    info.addEventListener('click', async () => {
      await sendMessage({ type: 'FOCUS_TAB', tabId: tab.id });
    });

    const title = document.createElement('div');
    title.className = 'tab-title';
    title.textContent = tab.title;

    const meta = document.createElement('div');
    meta.className = 'tab-meta';

    const hostEl = document.createElement('span');
    hostEl.textContent = getDisplayHost(tab.url);

    const memEl = document.createElement('span');
    memEl.className = `tab-mem${tab.discarded ? ' snoozed' : ''}`;
    memEl.textContent = tab.discarded
      ? 'Snoozed (0 MB)'
      : tab.memoryBytes > 0
        ? `~${formatBytes(tab.memoryBytes)}`
        : '—';

    meta.appendChild(hostEl);
    meta.appendChild(document.createTextNode('·'));
    meta.appendChild(memEl);
    if (tab.active) {
      meta.appendChild(document.createTextNode('· Active'));
    }

    info.appendChild(title);
    info.appendChild(meta);

    const btn = document.createElement('button');
    btn.type = 'button';
    if (tab.discarded) {
      btn.className = 'row-btn wake';
      btn.textContent = 'Wake';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        await sendMessage({ type: 'WAKE_TAB', tabId: tab.id });
        showToast('Tab woken up');
        await loadData(false);
      });
    } else {
      btn.className = 'row-btn';
      btn.textContent = 'Snooze';
      btn.disabled = !tab.discardable;
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const res = await sendMessage({ type: 'SNOOZE_TAB', tabId: tab.id });
        if (res.ok) {
          showToast(res.savedBytes ? `Freed ~${formatBytes(res.savedBytes)}` : 'Tab snoozed');
        } else {
          showToast(res.reason || 'Could not snooze tab');
        }
        await loadData(false);
      });
    }

    row.appendChild(icon);
    row.appendChild(info);
    row.appendChild(btn);
    tabList.appendChild(row);
  }
}

snoozeCurrentBtn.addEventListener('click', async () => {
  if (!state.currentTab) return;
  snoozeCurrentBtn.disabled = true;
  const res = await sendMessage({ type: 'SNOOZE_TAB', tabId: state.currentTab.id });
  if (res.ok) {
    showToast(res.savedBytes ? `Snoozed · Freed ~${formatBytes(res.savedBytes)}` : 'Current tab snoozed');
  } else {
    showToast(res.reason || 'Cannot snooze this tab');
  }
  await loadData(false);
});

snoozeOthersBtn.addEventListener('click', async () => {
  snoozeOthersBtn.disabled = true;
  const res = await sendMessage({ type: 'SNOOZE_OTHERS', windowId: state.targetWindowId });
  if (res.ok) {
    showToast(`Snoozed ${res.count} tabs · Freed ~${formatBytes(res.savedBytes)}`);
  } else {
    showToast(res.reason || 'Action failed');
  }
  await loadData(false);
});

wakeAllBtn.addEventListener('click', async () => {
  wakeAllBtn.disabled = true;
  const res = await sendMessage({ type: 'WAKE_ALL' });
  if (res.ok) {
    showToast(`Woke ${res.count} snoozed tabs`);
  }
  await loadData(false);
});

whitelistBtn.addEventListener('click', async () => {
  if (!state.currentTab?.url) return;
  const res = await sendMessage({ type: 'TOGGLE_WHITELIST', url: state.currentTab.url });
  if (res.ok) {
    showToast(res.whitelisted ? `Whitelisted ${res.host}` : `Removed ${res.host}`);
  } else {
    showToast(res.reason || 'Cannot whitelist this page');
  }
  await loadData(false);
});

async function openOptions() {
  await sendMessage({ type: 'OPEN_OPTIONS' });
}

openSettingsTop.addEventListener('click', openOptions);
openDashboardBtn.addEventListener('click', openOptions);

// Render fast from cached data first, then refresh live measurements
loadData(false).then(() => loadData(true));
