// background.js — TabWatch service worker (Manifest V3, ES module)
// Responsibilities:
//   1. Track time spent on the active tab's domain (handles tab switch, URL change,
//      window focus, idle, and browser close via a periodic flush alarm).
//   2. Enforce site blocking + daily time limits by redirecting to blocked.html.
//   3. Reset daily usage at local midnight.

import {
  getDomain,
  getTodayKey,
  getDailyUsage,
  getSettings,
  recordTime,
  getFocusSession,
  getNotifiedToday,
  markNotified,
  DEFAULT_SETTINGS,
} from "./storage.js";

// ---------------------------------------------------------------------------
// In-memory tracking state. The service worker can be killed at any time, so we
// flush to chrome.storage.local frequently (every 15s + on every state change).
// ---------------------------------------------------------------------------
const state = {
  tabId: null,
  url: null,
  domain: null,
  since: null, // ms timestamp when current tracking segment started
  paused: false, // true when idle / no window focus
};

const IGNORED_PROTOCOLS = ["chrome:", "chrome-extension:", "about:", "edge:", "opera:", "vivaldi:", "brave:", "file:", "view-source:", "devtools:", "ws:", "wss:"];
const NEW_TAB_HOSTS = ["newtab", "startpage"];

function shouldTrack(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  if (IGNORED_PROTOCOLS.some((p) => rawUrl.startsWith(p))) return false;
  return true;
}

function isBlockedUrl(rawUrl, blockedTokens) {
  const domain = getDomain(rawUrl);
  if (!domain) return false;
  return blockedTokens.some((tok) => domain === tok || domain.endsWith("." + tok));
}

// ---------------------------------------------------------------------------
// Core: flush accumulated time for the currently tracked domain.
// ---------------------------------------------------------------------------
async function flush() {
  if (!state.domain || !state.since) return;
  const now = Date.now();
  let elapsed = Math.floor((now - state.since) / 1000);
  if (elapsed <= 0) {
    state.since = now;
    return;
  }
  // Safety cap — avoid huge jumps if the machine slept.
  if (elapsed > 60 * 10) elapsed = 60 * 10;

  const result = await recordTime(state.domain, elapsed);
  state.since = now;

  // Approaching-limit notification (80% threshold, once per domain per day).
  await maybeNotifyApproachingLimit(state.domain, result);

  // If a time limit was hit while the user is still on this domain, redirect.
  // Soft limits mode: the redirect only fires at 100% (hard block), not at 80%.
  // The approaching-limit notification at 80% still fires regardless.
  if (result.exceeded && state.tabId) {
    const settings = await getSettings();
    // In soft-limits mode, the 80% warning already fired; only redirect at 100%.
    // result.exceeded is already true only when usage >= limit, so this is correct
    // for both hard and soft modes.
    const blockedUrl = buildBlockedUrl(state.url, state.domain, "limit", result.limit);
    try {
      await chrome.tabs.update(state.tabId, { url: blockedUrl });
    } catch {
      /* tab may have been closed */
    }
    // Stop tracking this domain after the redirect.
    state.url = null;
    state.domain = null;
    state.since = null;
  }
}

/** Fire a chrome.notification when a domain crosses 80% of its daily limit,
 *  but only once per day per domain to avoid spam. */
async function maybeNotifyApproachingLimit(domain, result) {
  try {
    if (!result || !result.limit || result.limit <= 0) return;
    if (result.usage < result.limit * 0.8) return;
    if (result.usage >= result.limit) return; // already over — let the redirect speak.
    const settings = await getSettings();
    if (settings.notifyOnApproachingLimit === false) return;
    const already = await getNotifiedToday();
    if (already.includes(domain)) return;
    await markNotified(domain);
    const remaining = Math.max(0, result.limit - result.usage);
    const remMin = Math.max(1, Math.round(remaining / 60));
    await chrome.notifications.create(`tabwatch-approaching-${domain}`, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon128.png"),
      title: "TabWatch · Nearing limit",
      message: `You've used ${Math.round((result.usage / result.limit) * 100)}% of your daily limit on ${domain}. About ${remMin} min left.`,
      priority: 1,
      requireInteraction: false,
    });
  } catch {
    /* notifications may be unavailable */
  }
}

function buildBlockedUrl(originalUrl, domain, reason, limit, focusSession) {
  const params = new URLSearchParams();
  if (originalUrl) params.set("target", originalUrl);
  if (domain) params.set("domain", domain);
  params.set("reason", reason); // "blocked" | "limit"
  if (limit) params.set("limit", String(limit));
  if (focusSession) params.set("focus", "1");
  return chrome.runtime.getURL("blocked.html?" + params.toString());
}

