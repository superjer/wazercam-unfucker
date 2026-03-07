// WazerCam Unfucker - Set sane material defaults
//
// Runs in "MAIN" world so we can access Angular internals and Zone.js.
// Default: Ceramics & Stone > Glass - Soda Lime > 3mm

const LOG = (...args) => console.log("[WazerCam Unfucker]", ...args);
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

const DEFAULTS = {
  category: "Ceramics & Stone",
  material: "Glass - Soda Lime",
  thickness: "3",
  unit: "mm",
};

async function waitFor(desc, pred, ms, tries) {
  for (let i = 0; i < tries; i++) {
    const r = pred();
    if (r) return r;
    await delay(ms);
  }
  throw new Error("timeout: " + desc);
}

async function setDefaults() {
  LOG("Waiting for material section...");

  const catSelect = await waitFor(
    "category select",
    () => {
      const el = document.querySelector("select#category");
      return el && el.options.length > 1 ? el : null;
    },
    500,
    60
  );
  LOG("Found category select with", catSelect.options.length, "options");

  if (catSelect.value !== DEFAULTS.category) {
    const nativeSet = Object.getOwnPropertyDescriptor(
      HTMLSelectElement.prototype,
      "value"
    ).set;

    // Set native DOM value
    nativeSet.call(catSelect, DEFAULTS.category);
    LOG("Set category to", catSelect.value);

    // Try dispatching events inside Angular's zone
    const changeTasks = catSelect.__zone_symbol__changefalse || [];
    const angularZone = changeTasks[0]?.zone;

    if (angularZone) {
      angularZone.run(() => {
        nativeSet.call(catSelect, DEFAULTS.category);
        catSelect.dispatchEvent(new Event("input", { bubbles: true }));
        catSelect.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }

    await delay(500);
    LOG("Category after events:", catSelect.value);

    // If Angular reset it, update the model directly via ngModelChange
    if (catSelect.value !== DEFAULTS.category) {
      LOG("Angular reset category. Trying ngModelChange...");
      nativeSet.call(catSelect, DEFAULTS.category);

      const ngModelTasks = catSelect.__zone_symbol__ngModelChangefalse || [];
      for (const task of ngModelTasks) {
        if (task.zone && task.callback) {
          task.zone.run(() => task.callback(DEFAULTS.category));
        }
      }

      await delay(500);
      LOG("Category after ngModelChange:", catSelect.value);
    }
  }

  await delay(500);

  // Set material
  LOG("Looking for material select...");
  const matSelect = await waitFor(
    "material with Glass option",
    () => {
      const el = document.querySelector("select#material");
      if (!el) return null;
      return Array.from(el.options).some((o) =>
        o.textContent.includes("Glass")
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
  nativeSelectSet.call(matSelect, DEFAULTS.material);
  matSelect.dispatchEvent(new Event("input", { bubbles: true }));
  matSelect.dispatchEvent(new Event("change", { bubbles: true }));
  LOG("Set material to", matSelect.value);

  await delay(300);

  // Ensure mm is selected BEFORE setting thickness
  const unitButtons = document.querySelectorAll(
    ".unit-toggle button, .unit-toggle .btn"
  );
  for (const btn of unitButtons) {
    if (btn.textContent.trim().toLowerCase() === DEFAULTS.unit) {
      if (
        !btn.classList.contains("active") &&
        !btn.classList.contains("selected")
      ) {
        btn.click();
        await delay(100);
        // Double-click in case first doesn't register (known WAM bug)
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
    nativeInputSet.call(thicknessInput, DEFAULTS.thickness);
    thicknessInput.dispatchEvent(new Event("input", { bubbles: true }));
    thicknessInput.dispatchEvent(new Event("change", { bubbles: true }));
    thicknessInput.dispatchEvent(new Event("blur", { bubbles: true }));
    LOG("Set thickness to", DEFAULTS.thickness + "mm");
  }

  LOG("Defaults applied.");
}

setDefaults().catch((e) => LOG("Error:", e.message));
