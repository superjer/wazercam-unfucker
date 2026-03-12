# WazerCam Unfucker

Chrome Manifest V3 extension for https://wam.wazer.com/

## Architecture

- `content.js` — Runs in `"world": "MAIN"` at `document_start`. Captures Angular services via Object.prototype traps, fixes Select All, filters exports by selection, and sets material defaults.
- `bridge.js` — Runs in `"world": "ISOLATED"`. Reads `chrome.storage.sync` and sends settings to MAIN world via `postMessage`. Needed because MAIN world can't access Chrome extension APIs.
- `options.html` / `options.js` — Extension options popup with cascading category/material dropdowns.
- `manifest.json` — MV3 manifest with two content scripts (ISOLATED + MAIN) and `storage` permission.

## Key technical details

### Service capture via Object.prototype traps

Both SelectService and CutService are captured at construction time before Angular bootstraps:

- **SelectService** — Trap on `selectionSet` property, verify with `typeof this.addAllToSelectedGroup === 'function'`
- **CutService** — Trap on `piercePoints` property, verify with `typeof this.getGCodeContent === 'function'`

Each trap sets the value as an own data property (transparent passthrough), captures `this`, then removes itself from `Object.prototype`.

### Select All fix

WazerCam's `selectAll()` method has a bug: it iterates `file.groups[0]` instead of all group indices, so only a subset of pieces get selected. The same bug exists in the Ctrl+A handler (`deleteKeyHandler`).

**How the fix works:**

1. Content script runs at `document_start` (before Angular bootstraps)
2. Captures SelectService via Object.prototype trap
3. MutationObserver watches for `.select-all` button (Angular may destroy/recreate it via `*ngIf`)
4. Button click and Ctrl+A intercepted in capture phase
5. Our handler: `selectService.clearSelectionSet()`, then `selectService.addAllToSelectedGroup(g.pathGroupID, g.fileID)` for each group from `pathGroupService.getAllPathGroups()`

**Important:** The select-all button is inside an `ng-star-inserted` container. Angular destroys and recreates it on re-renders. Must use MutationObserver (not one-shot polling) to re-patch it each time.

### Export selected groups only

When groups are selected, gcode generation includes only those groups. If nothing selected, all groups are included (original behavior).

**How it works:**

1. Wrap `pathGroupService.getPathGroupList()` — when `exportFilterActive` flag is set, returns a `Proxy` that overrides `groupList` with filtered array (filtered by `selectedGroupID` from `selectService.getSelectionSet()`)
2. Wrap `cutService.generateJobFile()` / `generateProJobFile()` — auto-activates the filter during generation when there's an active selection
3. "Generate Job File" button click handler calls `retriggerCutQuality()` which re-clicks the active quality button (`button.wazer-btn-sel.cut-quality-btn`) inside Angular's zone, forcing regeneration + change detection so cut details update

**Critical: must use Proxy, not spread copy.** `getPathGroupList()` returns a TJ class instance with `validateGroupList()` on its prototype. A `{ ...result, groupList: filtered }` spread loses prototype methods and crashes `generateJobFile`. The Proxy preserves the prototype while overriding `groupList`.

**Export flow (discovered via reverse engineering):**
1. User selects cut quality → Angular calls `generateJobFile()` → caches gcode in `cutService.job`
2. User clicks "Generate Job File" → component calls `cutService.downloadJobFile()` → POSTs cached `cutService.job` to `https://wazer-pre-production-backend.../api/export` → server returns blob → downloaded via `createElement('a')` + `createObjectURL`
3. The button does NOT regenerate gcode — it just downloads the cached version

### Cut details staleness indicator

When the selection changes while the Cut section is open, cut detail items (`.cut-details-item`) are dimmed (opacity 0.35) and blurred (2px) to indicate they don't reflect the current selection. Cleared when a quality button or Generate is clicked.

Uses `selectService.registerSelectionCallback()` with deduplication via serialized selection key.

### Angular category select problem

WazerCam uses Angular with `[(ngModel)]` two-way binding on `<select id="category">`. Setting the value via native DOM APIs gets overwritten by Angular's change detection (CD). The solution:

