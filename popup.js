const DEFAULTS = globalThis.RH_DEFAULTS;

browser.storage.local.get(DEFAULTS).then((stored) => {
  for (const [key, value] of Object.entries(stored)) {
    const el = document.getElementById(key);
    if (!el) continue;
    if (el.type === "checkbox") el.checked = value;
    else el.value = String(value);
  }
});

document.addEventListener("change", (e) => {
  const el = e.target;
  if (!(el.id in DEFAULTS)) return;

  let value;
  if (el.type === "checkbox") {
    value = el.checked;
  } else if (el.tagName === "SELECT") {
    value = Number(el.value);
  } else {
    value = Math.round(Number(el.value));
    if (!Number.isFinite(value)) value = DEFAULTS[el.id];
    value = Math.min(Number(el.max), Math.max(Number(el.min), value));
    el.value = value;
  }
  browser.storage.local.set({ [el.id]: value });
});
