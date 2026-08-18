# TabWatch

> A privacy-first Chrome extension that tracks how you spend time on the web — and a polished Next.js showcase page that lets you try the dashboard before you install.

<p align="center">
  <img src="extension/icons/icon128.png" alt="TabWatch owl logo" width="96" height="96" />
</p>

<p align="center">
  <a href="https://github.com/your-org/tabwatch/blob/main/extension/manifest.json"><img alt="manifest" src="https://img.shields.io/badge/manifest-v3-1A2B4C?logo=googlechrome&logoColor=white" /></a>
  <img alt="version" src="https://img.shields.io/badge/version-1.3.2-FF6B6B?logo=semver&logoColor=white" />
  <img alt="license" src="https://img.shields.io/badge/license-MIT-1A2B4C" />
  <img alt="permissions" src="https://img.shields.io/badge/permissions-7-FF6B6B" />
  <img alt="no analytics" src="https://img.shields.io/badge/telemetry-zero-1A2B4C" />
  <img alt="offline" src="https://img.shields.io/badge/works-offline-yes-FF6B6B" />
</p>

---

## Short description (for the GitHub "About" field)

> A privacy-first Chrome extension that tracks time spent on every website, scores your daily focus, blocks distractions, and enforces daily limits — 100% local, zero telemetry. Ships with a polished Next.js showcase page featuring an interactive live demo, time-saved calculator, and weekly recap preview.

*Tagline:* **See where your time goes. Get it back.**

---

## Why TabWatch?

Most "screen time" tools are noisy, cloud-backed, and strip-mine your browsing history. TabWatch is the opposite:

- **Local-only.** All data lives in `chrome.storage.local`. Nothing leaves your machine — ever.
- **Accurate by design.** Active-tab tracking driven by `tabs.onActivated`, `windows.onFocusChanged`, `webNavigation.onBeforeNavigate`, and `idle` state — not a naive `setInterval`.
- **Actionable, not just informational.** Block sites, set per-domain daily limits, run Pomodoro focus sessions, and watch your focus score climb.
- **A dashboard you'd actually open.** Weekly focus score, hourly heatmap, day-of-week pattern, 30-day trends, achievements, and a weekly recap email preview — all in a 380px popup.

## Features

### Tracking & insights
- **Active-tab time tracking** with an in-memory state machine and 1-minute flush alarm.
- **Daily & weekly dashboards** with top sites, progress bars, and per-domain 7-day sparklines.
- **Focus Score™** — a 0–100 score blending total active time vs. time on distracting sites.
- **Hourly heatmap** (24 buckets) showing when you're most (un)focused.
- **Day-of-week pattern** — stacked bar chart of focused vs. distracted time across the week, with peak-day highlight.
- **30-day usage trends** + **focus score history** sparklines.
- **Category manager** — tag each domain as Work / Social / Entertainment / Other; totals roll up by category.
- **Weekly recap email preview** — a mocked-up email client window showing what your Sunday-morning summary will look like.

### Productivity guardrails
- **Site blocking** — hard-block any domain; redirects to a clean `blocked.html` with reason, live usage meter, and one-click unblock.
- **Per-domain daily time limits** — soft block once the limit is hit, with a "reset today" shortcut.
- **Pomodoro focus sessions** — start a 25/5/15/long work/break cycle straight from the popup.
- **Idle detection** — pauses tracking when you step away (configurable 15s–5min).
- **Midnight rollover** — daily usage resets at local midnight via an `alarms` trigger.

### UX polish (in the extension + showcase)
- Light/dark theming, custom range sliders, toast notifications, keyboard shortcuts, onboarding tour.
- Owl mascot (navy `#1A2B4C` + coral `#FF6B6B`) — no clocks, no watches, no hourglasses.

## Install the extension (developer build)

1. Download the latest `tabwatch-extension.zip` from [`public/tabwatch-extension.zip`](./public/tabwatch-extension.zip) (or clone this repo).
2. Unzip it somewhere stable (e.g. `~/tabwatch-extension`).
3. Open `chrome://extensions` in Chrome/Edge/Brave.
4. Enable **Developer mode** (top-right toggle).
5. Click **Load unpacked** and select the unzipped `extension/` folder.
6. Pin the owl icon to your toolbar. Browse normally for a few minutes, then click it.

> The extension is unsigned and intended for personal/developer use. A Chrome Web Store build will follow once the listing is approved.

## Try the showcase page

The Next.js app in this repo renders a single-page marketing + demo site at `/`. It contains:

| Section | What you can do |
| --- | --- |
| **Hero** | Animated owl logo, install CTA, mock browser chrome. |
| **Features** | 9 numbered feature cards with 3D tilt on hover. |
| **Insights** | Live Day-of-Week pattern, Achievements/badges, Weekly Recap email preview, Category Manager preview. |
| **Testimonials** | Filterable chips (Developers / Designers / Managers / Privacy / Writers). |
| **Time-Saved Calculator** | Two sliders — minutes/day and % cut — compute hours/year, work-weeks, and "books read" equivalents in real time. |
| **Live Demo** | Switch between *Normal browsing*, *Blocked site*, and *Daily limit reached* scenarios; the popup preview updates live. |
| **Comparison** | 17-row table vs. RescueTime, Cold Turkey, StayFocusd, etc. |
| **Tech Specs** | Manifest V3 permissions, file sizes, storage model. |
| **FAQ** | 14 expandable questions. |
| **Install** | Step-by-step load-unpacked guide + direct zip download. |