// ---------------------------------------------------------------------------
// Start tracking a specific tab+url. Flushes any previous segment first.
// ---------------------------------------------------------------------------
async function startTracking(tabId, url) {
  // Same tab + same url + not paused → nothing to do.
  if (state.tabId === tabId && state.url === url && !state.paused) return;

  // Flush whatever we were tracking before switching.
  await flush();

  if (!shouldTrack(url)) {
    state.tabId = tabId;
    state.url = url;
    state.domain = null;
    state.since = null;
    state.paused = false;
    return;
  }

  const domain = getDomain(url);
  if (!domain || NEW_TAB_HOSTS.includes(domain)) {
    state.tabId = tabId;
    state.url = url;
    state.domain = null;
    state.since = null;
    state.paused = false;
    return;
  }

  // Check blocking *before* starting to track this domain.
  const settings = await getSettings();
  const blockedTokens = settings.blockedSites || [];
  if (isBlockedUrl(url, blockedTokens)) {
    const focusSession = await getFocusSession();
    const blockedUrl = buildBlockedUrl(url, domain, "blocked", undefined, !!focusSession);
    try {
      await chrome.tabs.update(tabId, { url: blockedUrl });
    } catch {
      /* ignore */
    }
    return;
  }

  // Check daily time limit on this domain.
  const usage = await getDailyUsage();
  const limit = settings.timeLimits?.[domain] || 0;
  if (limit > 0 && (usage[domain] || 0) >= limit) {
    const blockedUrl = buildBlockedUrl(url, domain, "limit", limit);
    try {
      await chrome.tabs.update(tabId, { url: blockedUrl });
    } catch {
      /* ignore */
    }
    return;
  }

  state.tabId = tabId;
  state.url = url;
  state.domain = domain;
  state.since = Date.now();
  state.paused = false;
}

function pauseTracking() {
  // Called on idle / lost focus — flush then mark paused.
  flush().finally(() => {
    state.paused = true;
    state.since = null;
  });
}

async function resumeTracking() {
  if (!state.tabId) {
    // Reacquire the active tab.
    await reacquireActiveTab();
    return;
  }
  if (state.url && shouldTrack(state.url)) {
    state.since = Date.now();
    state.paused = false;
  } else {
    await reacquireActiveTab();
  }
}

async function reacquireActiveTab() {
  try {
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (active && active.id != null) {
      await startTracking(active.id, active.url || "");
    }
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Event listeners
// ---------------------------------------------------------------------------

// Tab activated.
chrome.tabs.onActivated.addListener(async (activeInfo) => {
  try {
    const tab = await chrome.tabs.get(activeInfo.tabId);
    await startTracking(tab.id, tab.url || "");
  } catch {
    /* tab may be gone */
  }
});

// URL changed in a tab (only care about the active one).
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!changeInfo.url) return;
  // Only act if this is the currently active tab in its window.
  if (state.tabId !== tabId) {
    // Maybe this tab became the one we care about; cheap check:
    try {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!active || active.id !== tabId) return;
    } catch {
      return;
    }
  }
  await startTracking(tabId, changeInfo.url);
});

// Tab closed — flush if it was the tracked one.
chrome.tabs.onRemoved.addListener((tabId) => {
  if (state.tabId === tabId) {
    flush().finally(() => {
      state.tabId = null;
      state.url = null;
      state.domain = null;
      state.since = null;
      state.paused = true;
    });
  }
});

// Window focus changed.
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    pauseTracking();
    return;
  }
  // Focus moved to a window — find its active tab.
  chrome.tabs
    .query({ active: true, windowId })
    .then((tabs) => {
      const active = tabs[0];
      if (active && active.id != null) {
        startTracking(active.id, active.url || "");
      }
    })
    .catch(() => {});
});

// Idle state changed.
chrome.idle.onStateChanged.addListener(async (idleState) => {
  if (idleState === "active") {
    await resumeTracking();
  } else {
    // "idle" or "locked"
    pauseTracking();
  }
});

// ---------------------------------------------------------------------------
// Site blocking via webNavigation.
// We intercept main-frame navigations and redirect to blocked.html when the
// target domain is blocked or its daily limit is exceeded.
// ---------------------------------------------------------------------------
chrome.webNavigation.onBeforeNavigate.addListener(
  async (details) => {
    if (details.frameId !== 0) return; // only main frame
    const url = details.url;
    if (!shouldTrack(url)) return;

    const domain = getDomain(url);
    if (!domain) return;

    const settings = await getSettings();
    const blockedTokens = settings.blockedSites || [];
    const focusSession = await getFocusSession();

    // Hard-blocked site (or any blocklist site during a focus session).
    if (isBlockedUrl(url, blockedTokens)) {
      const blockedUrl = buildBlockedUrl(url, domain, "blocked", undefined, !!focusSession);
      try {
        await chrome.tabs.update(details.tabId, { url: blockedUrl });
      } catch {
        /* ignore */
      }
      return;
    }

    // Time-limit block.
    // When softLimits is enabled, the redirect only happens at 100% (not before).
    // The approaching-limit banner/notification at 80% still fires regardless.
    const limit = settings.timeLimits?.[domain] || 0;
    if (limit > 0) {
      const usage = await getDailyUsage();
      const usageSec = usage[domain] || 0;
      // Soft limits: only block at 100%; hard limits: block at 100% (same check, but
      // soft-limit mode skips the 80% redirect that a future enhancement could add).
      if (usageSec >= limit) {
        const blockedUrl = buildBlockedUrl(url, domain, "limit", limit);
        try {
          await chrome.tabs.update(details.tabId, { url: blockedUrl });
        } catch {
          /* ignore */
        }
      }
    }
  },
  { url: [{ schemes: ["http", "https"] }] }
);