1. Set native value via `Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set`
2. Call the `ngModelChange` Zone.js callback directly: `catSelect.__zone_symbol__ngModelChangefalse[0].zone.run(() => callback(value))`
3. Verify by waiting for Angular CD to run without re-setting the value — if the model updated, Angular preserves it; if not, CD resets to "" and we retry

### Material and thickness

These work with standard native setter + `dispatchEvent("change")` after the category is set. Unit (mm) button is clicked before thickness to avoid unit conversion issues.

### Zone.js symbols

Angular's Zone.js patches `addEventListener` and tracks listeners as `__zone_symbol__<eventname>false` arrays on elements. Each task has `.zone` (the Angular zone) and `.callback` (the wrapped listener). Running callbacks inside `.zone.run()` triggers Angular change detection.

**Triggering change detection from outside Angular:** Re-click an Angular-managed button. The button's Zone.js click handler runs inside Angular's zone, which triggers CD. Used by `retriggerCutQuality()` to update cut details after filtered gcode regeneration.

### Angular *ngIf and dynamic elements

Elements inside `*ngIf` blocks have `ng-star-inserted` class and are destroyed/recreated by Angular. Never use one-shot polling to patch these — use MutationObserver to re-patch whenever they reappear. Applies to: select-all button, generate job file button, cut quality buttons.

## Key service APIs

### SelectService (captured via `selectionSet` trap)
- `clearSelectionSet()` — empties selection
- `addAllToSelectedGroup(pathGroupID, fileID)` — adds one group, calls notifyObservers
- `getSelectionSet()` → VS[] (each has `.selectedGroupID`, `.selectedFileID`)
- `registerSelectionCallback(fn)` — called on every selection change
- `pathGroupService` — ref to PathGroupService

### CutService (captured via `piercePoints` trap)
- `generateJobFile(stockSize?)` — generates desktop gcode, stores in `this.job`
- `generateProJobFile(stockSize?)` — generates pro gcode, stores in `this.proJob`
- `getGCodeContent(type)` — calls generateJobFile/Pro and returns the string
- `downloadJobFile(filename, machineType)` — POSTs cached job to server, downloads blob
- `getCutQuality()` — returns current quality string (e.g., "fineRate") or null
- `setCutQuality(quality)` — sets quality
- `notifyObservers()` — triggers registered cut callbacks
- `getJobTime()`, `getProJobTime()` — computed during generation
- `pathGroupService` — same instance as SelectService's

### PathGroupService
- `getAllPathGroups()` → flat array of all group objects (does NOT call getPathGroupList)
- `getPathGroupList()` → TJ object with `.groupList` array, `.validateGroupList()` method
- `getPathGroupByGroupID(id)` → single group

## Reverse engineering

- Saved source at `wazer-source/` (gitignored)
- Main bundle: `main.79f2aff56519b00d.js` — all strings hex-encoded (`\x73\x65\x6c\x65\x63\x74` = "select"), vars obfuscated with lookup fn `b`
- Display component class: `WM` (webpack module 98803)
- CutService class: `Uf` (providedIn: 'root'), constructor DI: `co(Kk), co(TK), co(TN), co(Ud), co(Sv), co(RQ)`
- Cut component: `UJ` (selector: `APP-CUT`)
- Puppeteer probe script: `probe.mjs` connects to Chrome on localhost:9222

## File locations

- Saved DOM reference: `example-dom.html` (gitignored, 362KB)
- Icons: `icon48.png`, `icon128.png`

## Common pitfalls

- `getPathGroupList()` returns a class instance (TJ) — cannot spread-copy, must use Proxy to override properties
- `getAllPathGroups()` does NOT internally call `getPathGroupList()` — wrapping one doesn't affect the other
- Angular `*ngIf` destroys/recreates DOM elements — patched buttons lose their handlers
- `cutService.downloadJobFile()` does NOT regenerate gcode — just downloads cached `this.job`
- Quality button active class is `wazer-btn-sel` (not `active` or `selected`)
- `__ngContext__` in production mode is just a number, not the LView array
