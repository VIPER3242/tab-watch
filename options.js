// options.js — TabWatch full-page options. ES module.
import {
  getSettings,
  saveSettings,
  getTrackingData,
  getTodayKey,
  addBlockedSite,
  removeBlockedSite,
  setTimeLimit,
  removeTimeLimit,
  formatShortDuration,
  DEFAULT_SETTINGS,
} from "./storage.js";

const AVATAR_PALETTE = [
  ["#1a2b4c", "#223459"],
  ["#ff6b6b", "#ff8a8a"],
  ["#6b7aff", "#8a8aff"],
  ["#2dd4a4", "#34e3b3"],
  ["#f5b947", "#ffcf6b"],
  ["#a855f7", "#c084fc"],
  ["#0ea5e9", "#38bdf8"],
];
function colorFor(domain) {
  let hash = 0;
  for (let i = 0; i < domain.length; i++) hash = (hash * 31 + domain.charCodeAt(i)) >>> 0;
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}
function avatarFor(domain) {
  const [c1, c2] = colorFor(domain);
  const letter = (domain[0] || "?").toUpperCase();
  const favUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`;
  return `<span class="domain-favicon" style="background:linear-gradient(135deg,${c1},${c2});color:#fff">${letter}<img src="${favUrl}" alt="" onerror="this.style.display='none'"></span>`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function applyTheme(pref) {
  const resolved =
    pref === "auto"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : pref;
  document.documentElement.setAttribute("data-theme", resolved);
}

let settings = { ...DEFAULT_SETTINGS };

// ---------- General ----------
const themeSelect = document.getElementById("themeSelect");
const idleValue = document.getElementById("idleValue");
const idleDown = document.getElementById("idleDown");
const idleUp = document.getElementById("idleUp");
const notifyToggle = document.getElementById("notifyToggle");

themeSelect.addEventListener("change", async () => {
  settings.theme = themeSelect.value;
  applyTheme(settings.theme);
  await saveSettings(settings);
});

function setIdle(v) {
  const next = Math.max(15, Math.min(3600, v));
  settings.idleTimeoutSeconds = next;
  idleValue.textContent = next >= 60 ? `${Math.round(next / 60)}m` : `${next}s`;
  saveSettings(settings);
}
idleDown.addEventListener("click", () => {
  const cur = settings.idleTimeoutSeconds || 60;
  setIdle(cur >= 90 ? cur - 60 : cur >= 30 ? cur - 15 : cur - 5);
});
idleUp.addEventListener("click", () => {
  const cur = settings.idleTimeoutSeconds || 60;
  setIdle(cur < 60 ? cur + 15 : cur + 60);
});

notifyToggle.addEventListener("click", async () => {
  const next = notifyToggle.getAttribute("aria-checked") !== "true";
  notifyToggle.setAttribute("aria-checked", String(next));
  settings.notifyOnApproachingLimit = next;
  await saveSettings(settings);
});

// ---------- Blocked sites ----------
const blockForm = document.getElementById("blockForm");
const blockInput = document.getElementById("blockInput");
const blockedList = document.getElementById("blockedList");
const blockedCount = document.getElementById("blockedCount");

blockForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const val = blockInput.value.trim();
  if (!val) return;
  blockInput.value = "";
  await addBlockedSite(val);
  settings = await getSettings();
  renderBlocked();
});

blockedList.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-remove]");
  if (!btn) return;
  await removeBlockedSite(btn.dataset.remove);
  settings = await getSettings();
  renderBlocked();
});

function renderBlocked() {
  const blocked = settings.blockedSites || [];
  blockedCount.textContent = blocked.length;
  if (blocked.length === 0) {
    blockedList.innerHTML = `<div class="empty">No blocked sites. Add one above.</div>`;
    return;
  }
  blockedList.innerHTML = blocked
    .map(
      (s) => `
      <div class="chip">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="3" y="11" width="18" height="10" rx="2" />
          <path d="M7 11V7a5 5 0 0 1 9.9-1" />
        </svg>
        <span class="chip-name">${escapeHtml(s)}</span>
        <button class="chip-x" data-remove="${escapeHtml(s)}" aria-label="Remove ${escapeHtml(s)}">×</button>
      </div>`,
    )
    .join("");
}

// ---------- Time limits ----------
const limitForm = document.getElementById("limitForm");
const limitDomainInput = document.getElementById("limitDomainInput");
const limitMinInput = document.getElementById("limitMinInput");
const limitList = document.getElementById("limitList");
const limitCount = document.getElementById("limitCount");

limitForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const domain = limitDomainInput.value.trim();
  const minutes = parseInt(limitMinInput.value, 10);
  if (!domain || !minutes || minutes <= 0) return;
  limitDomainInput.value = "";
  limitMinInput.value = "";
  await setTimeLimit(domain, minutes * 60);
  settings = await getSettings();
  renderLimits();
});

limitList.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-remove-limit]");
  if (!btn) return;
  await removeTimeLimit(btn.dataset.removeLimit);
  settings = await getSettings();
  renderLimits();
});

function renderLimits() {
  const limits = Object.entries(settings.timeLimits || {});
  limitCount.textContent = limits.length;
  if (limits.length === 0) {
    limitList.innerHTML = `<div class="empty">No time limits set. Add one above.</div>`;
    return;
  }
  limitList.innerHTML = limits
    .map(
      ([domain, seconds]) => `
      <div class="limit-row">
        ${avatarFor(domain)}
        <span class="limit-domain">${escapeHtml(domain)}</span>
        <span class="limit-value">${formatShortDuration(seconds)}</span>
        <button class="chip-x" data-remove-limit="${escapeHtml(domain)}" aria-label="Remove limit">×</button>
      </div>`,
    )
    .join("");
}

// ---------- Data ----------
const exportBtn = document.getElementById("exportBtn");
const importBtn = document.getElementById("importBtn");
const importFile = document.getElementById("importFile");
const resetTodayBtn = document.getElementById("resetToday");
const resetAllBtn = document.getElementById("resetAll");
const dataToast = document.getElementById("dataToast");

function showToast(kind, msg) {
  dataToast.textContent = msg;
  dataToast.className = `data-toast ${kind}`;
  dataToast.hidden = false;
  setTimeout(() => (dataToast.hidden = true), 2400);
}

exportBtn.addEventListener("click", async () => {
  const all = await chrome.storage.local.get(null);
  const payload = JSON.stringify(
    {
      trackingData: all.trackingData || {},
      settings: all.settings || {},
      dailyUsage: all.dailyUsage || {},
      _exportedAt: new Date().toISOString(),
      _schema: "tabwatch/v1",
    },
    null,
    2,
  );
  const blob = new Blob([payload], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `tabwatch-backup-${getTodayKey()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("ok", "Exported successfully");
});

