import type { SnapMode } from "../types.js";
import { breaksBetween, isTextNode, nextTextNode, SHOW_TEXT } from "../internal/dom.js";

const WHITESPACE = /\s/u;
const WORD_CHAR = /[\p{L}\p{M}\p{N}_-]/u;

function charAt(text: string, index: number): string {
  const code = text.codePointAt(index);
  return code === undefined ? "" : String.fromCodePoint(code);
}

function charBefore(text: string, index: number): string {
  if (index <= 0) return "";
  const code = text.codePointAt(index - (text.charCodeAt(index - 1) >= 0xdc00 && text.charCodeAt(index - 1) <= 0xdfff ? 2 : 1));
  return code === undefined ? "" : String.fromCodePoint(code);
}

function nextWordNode(node: Text): Text | null {
  const walker = document.createTreeWalker(node.getRootNode(), SHOW_TEXT);
  walker.currentNode = node;
  for (let next = nextTextNode(walker); next; next = nextTextNode(walker)) if (next.data.length > 0) return next;
  return null;
}

function previousWordNode(node: Text): Text | null {
  const walker = document.createTreeWalker(node.getRootNode(), SHOW_TEXT);
  walker.currentNode = node;
  for (let prev = walker.previousNode(); prev; prev = walker.previousNode()) if (isTextNode(prev) && prev.data.length > 0) return prev;
  return null;
}

export function snapRangeToBounds(range: Range, mode: SnapMode): Range {
  if (mode === "none") return range;

  const out = range.cloneRange();
  const { startContainer, endContainer } = out;

  if (isTextNode(startContainer)) {
    const text = startContainer.data;
    let i = out.startOffset;
    while (i < text.length && WHITESPACE.test(charAt(text, i))) i += charAt(text, i).length;
    if (mode === "word") {
      let atEndIsWord = false;
      if (i === text.length) {
        const next = nextWordNode(startContainer);
        atEndIsWord = !!next && !breaksBetween(startContainer, next) && WORD_CHAR.test(charAt(next.data, 0));
      }
      if (i === text.length ? atEndIsWord : WORD_CHAR.test(charAt(text, i))) {
        while (i > 0 && WORD_CHAR.test(charBefore(text, i))) i -= charBefore(text, i).length;
      }
    }
    if (i !== out.startOffset) out.setStart(startContainer, i);
  }

  if (isTextNode(endContainer)) {
    const text = endContainer.data;
    let j = out.endOffset;
    while (j > 0 && WHITESPACE.test(charBefore(text, j))) j -= charBefore(text, j).length;
    if (mode === "word") {
      let atStartIsWord = false;
      if (j === 0) {
        const prev = previousWordNode(endContainer);
        atStartIsWord = !!prev && !breaksBetween(prev, endContainer) && WORD_CHAR.test(charBefore(prev.data, prev.data.length));
      }
      if (j === 0 ? atStartIsWord : WORD_CHAR.test(charBefore(text, j))) {
        while (j < text.length && WORD_CHAR.test(charAt(text, j))) j += charAt(text, j).length;
      }
    }
    if (j !== out.endOffset) out.setEnd(endContainer, j);
  }

  if (out.collapsed && !range.collapsed) out.collapse(true);
  return out;
}
