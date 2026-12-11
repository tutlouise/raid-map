# Changelog

## 0.3.0 (2026-12-10)

Runs by itself.

- Starts with Windows out of sight and opens when the game starts. Closing the window keeps it
  reading the logs (Settings › Quit ends it; Start with Windows turns this off).
- One copy runs: the shortcut brings the running one forward.
- Positions the game writes to its own log (a few each raid) move you on the map without a
  screenshot.
- Visit objectives tick themselves when your position lands in their zone.
- The target follows the nearest open objective while you're in a raid.
- A finished quest clears its ticks, counts and target, and takes its hand-ins off your counts.
- Faction from your quests; level falls back to the highest your quests needed.
- The overlay shows when a raid starts and hides back in the menus.
- Hotkeys another app already holds fall back to free ones; Settings lists the ones in use.

## 0.2.0 (2026-12-10)

Every Questie and Tarkov Companion feature that fits Tarkov.

- Objectives: tick them, count them up (right-click counts down), hidden from the map once done.
- Target arrow: distance, height and direction from where you faced at your last screenshot,
  a line on the map; Next objective with `N` or Ctrl+Alt+N.
- Quest details: needs, trader levels, keys, rewards (XP, standing, items, skills, unlocks),
  leads to. Focus a quest to fade the rest. Level colours, Kappa, Lightkeeper and This map
  filters, your faction, sort by status, map, trader or level, locked quests can be hidden.
- Items tab: search every item, prices, quest and hideout needs, rewards, locks it opens, loose
  spawns with Show; Still needed list (bring, hand in, hideout next) with your counts.
- Hideout tab: built levels and each next level's requirements.
- Journal tab: raids and quest messages kept from the logs (the game deletes old logs), Kappa
  progress.
- Raid timer, raid summary after each raid with the objectives to confirm.
- Overlay window and hotkeys: Ctrl+Alt+M overlay, Ctrl+Alt+L move it, Ctrl+Alt+Up/Down zoom.
- Map: cleared spots (reset each raid), your own pins, boss chances, keys on this map by price
  with the ones active quests need first, Target on extracts and transits.
- Language setting.

## 0.1.0 (2026-12-10)

First version.

- Your position and heading from screenshot file names, with a trail for the raid.
- Map and PvP/PvE from the game's logs; the map switches when a raid loads.
- Quests from the logs (started, finished, failed, and everything before a started quest), plus
  hand-set states. Filters: Active, Available, All, by trader, search.
- Quest zones and quest item spots, extracts, transits, locked doors with keys, switches,
  bosses, hazards, mounted guns, loose loot with item search, containers, PMC spawns, labels.
- Floors: follow your height, or pick one.
- Always on top, follow mode, window place remembered.
