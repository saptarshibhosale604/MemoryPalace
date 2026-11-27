# Memory Palace

A native desktop, local-first, offline 3D knowledge manager. Walk through rooms, pin note-cards to walls and floors, link them with visible arcs, and search to fly straight to any card.

Built with Electron and Three.js. No server, no account, no network use at runtime.

> **Status:** first build. It has not yet been run on a live display, so expect to fix small things on first launch.

---

## Requirements

- Node.js 18 or newer, with npm
- Windows, macOS, or Linux with a GPU or driver that supports WebGL

## Install and run

```bash
cd memory-palace
npm install     # needs a network once, to fetch Electron and Three.js
npm start
```

After the install finishes, the app works fully offline.

## Controls

| Key / action | What it does |
|---|---|
| Click the view | Capture the mouse for looking around |
| `Numpad 2 / 4 / 6 / 8` (and diagonals `1 / 3 / 7 / 9`) | Look down / left / right / up |
| `Numpad 5` | Level the view (reset pitch) |
| `Esc` | Release the mouse |
| `W A S D` or arrow keys | Walk |
| `Shift` | Run |
| `N` | Pin a new card where the crosshair points (walls and floor only) |
| `Enter`, `F`, or click a card | Edit the card under the crosshair |
| `L` | Link mode: press on card A, then on card B (press again on the same pair to unlink) |
| `Ctrl+K` or `/` | Open search; `Up/Down` to choose, `Enter` to fly |
| `B` | Show or hide link arcs |
| `R` | Add a new room at the end of the corridor |
| `F2` | Rename the room you are standing in |
| `Ctrl+Enter` | Save, while the card editor is open |

## Core ideas

**Rooms.** Rooms sit in a row, joined by doorways and short corridors. Each room has a name sign and an accent colour. You cannot walk through walls.

**Cards.** A card has a title, a note, and comma-separated tags. It is pinned to a surface and keeps its position and orientation. Cards on the floor face the way you were looking when you placed them.

**Links and backlinks.** There are two ways to link:

1. Write `[[Card Title]]` in a note. The match is case-insensitive and uses the exact card title.
2. Use `L` on two cards to create a manual link.

Each link is drawn as an amber 3D arc, with an arrowhead pointing at the target. Open any card to see a "Linked from" list; click an entry to fly to that card.

**Search and fly.** Search matches every word you type against titles (highest weight), tags, and note bodies. Choosing a result glides the camera to a viewing spot in front of the card.

## Where your data lives

Everything is stored in a single JSON file, `palace.json`, in Electron's user-data folder:

| OS | Path |
|---|---|
| Windows | `%APPDATA%\memory-palace\palace.json` |
| macOS | `~/Library/Application Support/memory-palace/palace.json` |
| Linux | `~/.config/memory-palace/palace.json` |

Saves are debounced (about 0.4 s after a change), written atomically via a temporary file, and flushed again when the window closes.

**Backup:** copy `palace.json` anywhere. To restore, close the app and replace the file.

### File format

```json
{
  "rooms": [{ "id": "abc123", "name": "Library", "color": "#7cc4e8" }],
  "cards": [{
    "id": "k9x2m1q",
    "title": "Method of Loci",
    "body": "Related: [[Spaced Repetition]]",
    "tags": "memory,learning",
    "links": ["otherCardId"],
    "p": [16, 1.9, -4.88],
    "n": [0, 0, 1],
    "yaw": 0
  }]
}
```

- `p` is the world position and `n` is the surface normal the card sits on.
- Room `i` is centred at `x = i * 16`. A card belongs to the room nearest its x position.
- `links` holds manual links only. `[[wikilinks]]` are read from `body` each time, so they are never stored twice.

## Project layout

| File | Role |
|---|---|
| `main.js` | Electron main process: window, and file load/save over IPC |
| `preload.js` | Safe bridge exposing `palace.load`, `palace.save`, and `palace.saveSync` |
| `index.html` | HUD, card editor, search palette, and room-name dialog |
| `renderer.js` | 3D world, movement and collision, cards, arcs, search, persistence |
| `package.json` | Dependencies and the `npm start` script |

The renderer runs with context isolation and the sandbox on. It never has direct Node access.

## Troubleshooting

- **Blank or black window:** run `npm install` first. The app loads Three.js from `node_modules`.
- **Electron download fails:** the install needs access to GitHub release assets. Check your proxy or firewall, then retry `npm install`.
- **Linux: "chrome-sandbox" error:** run `npx electron . --no-sandbox`, or fix the sandbox helper permissions.
- **Cannot look around:** click the 3D view to capture the mouse. `Esc` releases it, and closing a dialog re-captures it.
- **Cannot walk after a fly:** movement unlocks automatically if you land outside the walkable area; just start walking.
- **Nothing happens on `N`:** aim at a wall or the floor within about 9 units. Ceilings and wall tops are not valid.

## Known limits

- Existing cards cannot be moved or dragged. Delete and re-pin for now.
- Rooms can be added and renamed, but not deleted or reordered.
- Rooms are laid out in a single row.
- No minimap, import/export UI, or undo.
- Every card edit regenerates that card's texture, and every link change rebuilds all arcs. This is fine for hundreds of cards, but expect slowdowns far beyond that.
- Packaged installers are not set up. To make them, add [electron-builder](https://www.electron.build/) and build from this folder.

## Ideas for next steps

Drag-to-move cards, rooms in a 2D grid, a minimap, image and file attachments on cards, Markdown rendering, saved camera bookmarks, and JSON/Markdown export.
