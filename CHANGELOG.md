# Changelog

## 0.15.0 (2026-12-13)

- Next raid planner at the top of Quests: ranks playable maps by active and tracked quest density,
  Kappa weight and bring items (keys, markers, plant items), with one-click map switching.
- Price check and Items detail now show ammo ballistics (damage, penetration, armor damage and a
  Class 1-6 penetration bar), armor class and durability, key uses, estimated net Flea profit
  after listing fee vs best trader price, and a live stash counter with `+1` on the Keep bar.
- Raid plan routes now run 2-opt optimization to cut backtracking and extend a dashed green leg to
  the nearest open PMC extract.
- Fixed quest menu Track / Untrack / Show on map erasing manual quest states instead of running
  their action; fixed PvP/PvE profile switching corrupting stash counts and ticks; fixed non-quest
  map key prices showing empty; fixed Tasks screen OCR unticking completed objectives; fixed
  end-of-raid position expiry, trader quest badges, cleared valuable spots, tracked quests in Still
  needed, log JSON recovery, concurrent cache writes, Windows uninstall path quoting, overlay
  visibility persistence, and keyboard navigation (`1`-`5` tabs, `[`/`]` floors, `Esc` dismiss).
- Tightened Settings labels and empty states; centered toasts over the map; added inline map-jump
  buttons on quest cards without losing your current map when expanding details.

## 0.14.0 (2026-12-12)

- Keep warning on the price card: an item any unfinished quest or unbuilt hideout level still
  takes gets a "Keep" bar naming them, with how many and whether found in raid is needed. Red
  when a running quest or the next level of a station takes it, yellow when only later ones do.
  It covered only running or tracked quests and the next hideout level, as one small word.

## 0.13.0 (2026-12-12)

- Hovering a quest's point or zone on the map names the quest and the objective there.
- Spots marked Cleared reset when a new raid loads (its loot is back); your pins stay. Once per
  raid: a restart of the app mid-raid keeps what you marked in it.

## 0.12.0 (2026-12-12)

- Objectives tick themselves from the Tasks screen: besides a full count, the green tick the game
  draws left of a finished objective ticks it in the app (a read never takes a tick away). Every
  objective is read now, not only counted ones. The game logs a quest's start and finish (which
  the app already follows) but no single objective. The last Tasks screen read is kept in the
  cache folder (questread-tasks.bmp) to check the reader; `raid-map --read-tasks FILE.bmp` reads
  it again.

## 0.11.0 (2026-12-12)

