/**
 * Cutover SVG Icon Helper (backed by external /static/icons.svg sprite)
 * Zero external dependencies, pure SVG <use>, stroke="currentColor".
 */
(function () {
  "use strict";

  let _spriteUrl = "/static/icons.svg";
  const SVG_NS = "http://www.w3.org/2000/svg";

  const ICON_NAMES = [
    "clock", "plus", "play", "pause", "reset", "download", "upload", "trash",
    "key", "lock", "shield", "search", "sliders", "eye", "eye-off", "copy",
    "check", "x", "sun", "moon", "sparkles", "layers", "more", "help",
    "printer", "chevron-up", "chevron-down", "chevron-left", "chevron-right",
    "circle", "maximize", "users", "info", "target", "folder", "edit",
    "dice", "cloud", "alert-triangle", "zap", "user", "file-text",
    "message-square", "bar-chart", "minimize", "cpu", "lightbulb", "cookie",
    "scale", "hand", "pin", "globe", "compass", "check-circle",
    "pause-circle", "wifi", "keyboard", "rocket", "award"
  ];

  const ICONS = Object.fromEntries(ICON_NAMES.map(name => [name, `${_spriteUrl}#icon-${name}`]));

  function setAssetVersion(ver) {
    if (typeof ver === "string" && /^[a-zA-Z0-9._-]+$/.test(ver)) {
      _spriteUrl = `/static/icons.svg?v=${ver}`;
      for (const name of ICON_NAMES) {
        ICONS[name] = `${_spriteUrl}#icon-${name}`;
      }
    }
  }

  function svg(name, size = 16, extraClass = "") {
    const href = ICONS[name];
    const s = Number(size) || 16;
    const cls = extraClass ? `cutover-icon ${extraClass}` : "cutover-icon";
    const useEl = href ? `<use href="${href}"/>` : "";
    return `<svg class="${cls}" width="${s}" height="${s}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" fill="none" aria-hidden="true">${useEl}</svg>`;
  }

  function _createSvgElement(name, size) {
    const svgEl = document.createElementNS(SVG_NS, "svg");
    svgEl.setAttribute("class", "cutover-icon");
    svgEl.setAttribute("width", String(size));
    svgEl.setAttribute("height", String(size));
    svgEl.setAttribute("viewBox", "0 0 24 24");
    svgEl.setAttribute("stroke", "currentColor");
    svgEl.setAttribute("stroke-width", "1.75");
    svgEl.setAttribute("stroke-linecap", "round");
    svgEl.setAttribute("stroke-linejoin", "round");
    svgEl.setAttribute("fill", "none");
    svgEl.setAttribute("aria-hidden", "true");
    const useEl = document.createElementNS(SVG_NS, "use");
    useEl.setAttribute("href", ICONS[name]);
    svgEl.appendChild(useEl);
    return svgEl;
  }

  function hydrate(rootEl) {
    if (typeof document === "undefined") return;
    const scope = rootEl || document;
    const slots = scope.querySelectorAll(".icon-slot[data-icon]");
    for (let i = 0; i < slots.length; i++) {
      const el = slots[i];
      const name = el.dataset.icon;
      const size = Number(el.dataset.iconSize) || 15;
      if (name && ICONS[name]) {
        el.replaceChildren(_createSvgElement(name, size));
      }
    }
  }

  window.icons = {
    ICONS,
    setAssetVersion,
    svg,
    hydrate
  };
})();