importBtn.addEventListener("click", () => importFile.click());

importFile.addEventListener("change", async (e) => {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (!f) return;
  try {
    const text = await f.text();
    const parsed = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null) throw new Error("bad");
    const patch = {};
    if (parsed.settings) patch.settings = parsed.settings;
    if (parsed.trackingData) patch.trackingData = parsed.trackingData;
    if (parsed.dailyUsage) {
      patch.dailyUsage = parsed.dailyUsage;
      patch.dailyUsageDate = getTodayKey();
    }
    await chrome.storage.local.set(patch);
    await loadAll();
    renderAll();
    showToast("ok", "Imported successfully");
  } catch {
    showToast("err", "Invalid file — expected JSON");
  }
});

resetTodayBtn.addEventListener("click", async () => {
  if (!confirm("Reset all of today's tracked time? This cannot be undone.")) return;
  const today = getTodayKey();
  const tracking = await getTrackingData();
  delete tracking[today];
  await chrome.storage.local.set({ trackingData: tracking });
  await chrome.storage.local.set({ dailyUsage: {}, dailyUsageDate: today });
  showToast("ok", "Today's data cleared");
});

resetAllBtn.addEventListener("click", async () => {
  if (!confirm("Clear ALL TabWatch data (tracking, settings, limits)? This cannot be undone.")) return;
  await chrome.storage.local.clear();
  await loadAll();
  renderAll();
  showToast("ok", "All data cleared");
});

// ---------- close link ----------
document.getElementById("closeLink").addEventListener("click", (e) => {
  e.preventDefault();
  // Best-effort: try to close the options tab. May be blocked if not opened by script.
  try {
    window.close();
  } catch {
    /* ignore */
  }
});

// ---------- init ----------
async function loadAll() {
  settings = await getSettings();
  applyTheme(settings.theme || "auto");
}

function renderAll() {
  themeSelect.value = settings.theme || "auto";
  const idle = Math.max(15, settings.idleTimeoutSeconds || 60);
  idleValue.textContent = idle >= 60 ? `${Math.round(idle / 60)}m` : `${idle}s`;
  notifyToggle.setAttribute(
    "aria-checked",
    String(settings.notifyOnApproachingLimit !== false),
  );
  renderBlocked();
  renderLimits();
}

async function init() {
  await loadAll();
  renderAll();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.settings) {
      settings = { ...DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) };
      renderAll();
    }
  });
}

init().catch((e) => console.error("TabWatch options init error:", e));
