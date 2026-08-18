// storage.js — clean, promisified helpers around chrome.storage.local
// Shared by background.js, popup.js and blocked.js (ES module).

export const DEFAULT_SETTINGS = Object.freeze({
  blockedSites: [],          // e.g. ["reddit.com", "twitter.com"]
  timeLimits: {},           // e.g. { "youtube.com": 3600 }  (seconds)
  theme: "auto",            // "light" | "dark" | "auto"
  idleTimeoutSeconds: 60,   // seconds of inactivity before pausing tracking
  notifyOnApproachingLimit: true, // chrome.notifications when usage crosses 80%
  softLimits: false,        // when true, warn at 80% but only block at 100%
  dailyGoalSec: 28800,      // daily focus goal in seconds (default 8h)
  categoryMap: {            // domain -> category mapping
    "github.com": "Work",
    "stackoverflow.com": "Work",
    "gmail.com": "Work",
    "youtube.com": "Social",
    "news.ycombinator.com": "Entertainment",
  },
});

// Focus session (Pomodoro) state stored independently so it survives SW teardown.
// Shape: { endAt: <ms epoch>, durationSec: <number>, startedAt: <ms epoch> } | null
export async function getFocusSession() {
  const { focusSession } = await chrome.storage.local.get("focusSession");
  if (!focusSession) return null;
  // Expired sessions are treated as absent.
  if (focusSession.endAt && focusSession.endAt <= Date.now()) return null;
  return focusSession;
}

export async function setFocusSession(session) {
  await chrome.storage.local.set({ focusSession: session || null });
  return session;
}

// Track which (domain, day) we've already fired an "approaching limit"
// notification for, so we don't spam the user. Shape: { "YYYY-MM-DD": ["domain"] }
export async function getNotifiedToday() {
  const today = getTodayKey();
  const { notifiedLimit, notifiedLimitDate } = await chrome.storage.local.get([
    "notifiedLimit",
    "notifiedLimitDate",
  ]);
  if (notifiedLimitDate !== today) return [];
  return Array.isArray(notifiedLimit) ? notifiedLimit : [];
}

export async function markNotified(domain) {
  const today = getTodayKey();
  const { notifiedLimit, notifiedLimitDate } = await chrome.storage.local.get([
    "notifiedLimit",
    "notifiedLimitDate",
  ]);
  const list = notifiedLimitDate === today && Array.isArray(notifiedLimit) ? notifiedLimit : [];
  if (!list.includes(domain)) list.push(domain);
  await chrome.storage.local.set({ notifiedLimit: list, notifiedLimitDate: today });
  return list;
}

export async function clearNotifiedFor(domain) {
  // Called when the daily usage is reset for a domain — let the next crossing re-fire.
  const list = (await getNotifiedToday()).filter((d) => d !== domain);
  await chrome.storage.local.set({ notifiedLimit: list, notifiedLimitDate: getTodayKey() });
}

// ---------- date helpers ----------
export function getTodayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getHourKey(date = new Date()) {
  return String(date.getHours()).padStart(2, "0");
}

// Returns array of last `n` date keys ending today (oldest first).
export function getLastNDays(n, today = new Date()) {
  const keys = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    keys.push(getTodayKey(d));
  }
  return keys;
}

// ---------- domain helpers ----------
const URL_PREFIX = /^https?:\/\//i;

export function getDomain(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  let url;
  try {
    url = new URL(rawUrl.startsWith("http") ? rawUrl : "https://" + rawUrl.replace(URL_PREFIX, ""));
  } catch {
    return null;
  }
  let host = url.hostname.toLowerCase();
  // strip leading "www."
  if (host.startsWith("www.")) host = host.slice(4);
  return host || null;
}

// Normalize a user-typed site string to a comparable domain token.
export function normalizeSite(input) {
  if (!input) return "";
  const domain = getDomain(input.trim());
  return domain || input.trim().toLowerCase().replace(/^www\./, "");
}

// ---------- low-level storage ----------
export function getAll() {
  return chrome.storage.local.get(null);
}

export function getKeys(keys) {
  return chrome.storage.local.get(keys);
}

export function setKeys(obj) {
  return chrome.storage.local.set(obj);
}

// ---------- settings ----------
export async function getSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

export async function saveSettings(settings) {
  const merged = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  await chrome.storage.local.set({ settings: merged });
  return merged;
}