- Quest counts come from the game. The game writes kill and item counts nowhere on this PC (its
  logs carry only a quest's start and finish), so the "0/15" counters only moved by hand and
  showed 0/15 after 14 kills. Now a left click in the game's menus (never in a raid) reads the
  screen half a second later; on the Tasks screen each objective's "14/15" is matched to its
  quest by the objective's text and total, and the app's count and tick follow it. One read of
  a 1440p screen takes ~170 ms, at most one every 1.5 s. Settings > Quest counts from the
  Tasks screen turns it off.

## 0.10.0 (2026-12-12)

- Price check knows every item and finds the one you clicked. It matched only quest, hideout and
  this map's items, and took any name within a wide area around the pointer, so it often showed a
  neighbouring item or none. Now the name has to sit in the corner of an item, of that item's size,
  that the pointer is inside (or in the box that pops up under the pointer); letters the game's
  font makes look alike (0/O, 1/l) still match. A read it can't place shows nothing.
- Price check is faster: the text reader starts with the app (the first check waited ~0.4 s for
  it), the item is matched in the app and its card comes with the match, with no second lookup.
- Quest cards list what a quest takes: what to hand in (how many, found in raid, or any of a few),
  what only has to be found, what to bring into the raid, and its keys. Each opens the item.
- The window keeps drawing while the game is in front: switches that stop the page pausing when
  Windows counts it as covered.

## 0.9.1 (2026-12-11)

- The top bar fits a narrow window (a portrait second monitor): the status chips shorten, the
  buttons stay. Its right-hand buttons were cut off at 1080 px.
- Distances count only from where you are in this raid. Between raids, the spot from your last
  raid no longer measures the raid plan, extracts, valuables and quests (it read "650 m" from a
  14 hour old position); the position chip hides until the next raid gives one.

## 0.9.0 (2026-12-10)

- Removed Open with the game and While the game runs: Raid Map no longer starts other apps or
  changes the monitor. A launch script you give Steam does that better (it runs only while the
  game does).

## 0.8.0 (2026-12-10)

Price check and extracts that take you out.

- Price check: right-click an item in the game (inventory, stash, trader) and its price shows on
  Raid Map: flea, per slot, the trader who pays most, and whether quests or the hideout still
  need it. It reads the text around the pointer with Windows' own text recognition; it skips
  right-clicks while aiming (no pointer). Settings › Price check on right-click.
- Extract names on the map, coloured: green open, yellow needs something, blue Scav only.
- Each extract lists what it needs: a switch, a payment, a Scav partner (co-op), a red flare.
- Nearest extract: the exit button in the bar or Ctrl+Alt+E targets the nearest one you can
  walk out of, with the arrow and distance. In a raid it does so by itself when nothing is left
  to do on the map or under 7 minutes remain.

## 0.7.0 (2026-12-10)

Valuables, the game's companions, easy install.

- Valuables map: the richest loose-loot spots with the item's picture and price, and a list
  ranked by how many valuable things each spot can hold; click one to target it.
- Open with the game (Settings): apps you pick from the ones open now start when the game does;
  Steam apps start through Steam.
- While the game runs (Settings): the main monitor's resolution, Windows scale and AMD Radeon
  Super Resolution, put back when the game closes (or at the next start after a crash).
- Installs itself: run the downloaded exe and it puts itself in your programs with Start menu
  and desktop shortcuts. Running a newer download updates it. Settings › Uninstall removes it.
- Never takes focus at start either: it opens without focus while the game is in front.

## 0.6.0 (2026-12-10)

Track quests, plan the raid.

- Track any quest with the star (started or not): its objectives stay on the map with a yellow
  glow, a Tracked list sits beside Active, and tracking a quest on another map opens that map.
- Clicking a quest's name opens the map it is on and shows its places.
- The map picker shows how many open quests each map has.
- Raid plan on the Map tab: this map's open objectives in walking order from where you are,
  numbered on the map with the path, each leg's distance, and what to bring (keys, markers,
  items to plant). Click a stop to target it.
- Loot you still need for quests or the hideout: its spots ringed green, a Needed loot filter,
  and needed items first in loot popups.
- The window maximizes on its own monitor (it could land on the main one).

## 0.5.0 (2026-12-10)

Every quest and map in full.

- Each objective lists its conditions: targets, body part, distance, weapon and mods, gear you
  must or mustn't wear, time of day, how you must extract, keys, effects, dogtag level, durability.
- Quest detail: its picture, items you get at the start, what fails it, the wait before it opens.
- Map tab: a card per map (players, raid time, level limit, keys to enter, its story).
- Bosses with their portrait, escorts and late spawns; BTR stops on Woods and Streets.
- The target shows its compass direction.
- Extracts no longer all claim one switch the data ties to every exit (Customs).
- Never takes focus from the game: over the game the window opens on its monitor unfocused.

## 0.4.0 (2026-12-10)

Stays on your second monitor, easier to use.

- Nothing shows on the main monitor: the window keeps to another monitor (a saved place on the
  main one is dropped) and the overlay no longer shows by itself (Settings › Overlay during raids).
- Map tab: extracts sorted by distance from you with what they need, click one to target it.
- Loose loot coloured by its best item (30k+ orange, 100k+ gold), an All / 30k+ / 100k+ filter,
  loot popups sorted by price with prices. Containers filter by type.
- Right-click the map: distance from you, Target here, Add pin. A metre scale.
- Quests: traders as one compact row of faces with active-quest counts.
- Hideout: stations you can build first, finished ones folded at the bottom; a station no longer
  lists itself as its own requirement.
- `/` or Ctrl+F searches the tab you're on.
- Extract costs in roubles read 20k ₽, not 20000× RUB.
- Uses about half the memory (keeps only the item fields it shows).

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
