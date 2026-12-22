import {
  SHOW_TEXT,
  hasDomWithRange,
  isInNonRenderedSubtree,
  breaksBetween,
  nextTextNode,
} from "../internal/dom.js";

interface CollectedText {
  text: string;
  nodes: Text[];
  starts: number[];
}

function isSeparated(a: Text, b: Text): boolean {
  return /\S$/.test(a.data) && /^\S/.test(b.data) && breaksBetween(a, b);
}

function collectText(root: Node, separate: boolean): CollectedText {
  const nodes: Text[] = [];
  const starts: number[] = [];
  let text = "";

  const walker = document.createTreeWalker(root, SHOW_TEXT);
  for (let node = nextTextNode(walker); node; node = nextTextNode(walker)) {
    if (isInNonRenderedSubtree(node) || node.data.length === 0) continue;
    const previous = nodes[nodes.length - 1];
    if (separate && previous && isSeparated(previous, node)) text += "\n";
    nodes.push(node);
    starts.push(text.length);
    text += node.data;
  }
  return { text, nodes, starts };
}

function nodeAt(starts: number[], index: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function crossesBlock({ nodes, starts }: CollectedText, start: number, end: number): boolean {
  const last = nodeAt(starts, end - 1);
  for (let i = nodeAt(starts, start); i < last; i++) if (isSeparated(nodes[i], nodes[i + 1])) return true;
  return false;
}

function rangeForSpan({ nodes, starts }: CollectedText, start: number, end: number): Range {
  const range = document.createRange();
  const s = nodeAt(starts, start);
  const e = nodeAt(starts, end - 1);
  range.setStart(nodes[s], start - starts[s]);
  range.setEnd(nodes[e], Math.min(end - starts[e], nodes[e].length));
  return range;
}

export function findTextRanges(root: Element | Document, query: string | RegExp): Range[] {
  if (!hasDomWithRange() || !root) return [];

  const collected = collectText(root, query instanceof RegExp);
  const { text } = collected;
  if (text.length === 0) return [];

  const ranges: Range[] = [];

  if (!(query instanceof RegExp)) {
    if (query.length === 0) return [];
    let index = text.indexOf(query);
    while (index !== -1) {
      const end = index + query.length;
      const crosses = crossesBlock(collected, index, end);
      if (!crosses) ranges.push(rangeForSpan(collected, index, end));
      index = text.indexOf(query, crosses ? index + 1 : end);
    }
    return ranges;
  }

  // Sticky `y` wins over `g`; drop it so the scan can walk the whole string.
  const base = query.flags.replace("y", "");
  const re = new RegExp(query.source, base.includes("g") ? base : base + "g");
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const len = match[0].length;
    if (len === 0) {
      re.lastIndex += 1;
      continue;
    }
    const range = rangeForSpan(collected, match.index, match.index + len);
    if (!range.collapsed) ranges.push(range);
  }
  return ranges;
}
