// Bridge: runs in ISOLATED world, reads chrome.storage.sync,
// sends settings to the MAIN world content script via postMessage.

chrome.storage.sync.get(["category", "material", "thickness"], (items) => {
  // Only send settings if the user has configured them in the options page.
  if (items.category && items.material && items.thickness) {
    window.postMessage({ type: "wazercam-unfucker-settings", settings: items }, "*");
  }
});
