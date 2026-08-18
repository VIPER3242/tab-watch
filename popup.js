// popup.js — TabWatch dashboard logic. ES module.
import {
  getSettings,
  saveSettings,
  getTrackingData,
  getDailyUsage,
  getDay,
  getTodayKey,
  getLastNDays,
  getDomain,
  addBlockedSite,
  removeBlockedSite,
  setTimeLimit,
  removeTimeLimit,
  normalizeSite,
  formatDuration,
  formatShortDuration,
  DEFAULT_SETTINGS,
} from "./storage.js";

// ---------------------------------------------------------------------------
// Helpers: formatting + score (shared with popup-demo.tsx)
// ---------------------------------------------------------------------------
function formatClock(s) {
  s = Math.max(0, Math.floor(s));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

function computeScore(entries, total, limits) {
  if (entries.length === 0 || total === 0) return 0;
  const distracted = entries
    .filter((e) => limits[e.domain] > 0)
    .reduce((s, e) => s + e.seconds, 0);
  const focused = Math.max(0, total - distracted);
  const focusRatio = total > 0 ? focused / total : 1;
  const sitePenalty = Math.min(30, Math.max(0, (entries.length - 4) * 6));
  const base = Math.round(focusRatio * 100);
  return Math.max(5, Math.min(100, base - sitePenalty));
}
function scoreColor(score) {
  return score >= 85 ? "#2dd4a4" : score >= 70 ? "#34e3b3" : score >= 50 ? "#f5b947" : "#ff6b6b";
}

function sparkline(data, width = 36, height = 16) {
  const max = Math.max(...data, 60);
  const min = Math.min(...data, 0);
  const range = max - min || 1;
  const pad = 1.5;
  const innerW = width - pad * 2;
  const innerH = height - pad * 2;
  const pts = data.map((v, i) => {
    const x = pad + (i / Math.max(1, data.length - 1)) * innerW;
    const y = pad + (1 - (v - min) / range) * innerH;
    return [x, y];
  });
  const linePath = pts.map((p, i) => (i === 0 ? `M${p[0]},${p[1]}` : `L${p[0]},${p[1]}`)).join(" ");
  const areaPath = `${linePath} L${pts[pts.length - 1][0]},${height - pad} L${pts[0][0]},${height - pad} Z`;
  const lastPt = pts[pts.length - 1];
  const trendUp = (data[data.length - 1] || 0) > (data[0] || 0);
  const stroke = trendUp ? "#ff6b6b" : "#2dd4a4";
  const gradId = `spark-${stroke.replace("#", "")}`;
  return `<svg class="domain-spark" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs><linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${stroke}" stop-opacity="0.25"/>
      <stop offset="100%" stop-color="${stroke}" stop-opacity="0"/>
    </linearGradient></defs>
    <path d="${areaPath}" fill="url(#${gradId})" stroke="none"/>
    <path d="${linePath}" fill="none" stroke="${stroke}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${lastPt[0]}" cy="${lastPt[1]}" r="1.5" fill="${stroke}"/>
  </svg>`;
}


// ---------------------------------------------------------------------------
// DOM refs
// ---------------------------------------------------------------------------
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const themeToggle = $("#themeToggle");
const tabs = $$(".tab");
const panels = $$(".panel");

// Today
const todayTotal = $("#todayTotal");
const todayDate = $("#todayDate");
const todayDomainCount = $("#todayDomainCount");
const activeNow = $("#activeNow");
const topList = $("#topList");
const domainList = $("#domainList");
const domainCount = $("#domainCount");

// Week
const weekTotal = $("#weekTotal");
const weekAvg = $("#weekAvg");
const weekChart = $("#weekChart");
const weekAxis = $("#weekAxis");
const weekTopList = $("#weekTopList");

// Settings
const themeSelect = $("#themeSelect");
const idleValue = $("#idleValue");
const idleDown = $("#idleDown");
const idleUp = $("#idleUp");
const blockForm = $("#blockForm");
const blockInput = $("#blockInput");
const blockedList = $("#blockedList");
const blockedCount = $("#blockedCount");
const limitForm = $("#limitForm");
const limitDomainInput = $("#limitDomainInput");
const limitMinInput = $("#limitMinInput");
const limitList = $("#limitList");
const limitCount = $("#limitCount");
const resetTodayBtn = $("#resetToday");
const resetAllBtn = $("#resetAll");
const footerStatus = $("#footerStatus");

let settings = { ...DEFAULT_SETTINGS };

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------
function resolveTheme(pref) {
  if (pref === "auto") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return pref;
}

function applyTheme(pref) {
  const resolved = resolveTheme(pref);
  document.documentElement.setAttribute("data-theme", resolved);
}

async function setTheme(pref) {
  settings.theme = pref;
  applyTheme(pref);
  themeSelect.value = pref;
  await saveSettings(settings);
}

themeToggle.addEventListener("click", () => {
  const current = resolveTheme(settings.theme);
  setTheme(current === "dark" ? "light" : "dark");
});

// ---------------------------------------------------------------------------
// Tab navigation
// ---------------------------------------------------------------------------
tabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    const target = tab.dataset.tab;
    tabs.forEach((t) => {
      const active = t === tab;
      t.classList.toggle("active", active);
      t.setAttribute("aria-selected", active ? "true" : "false");
    });
    panels.forEach((p) => {
      const active = p.dataset.panel === target;
      p.classList.toggle("active", active);
      p.hidden = !active;
    });
    render(target);
  });
});

