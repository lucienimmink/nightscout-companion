/**
 * Puts a chart's tooltip anchor (`.chart-anchor`, styles/shared.ts) on a point, given as fractions
 * (0–1) of the plot's width and height. This is the only script involved in placing a tooltip:
 * the tooltip itself is positioned against the anchor by CSS. CSSOM writes are allowed by the
 * strict CSP; style attributes are not.
 */
export function placeAnchor(el: Element | undefined, fx: number, fy: number): void {
  if (!(el instanceof HTMLElement)) return;
  el.style.left = `${(fx * 100).toFixed(3)}%`;
  el.style.top = `${(fy * 100).toFixed(3)}%`;
}
