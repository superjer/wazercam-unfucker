// WazerCam Unfucker
// - set material defaults
// - fix Select All
// - export only selected paths
//
// Runs in "MAIN" world so we can access Angular internals and Zone.js.
// Must run at document_start to intercept Angular service creation.
// Settings come from bridge.js (ISOLATED world) via postMessage.

const LOG = (...args) => console.log("[WazerCam Unfucker]", ...args);
const WARN = (...args) => console.warn("[WazerCam Unfucker]", ...args);
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

// Version check — our fixes are based on WAM 2.2.0 (this specific build).
const KNOWN_BUNDLE = "main.79f2aff56519b00d.js";
const bundleScript = document.querySelector(`script[src*="main."][src$=".js"]`);
if (bundleScript) {
  const src = bundleScript.getAttribute("src");
  const filename = src.split("/").pop();
  if (filename !== KNOWN_BUNDLE) {
    WARN(
      "WazerCam has been updated (expected WAM 2.2.0 bundle", KNOWN_BUNDLE,
      "but found", filename + ").",
      "Extension may not work correctly — please report this."
    );
  }
} else {
  // Script runs at document_start, so the script tag may not exist yet.
  // Check once the page loads.
  window.addEventListener("DOMContentLoaded", () => {
    const script = document.querySelector(`script[src*="main."][src$=".js"]`);
    if (!script) return;
    const filename = script.getAttribute("src").split("/").pop();
    if (filename !== KNOWN_BUNDLE) {
      WARN(
        "WazerCam has been updated! Expected", KNOWN_BUNDLE, "but found", filename + ".",
        "Extension may not work correctly — please report this."
      );
    }
  });
}

// ============================================================
// SELECT-ALL FIX
// ============================================================
// WazerCam's built-in selectAll has a bug: it only iterates
// file.groups[0] instead of all group indices, so it selects
// only a subset of pieces. We capture the SelectService at
// construction time via an Object.prototype trap, then replace
// the select-all button handler with a correct implementation.

let selectService = null;

Object.defineProperty(Object.prototype, "selectionSet", {
  configurable: true,
  set(value) {
    // Set as own data property on this instance (transparent passthrough)
    Object.defineProperty(this, "selectionSet", {
      value,
      writable: true,
      configurable: true,
      enumerable: true,
    });
    // Check if this is the SelectService (has expected method on prototype)
    if (
      !selectService &&
      Array.isArray(value) &&
      typeof this.addAllToSelectedGroup === "function"
    ) {
      selectService = this;
      window.__wcu_selectService = this; // debug export
      LOG("Captured SelectService");
      // Remove trap — only need to capture once
      delete Object.prototype.selectionSet;
    }
  },
  get() {
    return undefined;
  },
});

// Trap to capture CutService — it sets this.piercePoints = 0 in constructor
Object.defineProperty(Object.prototype, "piercePoints", {
  configurable: true,
  set(value) {
    Object.defineProperty(this, "piercePoints", {
      value,
      writable: true,
      configurable: true,
      enumerable: true,
    });
    if (
      !cutService &&
      value === 0 &&
      typeof this.getGCodeContent === "function" &&
      typeof this.setCutQuality === "function"
    ) {
      cutService = this;
      window.__wcu_cutService = this; // debug export
      LOG("Captured CutService");
      delete Object.prototype.piercePoints;
      // Both services now captured — install export wrappers
      installExportFilter();
      installGenerateWrappers();
      installSelectionStaleness();
    }
  },
  get() {
    return undefined;
  },
});

function fixedSelectAll() {
  if (!selectService) {
    LOG("SelectService not captured, cannot select all");
    return;
  }
  const pgs = selectService.pathGroupService;
  if (!pgs) {
    LOG("No pathGroupService");
    return;
  }
  const allGroups = pgs.getAllPathGroups();
  if (!allGroups || allGroups.length === 0) {
    LOG("No groups to select");
    return;
  }
  selectService.clearSelectionSet();
  for (const g of allGroups) {
    selectService.addAllToSelectedGroup(g.pathGroupID, g.fileID);
  }
  LOG("Selected all", allGroups.length, "groups");
}

// Watch for the select-all button and intercept its click
function installSelectAllFix() {
  const btn = document.querySelector(".select-all");
  if (!btn || btn.__wcu_fixed) return false;
  btn.__wcu_fixed = true;
  btn.addEventListener(
    "click",
    (e) => {
      if (!selectService) return; // let native handler try
      e.stopImmediatePropagation();
      fixedSelectAll();
    },
    { capture: true }
  );
  LOG("Select-all button patched");
  return true;
}