Keyboard goodies on the showcase page: press <kbd>?</kbd> for the cheat-sheet, <kbd>Esc</kbd> to close it, <kbd>Ctrl</kbd>+<kbd>K</kbd> to jump to install.

### Run the showcase locally

```bash
bun install
bun run dev    # http://localhost:3000
```

Lint:

```bash
bun run lint
```

## Tech stack

### Chrome extension (`/extension`)
- **Manifest V3** service worker (ES module).
- Vanilla JS — no bundler required, no framework runtime.
- `chrome.storage.local` for all state; `chrome.alarms` for flush/midnight/Pomodoro; `chrome.webNavigation` for blocking; `chrome.idle` for pause detection.
- Icons generated from a single SVG via [`scripts/gen-icons.mjs`](./scripts/gen-icons.mjs) (sharp).

### Showcase page (`/src`)
- **Next.js 16** (App Router) + **TypeScript 5**.
- **Tailwind CSS 4** + **shadcn/ui** (New York style) + **Lucide** icons.
- **Framer Motion** for micro-interactions.
- Single route (`/`) — no auth, no DB, no API calls.

## Project structure

```
tabwatch/
├── extension/                 # the Chrome extension (load unpacked from here)
│   ├── manifest.json          # v1.3.2, MV3
│   ├── background.js          # service worker — tracking state machine
│   ├── storage.js             # promisified chrome.storage helpers + data model
│   ├── popup.{html,css,js}    # 380px dashboard with 3 tabs
│   ├── blocked.{html,css,js}  # block/limit redirect page
│   ├── options.{html,css,js}  # full-page settings UI
│   └── icons/                 # SVG source + 16/32/48/128 PNGs
│
├── public/
│   └── tabwatch-extension.zip # ready-to-load packaged build
│
├── scripts/
│   └── gen-icons.mjs          # sharp-based SVG → PNG generator
│
└── src/
    ├── app/
    │   ├── page.tsx           # the single-page showcase (Hero → Install → Footer)
    │   ├── layout.tsx
    │   └── globals.css
    └── components/
        └── tabwatch/
            ├── owl-logo.tsx        # inline SVG mascot
            ├── popup-demo.tsx      # interactive popup preview component
            └── blocked-preview.tsx # mocked blocked.html
```

## Permissions — what and why

| Permission | Why TabWatch needs it |
| --- | --- |
| `storage` | Persist tracking data, settings, daily usage — all local. |
| `tabs` + `activeTab` | Know which tab/URL is currently focused so we can attribute time. |
| `alarms` | 1-minute flush, midnight daily reset, Pomodoro timers, weekly recap trigger. |
| `webNavigation` | Detect navigation events (including the redirect to `blocked.html`) and enforce per-domain limits. |
| `idle` | Pause tracking when you're away from the keyboard. |
| `notifications` | Optional "you've hit your daily limit" and weekly recap notifications. |

**Host permissions:** only `https://www.google.com/s2/favicons*` — used to fetch favicon icons for the domain list. No other host is requested. **TabWatch never reads page content.**

## Privacy

- **No accounts, no login, no cloud.** Your browsing history never leaves `chrome.storage.local`.
- **No analytics, no telemetry, no remote config.** The extension makes zero outbound network requests except favicon fetches.
- **No content-script injection.** We track *which* tab is active and *how long* — never *what's on the page*.
- Uninstalling the extension deletes all data.

## Roadmap

- [ ] Chrome Web Store listing (signed build).
- [ ] `chrome.storage.sync` for cross-device settings sync.
- [ ] First-run onboarding overlay inside the extension popup.
- [ ] Weekly Recap via real `chrome.notifications` (Sundays 8 AM local).
- [ ] Per-domain category cycling pills in the popup.
- [ ] Firefox port (MV3 background event page).
- [ ] CSV/JSON export of tracking history.

## Branding

- **Logo:** geometric owl — navy `#1A2B4C` body, coral `#FF6B6B` overlapping browser-tab eyes.
- **No clocks, watches, or hourglasses** — by design. The owl sees, it doesn't tick.
- Source SVG: [`extension/icons/icon.svg`](./extension/icons/icon.svg).

## License

MIT — see [`LICENSE`](./LICENSE). The owl logo SVG is also released under MIT; you're free to adapt it.

## Acknowledgements

Built with [Next.js](https://nextjs.org), [Tailwind CSS](https://tailwindcss.com), [shadcn/ui](https://ui.shadcn.com), [Framer Motion](https://www.framer.com/motion/), and [sharp](https://sharp.pixelplumbing.com). Inspired by — and aiming to be the privacy-respecting alternative to — RescueTime, Cold Turkey, and StayFocusd.
