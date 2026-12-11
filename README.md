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

Map pictures, positions and names come from [tarkov.dev](https://tarkov.dev)'s public data,
cached on disk so the map also works offline.

## Use

1. Start `raid-map.exe`. The first start puts it on your second monitor.
2. Play. Press Print Screen (or whatever Settings › Controls › Make screenshot is bound to) when
   you want to see where you are.

## Build

```powershell
cargo test
node --test ui/geo.test.mjs
cargo build --release   # target\release\raid-map.exe
```

Needs Windows with the WebView2 runtime (part of Windows 11).

## Files it keeps

| What | Where |
|---|---|
| Settings, quest progress | `%APPDATA%\RaidMap` |
| Game data and map cache | `%LOCALAPPDATA%\RaidMap` |

It reads `Documents\Escape from Tarkov\Screenshots` and the game's `Logs` folder and never
writes to either.