// Also fix Ctrl+A / Cmd+A (same bug in deleteKeyHandler)
document.addEventListener(
  "keydown",
  (e) => {
    if (e.key === "a" && (e.ctrlKey || e.metaKey) && selectService) {
      const active = document.activeElement;
      if (
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active?.getAttribute("contenteditable")
      ) {
        return; // don't intercept in text fields
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      fixedSelectAll();
    }
  },
  { capture: true }
);

// Watch for the select-all button — Angular may destroy and recreate it
const selectAllObserver = new MutationObserver(() => {
  installSelectAllFix();
});
selectAllObserver.observe(document.documentElement, {
  childList: true,
  subtree: true,
});

// ============================================================
// EXPORT SELECTED GROUPS ONLY
// ============================================================
// When groups are selected, gcode generation only includes those groups.
// If nothing is selected, all groups are included (original behavior).
//
// How it works:
// 1. Wrap pathGroupService.getPathGroupList() — when exportFilterActive,
//    returns a Proxy with groupList filtered to selected groups only.
// 2. Wrap cutService.generateJobFile/generateProJobFile — auto-activates
//    the filter during generation when there's an active selection.
// 3. Register a selection callback — re-generates gcode when selection
//    changes so cut details, simulation, and download all stay in sync.

let cutService = null;
let exportFilterActive = false;

function getSelectedGroupIDs() {
  if (!selectService) return null;
  const sel = selectService.getSelectionSet();
  if (!sel || sel.length === 0) return null;
  return new Set(sel.map((s) => s.selectedGroupID));
}

function installExportFilter() {
  if (!selectService) return;
  const pgs = selectService.pathGroupService;
  if (!pgs || pgs.__wcu_export_wrapped) return;

  const originalGetPathGroupList = pgs.getPathGroupList.bind(pgs);
  pgs.getPathGroupList = function () {
    const result = originalGetPathGroupList();
    if (!exportFilterActive) return result;

    const selectedIDs = getSelectedGroupIDs();
    if (!selectedIDs) return result; // nothing selected → export all

    const filtered = result.groupList.filter((g) =>
      selectedIDs.has(g.pathGroupID)
    );
    LOG("Export filter: keeping", filtered.length, "of", result.groupList.length, "groups");
    return new Proxy(result, {
      get(target, prop) {
        if (prop === "groupList") return filtered;
        return target[prop];
      },
    });
  };
  pgs.__wcu_export_wrapped = true;
  LOG("Export filter installed on pathGroupService.getPathGroupList");
}

function installGenerateWrappers() {
  if (!cutService || cutService.__wcu_gen_wrapped) return;

  const origGenerate = cutService.generateJobFile.bind(cutService);
  cutService.generateJobFile = function (stockSize) {
    const sel = getSelectedGroupIDs();
    if (sel) exportFilterActive = true;
    try {
      return origGenerate(stockSize);
    } finally {
      exportFilterActive = false;
    }
  };

  const origGeneratePro = cutService.generateProJobFile.bind(cutService);
  cutService.generateProJobFile = function (stockSize) {
    const sel = getSelectedGroupIDs();
    if (sel) exportFilterActive = true;
    try {
      return origGeneratePro(stockSize);
    } finally {
      exportFilterActive = false;
    }
  };

  cutService.__wcu_gen_wrapped = true;
  LOG("Wrapped generateJobFile/generateProJobFile with selection filter");
}

// Re-click the active quality button inside Angular's zone to regenerate
// gcode and trigger change detection for cut details / simulation.
function retriggerCutQuality() {
  const appCut = document.querySelector("app-cut");
  if (!appCut) return false;
  const btn = appCut.querySelector("button.wazer-btn-sel.cut-quality-btn");
  if (!btn) return false;
  btn.click();
  LOG("Re-clicked", btn.textContent?.trim(), "button to refresh cut details");
  return true;
}

// Mark cut details as stale when selection changes (only if Cut section is open)
let lastSelectionKey = null;

function markCutDetailsStale() {
  const items = document.querySelectorAll(".cut-details-item");
  for (const item of items) {
    item.style.opacity = "0.35";
    item.style.filter = "blur(2px)";
  }
}

function markCutDetailsFresh() {
  const items = document.querySelectorAll(".cut-details-item");
  for (const item of items) {
    item.style.opacity = "";
    item.style.filter = "";
  }
}

function installSelectionStaleness() {
  if (!selectService || selectService.__wcu_stale_cb) return;

  selectService.registerSelectionCallback(() => {
    // Only dim if cut details are visible (Cut section is open)
    const items = document.querySelectorAll(".cut-details-item");
    if (items.length === 0) return;

    // Track whether selection actually changed
    const sel = selectService.getSelectionSet();
    const key = sel.map((s) => s.selectedGroupID).sort().join(",");
    if (key === lastSelectionKey) return;
    lastSelectionKey = key;

    markCutDetailsStale();
  });

  // Clear staleness when quality buttons are clicked (they regenerate gcode)
  document.addEventListener("click", (e) => {
    if (e.target.closest?.("button.cut-quality-btn")) {
      // Quality click regenerates gcode (our wrapper filters it).
      // Use setTimeout so Angular CD runs first and updates the values.
      setTimeout(() => {
        markCutDetailsFresh();
        lastSelectionKey = selectService?.getSelectionSet()
          .map((s) => s.selectedGroupID).sort().join(",") || "";
      }, 0);
    }
  });

  selectService.__wcu_stale_cb = true;
  LOG("Registered selection staleness indicator");
}

function patchExportButton(btn) {
  if (btn.__wcu_export_fixed) return;
  btn.__wcu_export_fixed = true;
  btn.addEventListener(
    "click",
    () => {
      const selectedIDs = getSelectedGroupIDs();
      // Re-trigger quality button to regenerate gcode with current
      // selection and update cut details via Angular change detection.
      retriggerCutQuality();
      markCutDetailsFresh();
      lastSelectionKey = selectService?.getSelectionSet()
        .map((s) => s.selectedGroupID).sort().join(",") || "";
      if (selectedIDs) {
        LOG("Export: filtered to", selectedIDs.size, "groups");
      }
    },
    { capture: true }
  );
  LOG("Export button patched");
}

// Watch for the Generate Job File button — rendered dynamically inside
// app-cut only after the user selects a cut quality.
const exportObserver = new MutationObserver(() => {
  const appCut = document.querySelector("app-cut");
  if (!appCut) return;
  const buttons = appCut.querySelectorAll("button");
  for (const btn of buttons) {
    if (btn.textContent?.trim().includes("Generate Job File")) {
      patchExportButton(btn);
    }
  }
});
exportObserver.observe(document.documentElement, {
  childList: true,
  subtree: true,
});

// ============================================================
// MATERIAL DEFAULTS
// ============================================================


async function waitFor(desc, pred, ms, tries) {
  for (let i = 0; i < tries; i++) {
    const r = pred();
    if (r) return r;
    await delay(ms);
  }
  throw new Error("timeout: " + desc);
}

async function setDefaults(settings) {
  LOG("Applying defaults:", settings);

  const catSelect = await waitFor(
    "category select",
    () => {
      const el = document.querySelector("select#category");
      return el && el.options.length > 1 ? el : null;
    },
    500,
    60
  );

  if (catSelect.value !== settings.category) {
    const nativeSet = Object.getOwnPropertyDescriptor(
      HTMLSelectElement.prototype,
      "value"
    ).set;

    // Update Angular's model via ngModelChange Zone.js callback.
    // Retry until Angular confirms by preserving the value through CD.
    const ngModelTasks = catSelect.__zone_symbol__ngModelChangefalse || [];
    for (let attempt = 0; attempt < 10; attempt++) {
      nativeSet.call(catSelect, settings.category);
      for (const task of ngModelTasks) {
        if (task.zone && task.callback) {
          task.zone.run(() => task.callback(settings.category));
        }
      }
      await delay(300);
      if (catSelect.value === settings.category) {
        await delay(100);
        if (catSelect.value === settings.category) {
          LOG("Set category on attempt", attempt + 1);
          break;
        }
      }
    }
  }

  // Set material
  const matSelect = await waitFor(
    "material select",
    () => {
      const el = document.querySelector("select#material");
      if (!el) return null;
      return Array.from(el.options).some(
        (o) => o.value === settings.material
      )
        ? el
        : null;
    },
    500,
    20
  );

  const nativeSelectSet = Object.getOwnPropertyDescriptor(
    HTMLSelectElement.prototype,
    "value"
  ).set;
  nativeSelectSet.call(matSelect, settings.material);
  matSelect.dispatchEvent(new Event("input", { bubbles: true }));
  matSelect.dispatchEvent(new Event("change", { bubbles: true }));
  LOG("Set material to", settings.material);

  await delay(300);

  // Ensure mm is selected BEFORE setting thickness
  const unitButtons = document.querySelectorAll(
    ".unit-toggle button, .unit-toggle .btn"
  );
  for (const btn of unitButtons) {
    if (btn.textContent.trim().toLowerCase() === "mm") {
      if (
        !btn.classList.contains("active") &&
        !btn.classList.contains("selected")
      ) {
        btn.click();
        await delay(100);
        if (
          !btn.classList.contains("active") &&
          !btn.classList.contains("selected")
        ) {
          btn.click();
        }
        LOG("Set unit to mm");
      }
      break;
    }
  }

  await delay(100);

  // Set thickness
  const thicknessInput = document.querySelector("input#thickness");
  if (thicknessInput) {
    const nativeInputSet = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    ).set;
    nativeInputSet.call(thicknessInput, settings.thickness);
    thicknessInput.dispatchEvent(new Event("input", { bubbles: true }));
    thicknessInput.dispatchEvent(new Event("change", { bubbles: true }));
    thicknessInput.dispatchEvent(new Event("blur", { bubbles: true }));
    LOG("Set thickness to", settings.thickness + "mm");
  }

  LOG("Defaults applied.");
}

// Listen for settings from bridge.js, or use fallback defaults after timeout
let settingsReceived = false;

window.addEventListener("message", (event) => {
  if (event.data?.type === "wazercam-unfucker-settings" && !settingsReceived) {
    settingsReceived = true;
    setDefaults(event.data.settings).catch((e) => LOG("Error:", e.message));
  }
});

// No fallback — if the user hasn't configured options, leave WazerCam's
// material section in its default blank state.
