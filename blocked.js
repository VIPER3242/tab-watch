// blocked.js — renders the TabWatch block screen and handles Unblock / Reset actions.
import {
  getSettings,
  normalizeSite,
  removeBlockedSite,
  resetDailyUsageFor,
  getDailyUsageFor,
  formatDuration,
} from "./storage.js";

const params = new URLSearchParams(location.search);
const target = params.get("target") || "";
const domain = params.get("domain") || normalizeSite(target);
const reason = params.get("reason") || "blocked"; // "blocked" | "limit"
const limit = parseInt(params.get("limit") || "0", 10) || 0;
const isFocus = params.get("focus") === "1";

const reasonBadge = document.getElementById("reasonBadge");
const subtitle = document.getElementById("subtitle");
const domainPill = document.getElementById("domainPill");
const domainText = document.getElementById("domainText");
const limitCard = document.getElementById("limitCard");
const usedValue = document.getElementById("usedValue");
const limitValue = document.getElementById("limitValue");
const progressFill = document.getElementById("progressFill");
const unblockBtn = document.getElementById("unblockBtn");
const unblockLabel = document.getElementById("unblockLabel");
const extendBtn = document.getElementById("extendBtn");
const extendLabel = document.getElementById("extendLabel");
const goBack = document.getElementById("goBack");
const footerNote = document.getElementById("footerNote");

// Apply persisted theme.
const settings = await getSettings();
const theme = settings.theme || "auto";
const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
const resolved = theme === "auto" ? (prefersDark ? "dark" : "light") : theme;
document.documentElement.setAttribute("data-theme", resolved);

// Reason-specific copy.
if (reason === "limit") {
  reasonBadge.textContent = "Daily limit reached";
  reasonBadge.setAttribute("data-reason", "limit");
  subtitle.textContent =
    "You've used up your daily allowance for this site. TabWatch is helping you reclaim your time.";
  unblockBtn.hidden = true;
  extendBtn.hidden = false;
  limitCard.hidden = false;
} else if (isFocus) {
  reasonBadge.textContent = "Focus session · blocked";
  reasonBadge.setAttribute("data-reason", "focus");
  subtitle.textContent =
    "A focus session is running. TabWatch is keeping you away from this site until the session ends. End the session from the popup if you need to.";
  unblockBtn.hidden = true;
  extendBtn.hidden = true;
  limitCard.hidden = true;
} else {
  reasonBadge.textContent = "Blocked";
  reasonBadge.removeAttribute("data-reason");
  subtitle.textContent =
    "You asked TabWatch to keep you away from here. Stay focused — you've got this.";
  unblockBtn.hidden = false;
  extendBtn.hidden = true;
  limitCard.hidden = true;
}

if (domain) {
  domainPill.hidden = false;
  domainText.textContent = domain;
}

// Fill the limit card with live usage data.
if (reason === "limit") {
  const used = await getDailyUsageFor(domain);
  usedValue.textContent = formatDuration(used);
  limitValue.textContent = formatDuration(limit);
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
  requestAnimationFrame(() => {
    progressFill.style.width = pct + "%";
  });
  extendLabel.textContent = `Reset today's limit for ${domain}`;
} else {
  footerNote.textContent = "Tip: manage blocked sites and time limits from the TabWatch popup.";
}

// Unblock handler — removes the domain from blockedSites and reloads.
unblockBtn.addEventListener("click", async () => {
  if (!domain) return;
  unblockBtn.disabled = true;
  unblockLabel.textContent = "Unblocking…";
  await removeBlockedSite(domain);
  // Give the background a tick to update, then reload the original URL.
  setTimeout(() => {
    if (target) {
      location.href = target;
    } else {
      chrome.tabs.getCurrent((tab) => {
        if (tab) chrome.tabs.remove(tab.id);
      });
    }
  }, 200);
});

// Reset-limit handler — clears today's usage for this domain and reloads.
extendBtn.addEventListener("click", async () => {
  if (!domain) return;
  extendBtn.disabled = true;
  extendLabel.textContent = "Resetting…";
  await resetDailyUsageFor(domain);
  setTimeout(() => {
    if (target) {
      location.href = target;
    } else {
      chrome.tabs.getCurrent((tab) => {
        if (tab) chrome.tabs.remove(tab.id);
      });
    }
  }, 200);
});

goBack.addEventListener("click", (e) => {
  e.preventDefault();
  chrome.tabs.getCurrent((tab) => {
    if (tab && tab.openerTabId != null) {
      chrome.tabs.update(tab.openerTabId, { active: true });
      chrome.tabs.remove(tab.id);
    } else if (tab) {
      // No opener — send the user to a new-tab page.
      chrome.tabs.update(tab.id, { url: "chrome://newtab" });
    } else {
      history.back();
    }
  });
});
