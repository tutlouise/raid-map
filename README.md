# Raid Map

A live map for Escape from Tarkov on your second screen.

- **Where you are:** press the game's screenshot key. The game names each screenshot after your
  position and heading, and Raid Map reads only that file name. It never reads the picture or
  touches the game.
- **Which map:** read from the game's own log files, so the map switches when a raid loads.
- **Your quests:** started, finished and failed quests come from the same logs. Starting a
  quest also marks everything before it as done. Anything the logs missed can be set by hand
  (⋯ on a quest).
- **On the map:** quest zones and quest item spots, PMC, Scav and shared extracts with their
  switches and costs, transits, locked doors and their keys, switches, bosses, hazards, mounted
  guns, loose loot (with search by item), containers and PMC spawns, floor by floor.

- **Questie-style tracking:** tick objectives (or count them up), a target arrow with distance and
  height to the objective you pick (`N` or Ctrl+Alt+N for the next nearest), focus one quest
  and fade the rest, level colours against your level, Kappa and faction filters, rewards,
  keys, what a quest needs and what it leads to.
- **Items:** look up any item or key: flea and trader prices, which quests and hideout levels
  need it, which quests give it, what it opens and where it spawns loose. A "still needed" list
  sums what to bring into raid, what to hand in (found in raid marked) and the next hideout
  level of every station, with your counts.
- **Hideout:** set your built levels and see each station's next level: items, stations,
  traders, skills, build time.
- **Journal:** every raid from the logs with its map, length and quest messages; Kappa and quest
  progress. A summary after each raid asks about objectives the game doesn't report.
- **In raid:** a raid timer, an overlay that shows the map, the target and the nearest
  objectives over the game without taking focus (off unless you turn it on). Hotkeys
  (Settings lists them; another app holding one moves it to a free key): overlay, move overlay,
  zoom, next objective. Spots you've looted can be marked cleared; right-click the map for a pin.
- **Automatic:** starts with Windows and opens with the game, positions the game logs move you
  without a screenshot, visit objectives tick when you reach them, the target follows the
  nearest objective, your faction comes from your quests.
- **Track quests:** star any quest, started or not, and its places stay on the map. A raid plan
  orders the map's open objectives into a walking route with what to bring.
- **Valuables:** the richest loose-loot spots on the map with the item and its price; loot your
  quests or hideout still need is ringed green.
- **Price check:** right-click an item in the game and its flea and best trader price show on
  Raid Map (it reads the text beside the pointer from the screen, like RatScanner).
- **Extracts:** named on the map, coloured by whether you can just walk out; Ctrl+Alt+E or the
  exit button points you to the nearest, and in a raid it does so when time runs low.
- **With the game:** open apps you pick (Steam apps through Steam) when the game starts, and set
  the main monitor's resolution, Windows scale and AMD Radeon Super Resolution while it runs,
  put back when it closes.
- Every language tarkov.dev has.

Map pictures, positions and names come from [tarkov.dev](https://tarkov.dev)'s public data,
cached on disk so the map also works offline.

## Install

1. Download `raid-map.exe` from [Releases](../../releases/latest).
2. Run it. Windows may say "Windows protected your PC" (the exe isn't signed): click
   **More info**, then **Run anyway**.
3. It installs itself (Start menu and desktop shortcuts, starts with Windows, hidden until the game
   opens). To update, run a newer download. To remove it: Settings › Uninstall.

## Use

1. Open Raid Map. With two monitors it keeps to the second and never shows on the main one.
2. Play. Press Print Screen (or whatever Settings › Controls › Make screenshot is bound to) when
   you want to see where you are.
3. Set your built hideout levels in Hideout once (the game logs nothing about them).

The overlay draws over the game in borderless or windowed mode; exclusive full screen hides it.

## Build

```powershell
cargo test
node --test ui/geo.test.mjs ui/logic.test.mjs
cargo build --release   # target\release\raid-map.exe
```

Needs Windows with the WebView2 runtime (part of Windows 11).

## Files it keeps

| What | Where |
|---|---|
| Settings, quest progress, ticks, pins, hideout, raid journal | `%APPDATA%\RaidMap` |
| Game data and map cache | `%LOCALAPPDATA%\RaidMap` |

It reads `Documents\Escape from Tarkov\Screenshots` and the game's `Logs` folder and never
writes to either.