// ---------------------------------------------------------------------------
// Rendering helpers
// ---------------------------------------------------------------------------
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
  for (let i = 0; i < domain.length; i++) {
    hash = (hash * 31 + domain.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

function avatarFor(domain) {
  const [c1, c2] = colorFor(domain);
  const letter = (domain[0] || "?").toUpperCase();
  const favUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`;
  return `<span class="domain-favicon" style="background:linear-gradient(135deg,${c1},${c2});color:#fff"><img src="${favUrl}" alt="" onerror="this.style.display='none';this.parentNode.dataset.letter='1'" data-letter="${letter}">${letter}</span>`;
}

function domainEntries(dayData) {
  if (!dayData) return [];
  return Object.entries(dayData)
    .map(([domain, v]) => ({ domain, seconds: v.totalSeconds || 0 }))
    .filter((e) => e.seconds > 0)
    .sort((a, b) => b.seconds - a.seconds);
}

function formatTodayDate(d = new Date()) {
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function dayLabel(dateKey, isToday) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const wd = date.toLocaleDateString(undefined, { weekday: "short" });
  return { wd, day: d, isToday };
}

// ---------------------------------------------------------------------------
// Render: Today
// ---------------------------------------------------------------------------
// Render: Productivity score (inside Today)
// ---------------------------------------------------------------------------
function renderScore(entries, total) {
  const card = document.getElementById("scoreCard");
  if (!card) return;
  if (entries.length === 0 || total === 0) {
    card.hidden = true;
    return;
  }
  card.hidden = false;

  const limits = settings.timeLimits || {};
  const distracted = entries
    .filter((e) => limits[e.domain] > 0)
    .reduce((s, e) => s + e.seconds, 0);
  const focused = Math.max(0, total - distracted);
  const focusRatio = total > 0 ? focused / total : 1;
  const sitePenalty = Math.min(30, Math.max(0, (entries.length - 4) * 6));
  const base = Math.round(focusRatio * 100);
  const score = Math.max(5, Math.min(100, base - sitePenalty));

  const label =
    score >= 85 ? "Excellent" : score >= 70 ? "Focused" : score >= 50 ? "Steady" : "Scattered";
  const ringColor =
    score >= 85 ? "#2dd4a4" : score >= 70 ? "#34e3b3" : score >= 50 ? "#f5b947" : "#ff6b6b";

  // Ring geometry: r=26 → C = 2π*26 ≈ 163.36
  const C = 2 * Math.PI * 26;
  const dash = (score / 100) * C;

  const ring = document.getElementById("scoreRing");
  ring.style.strokeDasharray = `${dash} ${C}`;
  ring.style.stroke = ringColor;

  document.getElementById("scoreNum").textContent = score;
  const badge = document.getElementById("scoreBadge");
  badge.textContent = label;
  badge.style.background = ringColor;
  document.getElementById("scoreFocused").textContent = formatShortDuration(focused);
  document.getElementById("scoreDistracted").textContent = formatShortDuration(distracted);
}

// ---------------------------------------------------------------------------
async function renderToday() {
  const todayKey = getTodayKey();
  const dayData = tracking[todayKey] || {};
  const entries = domainEntries(dayData);
  const total = entries.reduce((s, e) => s + e.seconds, 0);

  todayTotal.textContent = formatShortDuration(total);
  todayDate.textContent = formatTodayDate();
  todayDomainCount.textContent = `${entries.length} ${entries.length === 1 ? "site" : "sites"}`;
  domainCount.textContent = `${entries.length} today`;

  // Productivity score card
  renderScore(entries, total);

  // Top 3
  const top3 = entries.slice(0, 3);
  const maxTop = top3[0]?.seconds || 1;
  if (top3.length === 0) {
    topList.innerHTML = `<div class="empty">No tracked sites yet today.</div>`;
  } else {
    topList.innerHTML = top3
      .map((e, i) => {
        const rank = i + 1;
        const pct = Math.max(8, Math.round((e.seconds / maxTop) * 100));
        return `
          <div class="top-item">
            <span class="top-rank ${rank === 2 ? "r2" : rank === 3 ? "r3" : ""}">${rank}</span>
            <div class="top-info">
              <div class="top-domain">${escapeHtml(e.domain)}</div>
              <div class="top-bar"><div class="top-bar-fill" style="width:${pct}%"></div></div>
            </div>
            <span class="top-time">${formatShortDuration(e.seconds)}</span>
          </div>`;
      })
      .join("");
  }

  // All domains
  if (entries.length === 0) {
    domainList.innerHTML = `<div class="empty">Your browsing will appear here.</div>`;
  } else {
    const max = entries[0].seconds;
    // Per-domain 7-day trend data for the sparklines.
    const keys = getLastNDays(7);
    const trends = {};
    keys.forEach((k, i) => {
      const dayData = tracking[k] || {};
      Object.entries(dayData).forEach(([domain, v]) => {
        if (!trends[domain]) trends[domain] = new Array(7).fill(0);
        trends[domain][i] = (trends[domain][i] || 0) + (v.totalSeconds || 0);
      });
    });
    domainList.innerHTML = entries
      .map((e) => {
        const pct = Math.max(4, Math.round((e.seconds / max) * 100));
        const limit = settings.timeLimits?.[e.domain] || 0;
        const limitBadge = limit > 0 ? `<span class="limit-value">${formatShortDuration(limit)}</span>` : "";
        const trend = trends[e.domain] || new Array(7).fill(0);
        const spark = sparkline(trend);
        const limitPct = limit > 0 ? e.seconds / limit : 0;
        const cls =
          limit > 0 && limitPct >= 1 ? "over-limit" : limitPct >= 0.8 ? "near-limit" : "";
        const limitBadgeInline = limitBadge
          ? ` <span style="color:var(--text-soft);font-weight:500">/ ${formatShortDuration(limit)}</span>`
          : "";
        return `
          <div class="domain-row ${cls}">
            ${avatarFor(e.domain)}
            <div class="domain-info">
              <div class="domain-name-row" style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                <span class="domain-name">${escapeHtml(e.domain)}</span>
                ${spark}
              </div>
              <div class="domain-bar"><div class="domain-bar-fill" style="width:${pct}%"></div></div>
            </div>
            <span class="domain-time">${formatShortDuration(e.seconds)}${limitBadgeInline}</span>
          </div>`;
      })
      .join("");
  }

  // Approaching-limit banner
  renderApproachingBanner(entries, settings.timeLimits || {});

  // Focus session card
  await renderFocusSession();
}

function renderApproachingBanner(entries, limits) {
  const wrap = document.getElementById("approachingBannerWrap");
  if (!wrap) return;
  const warnings = entries
    .map((e) => {
      const limit = limits[e.domain] || 0;
      if (limit <= 0) return null;
      const pct = e.seconds / limit;
      if (pct < 0.8 || pct >= 1) return null;
      return { domain: e.domain, seconds: e.seconds, limit, remaining: limit - e.seconds };
    })
    .filter(Boolean);
  if (warnings.length === 0) {
    wrap.innerHTML = "";
    return;
  }
  const first = warnings[0];
  const extra = warnings.length - 1;
  wrap.innerHTML = `
    <div class="approaching-banner">
      <span class="approaching-icon">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 9v4M12 17h.01M10.3 3.86l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3.14l-8-14a2 2 0 0 0-3.4 0z" />
        </svg>
      </span>
      <div class="approaching-body">
        <div class="approaching-title">Nearing limit on ${escapeHtml(first.domain)}</div>
        <div class="approaching-sub">${formatShortDuration(first.remaining)} left${extra > 0 ? ` · +${extra} more` : ""}</div>
      </div>
      <span class="approaching-pct">${Math.round((first.seconds / first.limit) * 100)}%</span>
    </div>`;
}

async function renderFocusSession() {
  const wrap = document.getElementById("focusSessionWrap");
  if (!wrap) return;
  const { focusSession } = await chrome.storage.local.get("focusSession");
  const blockedCount = (settings.blockedSites || []).length;

  if (!focusSession || focusSession.endAt <= Date.now()) {
    wrap.innerHTML = `
      <div class="focus-card">
        <div class="focus-card-head">
          <span class="focus-card-icon">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="13" r="8" />
              <path d="M12 9v4l2.5 2.5M9 2h6" />
            </svg>
          </span>
          <div style="display:flex;flex-direction:column;line-height:1.05">
            <span class="focus-card-title">Focus session</span>
            <span class="focus-card-sub">Hard-block ${blockedCount} ${blockedCount === 1 ? "site" : "sites"} for a sprint</span>
          </div>
        </div>
        <div class="focus-presets">
          <button class="focus-preset-btn" data-duration="90">90s</button>
          <button class="focus-preset-btn" data-duration="300">5m</button>
          <button class="focus-preset-btn" data-duration="1500">25m</button>
        </div>
      </div>`;
    wrap.querySelectorAll(".focus-preset-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const sec = parseInt(btn.dataset.duration, 10);
        try {
          await chrome.runtime.sendMessage({ type: "tabwatch:startFocus", durationSec: sec });
        } catch {
          /* ignore */
        }
        await renderFocusSession();
      });
    });
    return;
  }

  // Active state — render and start ticking locally.
  wrap.innerHTML = `
    <div class="focus-card-active">
      <div class="focus-active-row">
        <div class="focus-ring-wrap">
          <svg class="focus-ring" viewBox="0 0 68 68">
            <circle class="focus-ring-track" cx="34" cy="34" r="30" />
            <circle class="focus-ring-fill" cx="34" cy="34" r="30" id="focusRingFill" />
          </svg>
          <div class="focus-ring-center">
            <span class="focus-ring-time" id="focusRingTime">${formatClock(Math.ceil((focusSession.endAt - Date.now()) / 1000))}</span>
            <span class="focus-ring-unit">left</span>
          </div>
        </div>
        <div class="focus-active-body">
          <div class="focus-active-head"><span class="focus-pulse"></span> Focus session active</div>
          <div class="focus-active-msg">${blockedCount > 0 ? `Blocking ${blockedCount} ${blockedCount === 1 ? "site" : "sites"} until done` : "No sites on your blocklist yet"}</div>
          <button class="focus-end-btn" id="focusEndBtn">
            <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
              <rect x="6" y="6" width="12" height="12" rx="2" />
            </svg>
            End session
          </button>
        </div>
      </div>
    </div>`;

  const endBtn = document.getElementById("focusEndBtn");
  if (endBtn) {
    endBtn.addEventListener("click", async () => {
      try {
        await chrome.runtime.sendMessage({ type: "tabwatch:endFocus" });
      } catch {
        /* ignore */
      }
      await renderFocusSession();
    });
  }

  // Tick locally so the countdown animates between background updates.
  const R = 30;
  const C = 2 * Math.PI * R;
  const tick = () => {
    const fillEl = document.getElementById("focusRingFill");
    const timeEl = document.getElementById("focusRingTime");
    if (!fillEl || !timeEl) return;
    const remainingMs = Math.max(0, focusSession.endAt - Date.now());
    const remainingSec = Math.ceil(remainingMs / 1000);
    const elapsedSec = Math.max(0, focusSession.durationSec - remainingSec);
    const progress = focusSession.durationSec > 0 ? elapsedSec / focusSession.durationSec : 0;
    const dash = progress * C;
    fillEl.setAttribute("stroke-dasharray", `${dash} ${C}`);
    timeEl.textContent = formatClock(remainingSec);
    if (remainingMs <= 0) {
      renderFocusSession();
    }
  };
  tick();
  if (!focusTickInterval) focusTickInterval = setInterval(tick, 500);
}

let focusTickInterval = null;

// ---------------------------------------------------------------------------
// Render: Week
// ---------------------------------------------------------------------------
function renderWeek() {
  const keys = getLastNDays(7);
  const totals = keys.map((k) => {
    const dayData = tracking[k] || {};
    return Object.values(dayData).reduce((s, v) => s + (v.totalSeconds || 0), 0);
  });
  const weekSum = totals.reduce((s, v) => s + v, 0);
  const avg = Math.round(weekSum / 7);
  weekTotal.textContent = formatShortDuration(weekSum);
  weekAvg.textContent = formatShortDuration(avg) + " / day";

  const maxVal = Math.max(...totals, 60); // min scale of 1 minute

  // Bars
  weekChart.innerHTML = totals
    .map((val, i) => {
      const key = keys[i];
      const { wd, isToday } = dayLabel(key, key === getTodayKey());
      const heightPct = Math.max(3, Math.round((val / maxVal) * 100));
      const empty = val === 0;
      return `
        <div class="chart-bar ${empty ? "empty" : ""} ${isToday ? "today" : ""}" style="height:${empty ? 4 : heightPct}%" data-wd="${wd}">
          ${empty ? "" : `<div class="chart-bar-tip">${formatShortDuration(val)}</div>`}
        </div>`;
    })
    .join("");

  // Axis labels
  weekAxis.innerHTML = keys
    .map((k) => {
      const { wd, day, isToday } = dayLabel(k, k === getTodayKey());
      return `<span class="${isToday ? "today" : ""}">${wd}<br><span style="opacity:.7">${day}</span></span>`;
    })
    .join("");

  // Weekly top sites
  const weeklyByDomain = {};
  keys.forEach((k) => {
    const dayData = tracking[k] || {};
    Object.entries(dayData).forEach(([domain, v]) => {
      weeklyByDomain[domain] = (weeklyByDomain[domain] || 0) + (v.totalSeconds || 0);
    });
  });
  const weekEntries = Object.entries(weeklyByDomain)
    .map(([domain, seconds]) => ({ domain, seconds }))
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 6);
  const maxW = weekEntries[0]?.seconds || 1;
  if (weekEntries.length === 0) {
    weekTopList.innerHTML = `<div class="empty">No data yet this week.</div>`;
  } else {
    weekTopList.innerHTML = weekEntries
      .map((e) => {
        const pct = Math.max(8, Math.round((e.seconds / maxW) * 100));
        return `
          <div class="domain-row">
            ${avatarFor(e.domain)}
            <div class="domain-info">
              <div class="domain-name">${escapeHtml(e.domain)}</div>
              <div class="domain-bar"><div class="domain-bar-fill" style="width:${pct}%"></div></div>
            </div>
            <span class="domain-time">${formatShortDuration(e.seconds)}</span>
          </div>`;
      })
      .join("");
  }

  // Hourly heatmap for today
  renderHeatmap();
  // Focus score history (7 days)
  renderScoreHistory();
}

function renderScoreHistory() {
  const barsEl = document.getElementById("scoreHistoryBars");
  const avgEl = document.getElementById("scoreHistoryAvg");
  if (!barsEl || !avgEl) return;
  const keys = getLastNDays(7);
  const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  // For each day, compute the focus score (0-100).
  const scores = keys.map((k) => {
    const dayData = tracking[k] || {};
    const entries = Object.entries(dayData)
      .map(([domain, v]) => ({ domain, seconds: v.totalSeconds || 0 }))
      .filter((e) => e.seconds > 0)
      .sort((a, b) => b.seconds - a.seconds);
    const total = entries.reduce((s, e) => s + e.seconds, 0);
    return computeScore(entries, total, settings.timeLimits || {});
  });
  const avg = Math.round(scores.reduce((s, v) => s + v, 0) / scores.length);
  avgEl.textContent = `avg ${avg}`;
  barsEl.innerHTML = scores
    .map((score, i) => {
      const h = Math.max(8, Math.round((score / 100) * 100));
      const color = scoreColor(score);
      const isToday = i === scores.length - 1;
      return `
        <div class="score-history-bar ${isToday ? "today" : ""}">
          <span class="score-history-bar-value">${score}</span>
          <div class="score-history-bar-fill" style="height:${h}%;background:${color}"></div>
          <span class="score-history-bar-label">${DAY_LABELS[i]}</span>
        </div>`;
    })
    .join("");
}

// ---------------------------------------------------------------------------
// Render: Hourly heatmap (inside Week)
// ---------------------------------------------------------------------------
function renderHeatmap() {
  const heatmap = document.getElementById("heatmap");
  const peakEl = document.getElementById("heatmapPeak");
  if (!heatmap) return;

  const todayKey = getTodayKey();
  const dayData = tracking[todayKey] || {};
  // Sum per-hour across all domains today.
  const buckets = new Array(24).fill(0);
  Object.values(dayData).forEach((dom) => {
    const hb = dom.hourlyBreakdown || {};
    Object.entries(hb).forEach(([h, s]) => {
      const idx = parseInt(h, 10);
      if (idx >= 0 && idx < 24) buckets[idx] += s || 0;
    });
  });

  const max = Math.max(...buckets, 60);
  const currentHour = new Date().getHours();
  const peakVal = Math.max(...buckets);
  const peakHour = peakVal > 0 ? buckets.indexOf(peakVal) : -1;
  peakEl.textContent = peakHour >= 0 ? `peak ${String(peakHour).padStart(2, "0")}:00` : "peak —";

  heatmap.innerHTML = buckets
    .map((v, i) => {
      const intensity = v / max;
      const isCurrent = i === currentHour;
      const bg =
        v <= 0 ? "" : `background:rgba(255,107,107,${Math.max(0.12, intensity).toFixed(2)});`;
      const cls = isCurrent ? "heatmap-cell current" : "heatmap-cell";
      const tip = `${String(i).padStart(2, "0")}:00 · ${formatShortDuration(v)}`;
      return `<div class="${cls}" style="${bg}"><div class="heatmap-tip">${tip}</div></div>`;
    })
    .join("");
}

// ---------------------------------------------------------------------------
// Render: Settings
// ---------------------------------------------------------------------------
function renderSettings() {
  themeSelect.value = settings.theme || "auto";
  const idle = Math.max(15, settings.idleTimeoutSeconds || 60);
  idleValue.textContent = idle >= 60 ? `${Math.round(idle / 60)}m` : `${idle}s`;

  // Blocked list
  const blocked = settings.blockedSites || [];
  blockedCount.textContent = blocked.length;
  if (blocked.length === 0) {
    blockedList.innerHTML = `<div class="empty">No blocked sites. Add one above.</div>`;
  } else {
    blockedList.innerHTML = blocked
      .map(
        (s) => `
        <div class="chip chip-block" data-site="${escapeHtml(s)}">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="3" y="11" width="18" height="10" rx="2" />
            <path d="M7 11V7a5 5 0 0 1 9.9-1" />
          </svg>
          <span class="chip-name">${escapeHtml(s)}</span>
          <button class="chip-x" data-remove="${escapeHtml(s)}" aria-label="Remove ${escapeHtml(s)}">×</button>
        </div>`
      )
      .join("");
  }

  // Limits list
  const limits = Object.entries(settings.timeLimits || {});
  limitCount.textContent = limits.length;
  if (limits.length === 0) {
    limitList.innerHTML = `<div class="empty">No time limits set. Add one above.</div>`;
  } else {
    limitList.innerHTML = limits
      .map(
        ([domain, seconds]) => `
        <div class="limit-row">
          ${avatarFor(domain)}
          <span class="limit-domain">${escapeHtml(domain)}</span>
          <span class="limit-value">${formatShortDuration(seconds)}</span>
          <button class="chip-x" data-remove-limit="${escapeHtml(domain)}" aria-label="Remove limit">×</button>
        </div>`
      )
      .join("");
  }
}

// ---------------------------------------------------------------------------
// Settings interactions
// ---------------------------------------------------------------------------
themeSelect.addEventListener("change", () => setTheme(themeSelect.value));

function setIdle(v) {
  const next = Math.max(15, Math.min(3600, v));
  settings.idleTimeoutSeconds = next;
  idleValue.textContent = next >= 60 ? `${Math.round(next / 60)}m` : `${next}s`;
  saveSettings(settings).then(() => {
    // Try to update idle interval in the background (best-effort).
    try {
      chrome.runtime.sendMessage({ type: "tabwatch:setIdle", value: next });
    } catch {
      /* ignore */
    }
  });
}
idleDown.addEventListener("click", () => {
  const cur = settings.idleTimeoutSeconds || 60;
  setIdle(cur >= 90 ? cur - 60 : cur >= 30 ? cur - 15 : cur - 5);
});
idleUp.addEventListener("click", () => {
  const cur = settings.idleTimeoutSeconds || 60;
  setIdle(cur < 60 ? cur + 15 : cur + 60);
});

blockForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const val = blockInput.value.trim();
  if (!val) return;
  blockInput.value = "";
  await addBlockedSite(val);
  settings = await getSettings();
  renderSettings();
  flash(blockForm);
});

blockedList.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-remove]");
  if (!btn) return;
  const site = btn.dataset.remove;
  await removeBlockedSite(site);
  settings = await getSettings();
  renderSettings();
});

limitForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const domain = limitDomainInput.value.trim();
  const minutes = parseInt(limitMinInput.value, 10);
  if (!domain || !minutes || minutes <= 0) return;
  limitDomainInput.value = "";
  limitMinInput.value = "";
  await setTimeLimit(domain, minutes * 60);
  settings = await getSettings();
  renderSettings();
  flash(limitForm);
});

limitList.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-remove-limit]");
  if (!btn) return;
  const domain = btn.dataset.removeLimit;
  await removeTimeLimit(domain);
  settings = await getSettings();
  renderSettings();
});

resetTodayBtn.addEventListener("click", async () => {
  if (!confirm("Reset all of today's tracked time? This cannot be undone.")) return;
  const today = getTodayKey();
  const tracking = await getTrackingData();
  delete tracking[today];
  await chrome.storage.local.set({ trackingData: tracking });
  await chrome.storage.local.set({ dailyUsage: {}, dailyUsageDate: today });
  await loadAll();
  render();
});

resetAllBtn.addEventListener("click", async () => {
  if (!confirm("Clear ALL TabWatch data (tracking, settings, limits)? This cannot be undone.")) return;
  await chrome.storage.local.clear();
  await loadAll();
  render();
});

// ---------------------------------------------------------------------------
// Data export / import
// ---------------------------------------------------------------------------
const exportBtn = document.getElementById("exportBtn");
const importBtn = document.getElementById("importBtn");
const importFile = document.getElementById("importFile");
const dataToast = document.getElementById("dataToast");

function showToast(kind, msg) {
  dataToast.textContent = msg;
  dataToast.className = `data-toast ${kind}`;
  dataToast.hidden = false;
  setTimeout(() => (dataToast.hidden = true), 2200);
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
    render();
    showToast("ok", "Imported successfully");
  } catch {
    showToast("err", "Invalid file — expected JSON");
  }
});

function flash(el) {
  el.style.transition = "box-shadow 0.4s ease";
  el.style.boxShadow = "0 0 0 3px rgba(255,107,107,0.25)";
  setTimeout(() => (el.style.boxShadow = ""), 500);
}

// Options-page link (opens in a new tab via chrome.runtime.openOptionsPage).
const optionsLink = document.getElementById("optionsLink");
if (optionsLink) {
  optionsLink.addEventListener("click", (e) => {
    e.preventDefault();
    try {
      chrome.runtime.openOptionsPage();
      window.close();
    } catch {
      /* ignore */
    }
  });
}

// ---------------------------------------------------------------------------
// Live "active now" indicator + footer status
// ---------------------------------------------------------------------------
async function updateActiveStatus() {
  try {
    const res = await chrome.runtime.sendMessage({ type: "tabwatch:getActive" });
    if (res?.domain) {
      activeNow.innerHTML = `<span class="live-dot"></span> ${escapeHtml(res.domain)}`;
      footerStatus.textContent = res.paused ? "Tracking paused" : "Tracking active";
      footerStatus.classList.toggle("paused", !!res.paused);
    } else {
      activeNow.innerHTML = `<span class="live-dot" style="background:#cbd5e1;box-shadow:none"></span> idle`;
      footerStatus.textContent = "No active tab";
      footerStatus.classList.add("paused");
    }
  } catch {
    // Background SW might be asleep — ignore.
  }
}

// ---------------------------------------------------------------------------
// Data load + render dispatch
// ---------------------------------------------------------------------------
let tracking = {};

async function loadAll() {
  [tracking, settings] = await Promise.all([getTrackingData(), getSettings()]);
  settings = { ...DEFAULT_SETTINGS, ...settings };
  applyTheme(settings.theme || "auto");
}

function render(target = null) {
  const active = target || document.querySelector(".tab.active")?.dataset.tab || "today";
  if (active === "today") renderToday();
  else if (active === "week") renderWeek();
  else if (active === "settings") renderSettings();
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
async function init() {
  await loadAll();
  render();
  updateActiveStatus();

  // Re-render every 8s while popup is open so times stay fresh.
  setInterval(async () => {
    tracking = await getTrackingData();
    settings = await getSettings();
    render();
    updateActiveStatus();
    if (document.querySelector(".tab.active")?.dataset.tab === "today") {
      renderFocusSession();
    }
  }, 8000);

  // Listen for storage changes from the background.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.trackingData) tracking = changes.trackingData.newValue || {};
    if (changes.settings) settings = { ...DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) };
    if (changes.focusSession) {
      // Re-render the focus card immediately when SW ends the session.
      renderFocusSession();
    }
    render();
  });
}

init().catch((e) => console.error("TabWatch popup init error:", e));
