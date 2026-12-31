# GLITCH.exe

An animated Windows cursor collection: a corrupted pointer with cyan and red channel separation, horizontal tearing and pixel fragments. 19 cursors, 3 intensity presets, 5 hand-hinted sizes (32, 48, 64, 96, 128).

![All 19 cursors](preview/collection.png)

## Install

**Easiest:** unzip `dist/GLITCH-Setup.zip` and run `GLITCH-Setup.exe`. The cursors become your Windows cursor scheme, so they stay after you exit the effects program or restart. The effects start at sign-in and can be reopened from the Start menu. Remove everything in Settings > Apps. The file is not code-signed, so Windows may show a warning.

`dist/GLITCH.zip` is the portable version: nothing is installed, and your cursors return when you quit it.

From this folder instead (Windows 10 or 11, no administrator rights, no downloads):

| Do this | Get this |
|---|---|
| Double-click `install.cmd` | The Corrupted preset as your Windows cursors |
| `install.cmd -Preset subtle` or `-Preset unstable` | Another preset |
| `install.cmd -Size 64` | A larger pointer |
| `install.cmd -Static` | Plain `.cur` files, no animation |
| `install.cmd -Live` | The cursors plus the live engine (click, movement and tear effects) |
| `install.cmd -Live -Startup` | The same, started at every sign-in |
| Double-click `uninstall.cmd` | Your previous cursors back, everything removed |

Everything is copied to `%LOCALAPPDATA%\GLITCH.exe`, so this folder can be moved or deleted later. To install by hand, choose files from `cursors/<preset>/` under Mouse Properties > Pointers.

Open `preview/index.html` in a browser to try everything first. It needs no server.

## What runs where

Windows cursor files are fixed animation loops. They cannot react to clicks, speed or what is behind them, so those effects need a running program.

| Effect | `.cur` / `.ani` files | Live engine, web runtime |
|---|---|---|
| Artwork, sizes, hotspots | yes | yes |
| Idle glitch | three baked glitches, loop of about 14 s | random, every 3 to 7 s |
| Busy, working, unavailable animation | yes | yes |
| Left and right click animation | no | yes |
| Trails and RGB split by speed | no | yes |
| Dragging instability | no | yes |
| Fragmented change between shapes | no | yes |
| Tear through the display | drawn inside the artwork only | yes |
| Grab and Grabbing | files included, but Windows has no such role; for apps and web pages | web runtime |

In the Windows engine, Handwriting, Location and Person select keep their `.ani` animation. Busy and Working also use their `.ani` files.

## Live engine

`engine/GlitchLive.cs` is one source file. `engine/build.cmd` compiles it with the C# compiler that is part of Windows; `install.cmd -Live` does that for you. Settings are in its tray icon.

- **No added latency.** The pointer stays the real hardware cursor. The engine swaps its image and draws trails in a click-through window underneath. It never moves the pointer.
- **No mouse hook.** It listens through Raw Input, which cannot delay or block input.
- **Quiet at rest.** Timers stop when no effect is running. It pauses for full-screen games and presentations.
- **If it is ever killed,** the last glitch frame could stay on screen. Run `GlitchLive.exe --restore` or sign in again.
- Applications that draw their own cursor keep it. Trails are not drawn for those.

**Building the programs:** `python3 tools/pack.py dist` (needs mono-mcs and Pillow) creates the installer and the portable version.

### Screen access and privacy

The display tear has to know what is behind the cursor. The engine does **not** capture the desktop continuously. On each left or right click it copies one rectangle around the pointer (360 x 138 px at default settings), shows it displaced for about 170 ms, and overwrites it at the next click. The copy stays in memory; nothing is saved, logged or sent, and the program has no network code. The rectangle can briefly contain whatever is on screen there. Protected video appears black.

Turn it off with "Display tear" in the tray menu or `"distortion": false`; then the engine never reads the screen.

The engine's trails and tear are hidden from screenshots and recordings, so they never end up inside their own snapshot. Set `"visibleInRecordings": true` to show them.

## Customise

Adjust the sliders in the preview, press **Copy settings**, and save the text as `glitch.config.json` in this folder before `install.cmd -Live`. For an installed engine, save it in `%LOCALAPPDATA%\GLITCH.exe\engine` and restart it. `glitch.config.example.json` lists every key.

| Key | Meaning |
|---|---|
| `preset` | `subtle`, `corrupted`, `unstable`, or `custom` |
| `size` | Pointer size in logical px. The engine multiplies it by the monitor scale and uses the nearest hinted size, up to 128 |
| `intensity`, `rgb` | Displacement and channel separation, 1 = 100% |
| `frequency` | Idle glitch rate, 0 = none |
| `trails`, `clicks`, `distortion` | Turn effects on or off |
| `distortionRadius` | Reach of the display tear, logical px |
| `reducedMotion` | Only a quiet pressed state remains. Follows the Windows and browser setting by default |
| `staticMode` | No animation at all |

`intensity` and `rgb` are part of the pre-rendered artwork. To use your own values in cursor files and the engine, rebuild (Node 18 or newer):

```
npm install
npm run build -- --config glitch.config.json
install.cmd -Preset custom -Live
```

## Use on a web page

```html
<script src="source/glitch-core.js"></script>
<script src="source/glitch-web.js"></script>
<script>new GlitchCursor(document.body, { preset: 'corrupted', size: 48 });</script>
```

Shapes follow each element's CSS `cursor` value, or `data-cursor="hand"`. Pass `source: () => canvas` to enable the display tear over a canvas scene; browsers do not let a page read its other pixels.

## Edit the artwork

| Path | Contents |
|---|---|
| `source/glitch-core.js` | Geometry, colours and all animation. Everything else is generated from it |
| `source/roles.json` | File names, Windows roles |
| `source/svg/` | Layered vector export at 128 px, for design tools |
| `tools/build.js`, `tools/winformat.js` | Renderer and `.cur` / `.ani` writer |
| `tools/test.js` | `npm test`: hotspots, tip stability in every frame, contrast, file structure |

Shapes are drawn on a 128-unit grid and snapped to whole pixels at each size, so 32 px is not a shrunken 128 px. Arrow-type cursors click at the tip; centred cursors have odd widths, so their hotspot is the exact middle pixel.

## Test status

Checked: every cursor file loads through the Windows cursor API in Wine 9 with the right frame count and hotspot; the engine's click, right-click, tear, trail and drag behaviour runs in Wine; the preview runs in Chromium.

Not yet checked on a physical Windows PC: the final look at mixed monitor scales, transparency of the trails (Wine had no compositor), system-wide cursor swapping (Wine does not implement it, so a stand-in was used), the Start menu shortcut, and `install.ps1` against a real registry (tested with a simulated one). `GLITCH-Setup.exe` was installed and removed against Wine's registry.
