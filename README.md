# Snoozify (Tab Snoozer)

Boot up your boosters and recombobulate your RAM-ulators—it's time to put those greedy background tabs to bed!

Look, we've all been there. You open 64 Chrome tabs because every single one of them is *definitely* important and you are *definitely* going to read all of them before afternoon. Meanwhile, some sneaky player-hater tab from Tuesday is quietly chewing through 800 MB of memory in the back corner like it pays rent. **NOT IN MYYY HOUSE!** 🥳🧇

An executive decision has officially been made: your computer's RAM belongs to YOU (and preferably to your music software, your games, or literally anything with a good bounce), not to 47 forgotten recipes for chip soup. So I put **Snoozify** together to give you dead-simple, one-click tab sleeping using Chrome's own native discard engine. Zero bloat, zero weird cloud accounts, and zero lost tabs.

If your browser stops wheezing and you have enough CPU left over to get up and dance around your kitchen, I'm happy. (Actually, go put on a track and test it while you install this. Designed to free up RAM and personally tested for dancing next to your desk!)

---

## What It Actually Does (No Breaks in Energy)

- **Left-Click Instant Snooze:** Click the Snoozify moon icon once and *bam*—the tab you're looking at goes straight to sleep at **0 MB** while focus hops smoothly to your nearest awake tab. (Prefer the icon to pop open a menu instead? You can flip that in Settings, easy peasy.)
- **Right-Click Action Menu:** Right-click the extension icon for the 6-piece combo meal:
  1. **Snooze Current Tab**
  2. **Snooze All Other Tabs** (keeps ONLY what you're doing right now awake and tucks the rest in)
  3. **Wake All Snoozed Tabs**
  4. **Toggle Never Auto-Sleep This Site** (for the VIP sites near and dear to the old cockles of your heart)
  5. **Open Quick Tab Menu** (a compact popup list with one-click Snooze/Wake buttons for every tab in your window)
  6. **Settings & Memory Stats**
- **Full Memory Dashboard & Pie Graph:** Opens in its own clean tab with a crisp, zero-dependency Canvas donut/pie chart. Slice your memory **By Tab**, **By Domain**, or against total **System RAM**, hover any slice to see who's eating the buffet, or click a slice to jump straight to the culprit.
- **Sortable Open-Tab List:** Every open tab laid out clearly with its own **Snooze / Wake** and **Protect** buttons. Sort them however your brain works:
  - **Browser Order (Left → Right)** — literally how they're sitting in your tab bar right now
  - **Memory Consumed** (High → Low or Low → High—point 'em out!)
  - **Last Accessed** (Most or Least Recent)
  - **Date Created** (Newest or Oldest)
- **Auto-Sleep on Autopilot:** Set an inactivity timer (`5m`, `15m`, `30m`, `1h`, `2h`, `4h`, or whatever custom minutes you want) and let Snoozify quietly tuck idle tabs in while you work.
- **Smart Protections (Because Losing Work Is Not Fun):**
  - Skips tabs playing audio (never cuts off the groove, AS IS TRADITION)
  - Skips pinned tabs
  - Skips tabs where you typed unsaved text into a form or input box
  - Optional System RAM threshold (e.g., *"leave my tabs alone unless System RAM passes 70%"*)
  - Minimum awake-tab floor + Domain Whitelist that also syncs with Chrome's native `autoDiscardable` flag so Chrome itself won't snipe your protected tabs either.

---

## Not on the Chrome Web Store (And That's Totally Fine!)

Real talk for a second: **Snoozify is not published on the Chrome Web Store, and honestly it may never be.** Between store fees, review hoops, and just wanting to ship something cool straight to the people without red tape, I decided to open the gates right here on GitHub instead.

So if you're thinking *"wait, is loading an unofficial extension weird?"*—nope! Every single line of code is sitting right here in plain sight for you to read (no sneaky trackers, no mystery minified bundles, no phone-home servers). You can load it yourself via Chrome's built-in **unofficial Developer mode flow** in under two minutes, and if you ever want to remove it, one click and it's gone cleanly with **all your tabs still intact**.

### How to Load It Into Chrome (The Unofficial Flow — 2 Minutes Tops)

No build step, no `npm install` downloading half the internet, no nonsense. Just pure ready-to-roll files:

1. **Grab the code:** Click the green **Code** button at the top of this page → **Download ZIP**, then unzip it somewhere cozy (like a `Chrome Extensions` folder). *(Or run `git clone https://github.com/tehmeck/snoozify.git` if you like terminals.)*
2. **Open Chrome Extensions:** Type `chrome://extensions` into your address bar and hit Enter.
3. **Flip Developer mode ON:** It's the toggle in the top-right corner. *(You may feel a sudden urge to wear sunglasses indoors like a movie hacker. Do not worry, this is completely normal.)*
4. **Load it up:** Click **Load unpacked** in the top-left corner and select the unzipped `snoozify` folder (the one that has `manifest.json` sitting right inside it).
5. **Pin it & bounce:** Click the puzzle-piece icon in Chrome's toolbar, pin **Tab Snoozer** (the little indigo crescent moon), and give it a click!

> **Heads-up:** Chrome keeps **Developer mode** extensions right alongside normal ones—just keep the folder where you put it (don't delete it right after loading, or Chrome will wonder where its snacks went). Occasionally Chrome shows a tiny *"Disable developer mode extensions"* popup on restart; that's standard Chrome housekeeping for anything loaded outside the Web Store—just hit cancel/dismiss and keep cruising.

---

## How the Secret Funky Business Works Under the Hood

No offense to old-school tab-suspender extensions, but a lot of them used to swap your tabs out to a fake `chrome-extension://` placeholder URL—which meant if you ever uninstalled the extension (or it crashed), *poof*, goodbye to all your open tabs forever. Couldn't let good tabs go to waste like that!

Here's what Snoozify does instead:

- **Native `chrome.tabs.discard()`:** It uses the exact same built-in tab-discard mechanism Chrome exposes in `chrome://discards` and Developer flags. The tab's renderer process is completely terminated (**0 MB** used), your real URL and tab history stay 100% intact in the tab strip, and the second you click back onto that tab, Chrome reloads it automatically.
- **Active-Tab Handoff Trick:** Fun Chrome fact—Chrome refuses to discard whichever tab currently has focus. So when you snooze your *current* tab, Snoozify smoothly hops focus to your nearest awake neighbor (or most-recently-used tab, or a fresh `chrome://newtab` if everything else is already snoozing), waits 80ms for Chrome to settle, and *then* discards the tab. Seamless? Well, I promised myself I wouldn't use corporate buzzwords, so let's call it **buttery**.
- **Tab ID Replacement Tracking:** Sometimes when Chrome discards a tab, it sneakily swaps the tab's internal ID behind your back. `background.js` catches both the discard return object and `chrome.tabs.onReplaced` so your tab's creation time, last-accessed timestamp, and "Memory Freed" stats never get lost in the shuffle.
- **Real Talk on Memory Numbers:** Stable Chrome doesn't let normal extensions read OS-level per-process RAM without Dev-channel-only flags. So Snoozify reads the live V8 JavaScript heap (`performance.memory` in the page's `MAIN` world) and combines it with live DOM node counts, iframes, decoded image/canvas pixel buffers, and base renderer overhead—paired with real physical RAM totals from `chrome.system.memory`. And yes, you KNOW we hand-drew that HiDPI Canvas pie chart with zero external libraries. *mmmm, lawdy lawd!* `d( ⓛ ω ⓛ *)b`
- **Internal Pages Note:** Chrome won't let *anything* discard internal `chrome://` or Chrome Web Store tabs. If you left-click the icon on one of those, the badge flashes a polite little `!` so you know Chrome said "nice try, buster."

---

## Keyboard Shortcuts

| Action | Default Shortcut |
| :--- | :--- |
| **Snooze current tab** | `Alt + Shift + S` |
| **Snooze all other tabs (current window)** | `Alt + Shift + O` |
| **Wake all snoozed tabs** | `Alt + Shift + W` |

*(You can remap these anytime at `chrome://extensions/shortcuts`.)*

---

## What's in the Box

```text
├── manifest.json            # Manifest V3 config (no default_popup so left-click fires instantly!)
├── background.js            # Service worker: native discarding, auto-sleep alarm, context menu, stats
├── popup.html / .css / .js  # Quick Tab Menu popup (right-click -> Open Quick Tab Menu, or optional left-click)
├── options.html / .css / .js# Full Memory Dashboard, Pie Chart, Sortable Tab Manager & Settings
├── components/
│   └── pie-chart.js         # Custom HiDPI Canvas donut chart + hover tooltips + slice filtering
├── shared/
│   ├── constants.js         # Defaults, URL/whitelist helpers, byte/time formatters, 7-way tab sorter
│   └── memory.js            # Live V8 heap + DOM/media footprint probe, system RAM, unsaved-form guard
└── icons/                   # Crisp 16 / 32 / 48 / 128px crescent moon icons
```

---

## Final Word

Made with my best heart so your machine runs lighter and your day goes smoother. Free forever, take the code, remix it, do whatever makes you happy.

If anything acts weird or a button misbehaves, shoot me a message or open an issue! I love you no joke, let's be friends—now go put on an absolute banger and dance a little.
