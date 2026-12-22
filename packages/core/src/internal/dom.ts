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
const NON_RENDERED = "script,style,template,noscript,head,title";

export function isInNonRenderedSubtree(node: Node): boolean {
  return !!node.parentElement?.closest(NON_RENDERED);
}
