export function findSelectionAnchor(node: Node): HTMLElement {
  const start = node instanceof Element ? node : node.parentElement;
  let el: Element | null = start;
  while (el && el !== document.body && el !== document.documentElement) {
    const position = getComputedStyle(el).position;
    if (position && position !== "static" && el instanceof HTMLElement) return el;
    el = el.parentElement;
  }
  const own = start?.closest<HTMLElement>("article") ?? start?.closest<HTMLElement>("main");
  if (own) return own;
  const [first, ...rest] = document.querySelectorAll<HTMLElement>("article");
  const region = first && rest.every((item) => first.contains(item)) ? first : document.querySelector<HTMLElement>("main");
  return region && start?.contains(region) ? region : document.body;
}
