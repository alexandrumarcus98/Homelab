// Applies the saved or system theme before first paint (external file: CSP has no 'unsafe-inline').
(() => {
  var key = "malex-ops-theme";
  var t = null;
  var legacy = null;
  try {
    t = localStorage.getItem(key);
    if (t !== "light" && t !== "dark") {
      legacy = localStorage.getItem("theme");
      if (legacy === "light" || legacy === "dark") {
        t = legacy;
        localStorage.setItem(key, legacy);
        localStorage.removeItem("theme");
      }
    }
  } catch (_e) {}
  if (t !== "light" && t !== "dark") {
    t = window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  document.documentElement.classList.toggle("dark", t === "dark");
})();
