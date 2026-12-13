(function() {
  try {
    let t = window.utils?.storage?.get('cutover_theme');
    if ((!t || t === 'auto') && window.matchMedia?.('(prefers-color-scheme: light)')?.matches) {
      t = 'light';
    }
    // Set data-theme attribute on root element
    document.documentElement.dataset.theme = t === 'light' ? 'light' : 'dark';
    const mc = document.getElementById("meta-theme-color");
    if (mc) {
      mc.content = t === 'light' ? '#f8fafc' : '#0b0c10';
    }
  } catch (_) {
    /* Best-effort theme initialization fallback for private browsing */
  }
})();
