// Runs before the page is drawn, so a dark page never flashes white first.
try {
  document.documentElement.dataset.theme = JSON.parse(localStorage.getItem("reviewer") ?? "{}").theme ?? "light";
} catch { /* keep the light theme */ }
