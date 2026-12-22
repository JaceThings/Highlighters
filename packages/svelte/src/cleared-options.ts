import { DEFAULT_OPTIONS } from "@highlighters/core";
import type { HighlightOptions } from "@highlighters/core";

const GROUPS = new Set(["tip", "ink", "speed", "edge", "paper", "glow", "animation"]);

const blank = (group: object): object =>
  Object.fromEntries(Object.keys(group).map((key) => [key, undefined]));

// handle.update() merges, so options dropped since the last render have to be reset by name.
export function clearedOptions(options: HighlightOptions = {}): HighlightOptions {
  const cleared: HighlightOptions = Object.fromEntries(
    Object.entries(options).map(([key, value]) => [key, value && GROUPS.has(key) ? blank(value) : undefined]),
  );
  if (options.markType) cleared.markType = DEFAULT_OPTIONS.markType;
  return cleared;
}
