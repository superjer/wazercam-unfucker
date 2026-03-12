const MATERIALS = {
  "Metals": [
    "Titanium - Grade 2",
    "Stainless Steel - 304",
    "Steel - 1018",
    "Steel - A2",
    "Stainless Steel - 316",
    "Aluminum - 6061",
    "Brass - 260",
    "Copper - 110",
    "Steel - 1095",
  ],
  "Plastics & Rubbers": [
    "HDPE - HDPE",
    "Polyethylene Foam - 4lb",
    "Polycarbonate - Polycarbonate",
    "Neoprene - 50A",
    "EPDM - EPDM",
    "Acrylic - Acrylic",
    "Silicone - 50A",
  ],
  "Ceramics & Stone": [
    "Graphite - Graphite",
    "Tile - Ceramic",
    "Marble - Marble",
    "Granite - Granite",
    "Glass - Soda Lime",
    "Glass - Borosilicate",
  ],
  "Other": [
    "Carbon Fiber - Carbon Fiber",
    "Garolite - G-10/FR4",
  ],
};

// Default selections for the options UI (not written to storage until user saves)
const UI_DEFAULTS = {
  category: "Ceramics & Stone",
  material: "Glass - Soda Lime",
  thickness: "3",
};

const categoryEl = document.getElementById("category");
const materialEl = document.getElementById("material");
const thicknessEl = document.getElementById("thickness");

function populateCategories() {
  for (const cat of Object.keys(MATERIALS)) {
    const opt = document.createElement("option");
    opt.value = cat;
    opt.textContent = cat;
    categoryEl.appendChild(opt);
  }
}

function populateMaterials(category) {
  materialEl.innerHTML = "";
  const mats = MATERIALS[category] || [];
  for (const mat of mats) {
    const opt = document.createElement("option");
    opt.value = mat;
    opt.textContent = mat;
    materialEl.appendChild(opt);
  }
}

categoryEl.addEventListener("change", () => {
  populateMaterials(categoryEl.value);
});

function load() {
  chrome.storage.sync.get(UI_DEFAULTS, (items) => {
    categoryEl.value = items.category;
    populateMaterials(items.category);
    materialEl.value = items.material;
    thicknessEl.value = items.thickness;
  });
}

document.getElementById("save").addEventListener("click", () => {
  chrome.storage.sync.set(
    {
      category: categoryEl.value,
      material: materialEl.value,
      thickness: thicknessEl.value.trim(),
    },
    () => {
      const status = document.getElementById("status");
      status.classList.add("show");
      setTimeout(() => status.classList.remove("show"), 1500);
    }
  );
});

populateCategories();
load();
