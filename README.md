# WazerCam Unfucker

A Chrome extension that fixes annoyances in [WazerCam (WAM)](https://wam.wazer.com/), the web-based CAM software for WAZER desktop waterjet cutters.

## Install

1. Clone or download this repo
2. Open `chrome://extensions` in Chrome
3. Enable **Developer mode** (top right toggle)
4. Click **Load unpacked** and select the `wazercam-unfucker` directory
5. Open [wam.wazer.com](https://wam.wazer.com/) — fixes are applied automatically

To update after pulling changes, click the refresh icon on the extension card in `chrome://extensions`.

## What it does

### Fixes Select All

WazerCam's built-in Select All button (and Ctrl+A) is broken — it only selects a subset of pieces due to a bug in the app's code that iterates `groups[0]` instead of all group indices. This extension intercepts the button click and Ctrl+A, then correctly selects all pieces via the app's internal SelectService.

### Sets material defaults

Every time you open WazerCam, the material section starts blank and you have to re-select everything. This extension automatically sets your preferred:

- **Material category** (e.g., Ceramics & Stone)
- **Material** (e.g., Glass - Soda Lime)
- **Thickness** in mm (e.g., 3)
- **Unit** is always set to mm

### Configurable settings

Right-click the extension icon → **Options** to change your defaults. All WAM materials are available:

| Category | Materials |
|---|---|
| Metals | Titanium Grade 2, Stainless Steel 304/316, Steel 1018/A2/1095, Aluminum 6061, Brass 260, Copper 110 |
| Plastics & Rubbers | HDPE, Polyethylene Foam 4lb, Polycarbonate, Neoprene 50A, EPDM, Acrylic, Silicone 50A |
| Ceramics & Stone | Graphite, Tile Ceramic, Marble, Granite, Glass Soda Lime, Glass Borosilicate |
| Other | Carbon Fiber, Garolite G-10/FR4 |

Settings sync across Chrome profiles via `chrome.storage.sync`.

## How it works

WazerCam is an Angular app with Zone.js. The extension runs in Chrome's MAIN world to access Angular internals.

### Select All fix

The content script runs at `document_start` and installs an `Object.prototype` setter trap for `selectionSet`. When Angular bootstraps and creates the SelectService singleton, the trap fires during construction, capturing the service instance. The trap then removes itself. When the user clicks Select All or presses Ctrl+A, the extension intercepts the event and calls `selectService.clearSelectionSet()` followed by `selectService.addAllToSelectedGroup()` for every group from `pathGroupService.getAllPathGroups()`.

### Material defaults

1. **`bridge.js`** — Runs in Chrome's ISOLATED world, reads settings from `chrome.storage.sync`, and sends them to the MAIN world via `postMessage` (MAIN world scripts can't access Chrome extension APIs).

2. **`content.js`** — Sets the category by calling the `ngModelChange` Zone.js callback directly with the value string, which updates Angular's component model. Retries with verification (waits for Angular's change detection to preserve the value rather than reset it). Material, thickness, and unit are set via native property descriptors + dispatched events.

## License

MIT
