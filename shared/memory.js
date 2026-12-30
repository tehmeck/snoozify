const MB = 1024 * 1024;

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))
  ]);
}

function collectPageMetrics() {
  let jsHeapUsed = 0;
  let jsHeapTotal = 0;
  try {
    if (performance && performance.memory) {
      jsHeapUsed = performance.memory.usedJSHeapSize || 0;
      jsHeapTotal = performance.memory.totalJSHeapSize || 0;
    }
  } catch {
    // ignore
  }

  let domNodes = 0;
  let iframeCount = 0;
  let mediaBytes = 0;
  let videoCount = 0;

  try {
    domNodes = document.getElementsByTagName('*').length;
    iframeCount = document.querySelectorAll('iframe').length;

    const imgs = document.querySelectorAll('img');
    for (let i = 0; i < Math.min(imgs.length, 250); i++) {
      const img = imgs[i];
      if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
        mediaBytes += img.naturalWidth * img.naturalHeight * 4;
      }
    }

    const canvases = document.querySelectorAll('canvas');
    for (let i = 0; i < Math.min(canvases.length, 50); i++) {
      const c = canvases[i];
      mediaBytes += (c.width || 0) * (c.height || 0) * 4;
    }

    videoCount = document.querySelectorAll('video').length;
  } catch {
    // ignore
  }

  return { jsHeapUsed, jsHeapTotal, domNodes, iframeCount, mediaBytes, videoCount };
}

function checkUnsavedFormsInPage() {
  try {
    const inputs = document.querySelectorAll(
      'input[type="text"], input[type="email"], input[type="search"], input[type="url"], input[type="tel"], input[type="number"], input[type="password"], input:not([type])'
    );
    for (const el of inputs) {
      if (el.disabled || el.readOnly) continue;
      if (el.value && el.value.trim().length > 0 && el.value !== el.defaultValue) {
        return true;
      }
    }
    const textareas = document.querySelectorAll('textarea');
    for (const el of textareas) {
      if (el.disabled || el.readOnly) continue;
      if (el.value && el.value.trim().length > 0 && el.value !== el.defaultValue) {
        return true;
      }
    }
    const editables = document.querySelectorAll('[contenteditable="true"]');
    for (const el of editables) {
      if (el === document.activeElement && (el.textContent || '').trim().length > 0) {
        return true;
      }
    }
  } catch {
    // ignore
  }
  return false;
}

export async function measureTabMemory(tab) {
  const now = Date.now();
  if (!tab || tab.discarded) {
    return {
      totalBytes: 0,
      jsHeapUsed: 0,
      jsHeapTotal: 0,
      domNodes: 0,
      iframeCount: 0,
      measuredAt: now,
      source: 'discarded'
    };
  }

  const url = tab.url || '';
  const isHttp = url.startsWith('http://') || url.startsWith('https://');

  if (isHttp && chrome.scripting?.executeScript) {
    try {
      const results = await withTimeout(
        chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: 'MAIN',
          func: collectPageMetrics
        }),
        1500
      );

      const m = results?.[0]?.result;
      if (m) {
        const baseRenderer = 32 * MB;
        const jsFootprint = m.totalJSHeapSize || m.jsHeapTotal || m.jsHeapUsed * 1.35 || 12 * MB;
        const domFootprint = (m.domNodes || 0) * 1800;
        const iframeFootprint = (m.iframeCount || 0) * 12 * MB;
        const mediaFootprint = Math.min(m.mediaBytes || 0, 350 * MB);
        const videoFootprint = (m.videoCount || 0) * 24 * MB;

        const totalBytes = Math.round(
          baseRenderer + jsFootprint + domFootprint + iframeFootprint + mediaFootprint + videoFootprint
        );

        return {
          totalBytes,
          jsHeapUsed: m.jsHeapUsed || 0,
          jsHeapTotal: m.jsHeapTotal || 0,
          domNodes: m.domNodes || 0,
          iframeCount: m.iframeCount || 0,
          measuredAt: now,
          source: 'measured'
        };
      }
    } catch {
      // restricted page, Web Store, PDF, or still loading
    }
  }

  const isInternal = url.startsWith('chrome://') || url.startsWith('chrome-extension://') || url.startsWith('about:');
  return {
    totalBytes: isInternal ? 26 * MB : 38 * MB,
    jsHeapUsed: 0,
    jsHeapTotal: 0,
    domNodes: 0,
    iframeCount: 0,
    measuredAt: now,
    source: 'estimated'
  };
}

export async function measureTabsInBatches(tabs, batchSize = 6) {
  const results = new Map();
  for (let i = 0; i < tabs.length; i += batchSize) {
    const chunk = tabs.slice(i, i + batchSize);
    const measurements = await Promise.all(
      chunk.map(async (tab) => [tab.id, await measureTabMemory(tab)])
    );
    for (const [id, data] of measurements) {
      results.set(id, data);
    }
  }
  return results;
}

export async function getSystemMemory() {
  try {
    if (!chrome.system?.memory?.getInfo) return null;
    const info = await chrome.system.memory.getInfo();
    const capacity = info.capacity || 0;
    const availableCapacity = info.availableCapacity || 0;
    const usedCapacity = Math.max(0, capacity - availableCapacity);
    const usedPercent = capacity > 0 ? Math.round((usedCapacity / capacity) * 100) : 0;
    return { capacity, availableCapacity, usedCapacity, usedPercent };
  } catch {
    return null;
  }
}

export async function checkTabHasUnsavedForm(tabId) {
  try {
    const results = await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId },
        func: checkUnsavedFormsInPage
      }),
      1000
    );
    return Boolean(results?.[0]?.result);
  } catch {
    return false;
  }
}
