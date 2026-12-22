export function hasGlobal(name: string): boolean {
  return name in globalThis;
}

export function hasDom(): boolean {
  return hasGlobal("document") && hasGlobal("window");
}

export function hasDomWithRange(): boolean {
  return hasGlobal("document") && hasGlobal("Range");
}

export function isTextNode(node: Node | null): node is Text {
  return node != null && node.nodeType === 3;
}

export function nextTextNode(walker: TreeWalker): Text | null {
  const node = walker.nextNode();
  return isTextNode(node) ? node : null;
}

export const SHOW_TEXT = 0x4;
const SHOW_ELEMENT = 0x1;

function breaksLine(el: Element): boolean {
  return el.tagName === "BR" || /^(block|flow-root|flex|grid|table|list-item)/.test(getComputedStyle(el).display);
}

export function breaksBetween(a: Text, b: Text): boolean {
  for (let el = a.parentElement; el && !el.contains(b); el = el.parentElement) if (breaksLine(el)) return true;
  const walker = document.createTreeWalker(a.getRootNode(), SHOW_ELEMENT | SHOW_TEXT);
  walker.currentNode = a;
  for (let node = walker.nextNode(); node && node !== b; node = walker.nextNode()) {
    if (node instanceof Element && breaksLine(node)) return true;
  }
  return false;
}

const NON_RENDERED = "script,style,template,noscript,head,title";

export function isInNonRenderedSubtree(node: Node): boolean {
  return !!node.parentElement?.closest(NON_RENDERED);
}