// ---------- tracking data ----------
export async function getTrackingData() {
  const { trackingData } = await chrome.storage.local.get("trackingData");
  return trackingData || {};
}

export async function getDay(dateKey = getTodayKey()) {
  const tracking = await getTrackingData();
  return tracking[dateKey] || {};
}

// ---------- daily usage (resets each day) ----------
export async function getDailyUsage() {
  const { dailyUsage, dailyUsageDate } = await chrome.storage.local.get([
    "dailyUsage",
    "dailyUsageDate",
  ]);
  const today = getTodayKey();
  if (dailyUsageDate !== today) {
    // Stale — reset for the new day.
    await chrome.storage.local.set({ dailyUsage: {}, dailyUsageDate: today });
    return {};
  }
  return dailyUsage || {};
}

export async function getDailyUsageFor(domain) {
  const usage = await getDailyUsage();
  return usage[domain] || 0;
}

// ---------- the core write: record elapsed time for a domain ----------
export async function recordTime(domain, seconds, now = new Date()) {
  if (!domain || seconds <= 0) return { usage: 0, limit: 0, exceeded: false };

  const today = getTodayKey(now);
  const hour = getHourKey(now);

  const data = await chrome.storage.local.get([
    "trackingData",
    "dailyUsage",
    "dailyUsageDate",
    "settings",
  ]);

  const tracking = data.trackingData || {};
  const dayEntry = tracking[today] || {};
  const domEntry = dayEntry[domain] || { totalSeconds: 0, hourlyBreakdown: {} };
  domEntry.totalSeconds = (domEntry.totalSeconds || 0) + seconds;
  domEntry.hourlyBreakdown[hour] = (domEntry.hourlyBreakdown[hour] || 0) + seconds;
  dayEntry[domain] = domEntry;
  tracking[today] = dayEntry;

  // daily usage (reset if stale)
  const usage = data.dailyUsageDate === today ? data.dailyUsage || {} : {};
  usage[domain] = (usage[domain] || 0) + seconds;

  await chrome.storage.local.set({
    trackingData: tracking,
    dailyUsage: usage,
    dailyUsageDate: today,
  });

  const settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  const limit = settings.timeLimits?.[domain] || 0;
  return {
    usage: usage[domain],
    limit,
    exceeded: limit > 0 && usage[domain] >= limit,
  };
}

// ---------- blocked-site helpers ----------
export async function addBlockedSite(siteInput) {
  const token = normalizeSite(siteInput);
  if (!token) return [];
  const settings = await getSettings();
  if (!settings.blockedSites.includes(token)) {
    settings.blockedSites.push(token);
    await saveSettings(settings);
  }
  return settings.blockedSites;
}

export async function removeBlockedSite(siteInput) {
  const token = normalizeSite(siteInput);
  const settings = await getSettings();
  settings.blockedSites = settings.blockedSites.filter((s) => s !== token && s !== siteInput);
  await saveSettings(settings);
  return settings.blockedSites;
}

export async function setTimeLimit(siteInput, seconds) {
  const token = normalizeSite(siteInput);
  if (!token) return;
  const settings = await getSettings();
  if (!settings.timeLimits) settings.timeLimits = {};
  if (seconds && seconds > 0) {
    settings.timeLimits[token] = Math.floor(seconds);
  } else {
    delete settings.timeLimits[token];
  }
  await saveSettings(settings);
  return settings.timeLimits;
}

export async function removeTimeLimit(siteInput) {
  const token = normalizeSite(siteInput);
  const settings = await getSettings();
  if (settings.timeLimits) delete settings.timeLimits[token];
  await saveSettings(settings);
  return settings.timeLimits;
}

// Reset today's usage for a single domain (used by the "Extend today" button).
export async function resetDailyUsageFor(domain) {
  const { dailyUsage, dailyUsageDate } = await chrome.storage.local.get([
    "dailyUsage",
    "dailyUsageDate",
  ]);
  const today = getTodayKey();
  const usage = dailyUsageDate === today ? dailyUsage || {} : {};
  delete usage[domain];
  await chrome.storage.local.set({ dailyUsage: usage, dailyUsageDate: today });
}

// ---------- formatting helpers (shared by popup + blocked page) ----------
export function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${sec}s`;
  return `${sec}s`;
}

export function formatShortDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

export function formatClock(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  if (h > 0) return `${h}:${pad(m)}:${pad(ss)}`;
  return `${m}:${pad(ss)}`;
}