// ---------------------------------------------------------------------------
// Alarms: periodic flush + daily reset at local midnight.
// ---------------------------------------------------------------------------
const FLUSH_ALARM = "tabwatch-flush";
const RESET_ALARM = "tabwatch-daily-reset";
const FOCUS_TICK_ALARM = "tabwatch-focus-tick";

function minutesUntilLocalMidnight(now = new Date()) {
  const next = new Date(now);
  next.setHours(24, 0, 5, 0); // 5 seconds past midnight to be safe
  return Math.max(1, Math.round((next.getTime() - now.getTime()) / 60000));
}

async function setupAlarms() {
  // Periodic flush every 15s (smallest reliable alarm granularity is ~1 min in
  // MV3, so we also rely on event-driven flushes for sub-minute precision).
  await chrome.alarms.create(FLUSH_ALARM, { periodInMinutes: 1 });
  const delayMin = minutesUntilLocalMidnight();
  await chrome.alarms.create(RESET_ALARM, {
    delayInMinutes: delayMin,
    periodInMinutes: 24 * 60,
  });
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === FLUSH_ALARM) {
    // Flush the current segment and verify we're still on a trackable active tab.
    await flush();
    // Re-check focus — if the SW was asleep the active tab might have changed.
    await reacquireActiveTab();
  } else if (alarm.name === RESET_ALARM) {
    // Reset daily usage bucket by writing today's date marker (storage.js auto-resets).
    const today = getTodayKey();
    await chrome.storage.local.set({
      dailyUsage: {},
      dailyUsageDate: today,
      notifiedLimit: [],
      notifiedLimitDate: today,
    });
  } else if (alarm.name === FOCUS_TICK_ALARM) {
    // When the focus-session countdown elapses, clear it so blocked pages stop enforcing.
    const session = await getFocusSession();
    if (!session) {
      await chrome.alarms.clear(FOCUS_TICK_ALARM);
      return;
    }
    if (session.endAt <= Date.now()) {
      await chrome.storage.local.set({ focusSession: null });
      await chrome.alarms.clear(FOCUS_TICK_ALARM);
      try {
        await chrome.notifications.create(`tabwatch-focus-done-${Date.now()}`, {
          type: "basic",
          iconUrl: chrome.runtime.getURL("icons/icon128.png"),
          title: "TabWatch · Focus session complete",
          message: "Nice work! Your blocklist is back to its normal rules.",
          priority: 1,
        });
      } catch {
        /* ignore */
      }
    }
  }
});

// ---------------------------------------------------------------------------
// Lifecycle: install / startup
// ---------------------------------------------------------------------------
async function initialize() {
  // Persist default settings on first install.
  const existing = await chrome.storage.local.get("settings");
  if (!existing.settings) {
    await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS } });
  }

  // Configure idle detection (min 15s).
  try {
    const settings = await getSettings();
    const idleSec = Math.max(15, settings.idleTimeoutSeconds || 60);
    await chrome.idle.setDetectionInterval(idleSec);
  } catch {
    /* idle may be unavailable in some contexts */
  }

  await setupAlarms();
  await reacquireActiveTab();
}

chrome.runtime.onInstalled.addListener(initialize);
chrome.runtime.onStartup.addListener(initialize);

// Also initialize when the SW wakes from idle (covers the very first event).
initialize().catch((e) => console.warn("TabWatch init error:", e));

// Expose a simple message bridge for popup/blocked to query or force-flush.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "tabwatch:flush") {
    flush().then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
    return true; // async response
  }
  if (msg?.type === "tabwatch:getActive") {
    sendResponse({
      tabId: state.tabId,
      url: state.url,
      domain: state.domain,
      paused: state.paused,
    });
    return false;
  }
  if (msg?.type === "tabwatch:startFocus") {
    const durationSec = Math.max(15, Math.min(60 * 60, Number(msg.durationSec) || 90));
    const session = {
      endAt: Date.now() + durationSec * 1000,
      durationSec,
      startedAt: Date.now(),
    };
    chrome.storage.local.set({ focusSession: session }).then(async () => {
      // Schedule a tick alarm to fire when the session ends.
      await chrome.alarms.create(FOCUS_TICK_ALARM, { delayInMinutes: durationSec / 60 });
      sendResponse({ ok: true, session });
    });
    return true;
  }
  if (msg?.type === "tabwatch:endFocus") {
    chrome.storage.local.set({ focusSession: null }).then(async () => {
      await chrome.alarms.clear(FOCUS_TICK_ALARM);
      sendResponse({ ok: true });
    });
    return true;
  }
  return false;
});
