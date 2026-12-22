---
"@highlighters/core": patch
---

Bug fixes for `highlightSelection`:

- The live selection has its own overlay, so clearing it no longer fades static marks, and it is reattached if the page replaces its container.
- The clear fade finishes when the caret moves during it, instead of leaving the old mark painted.
- Selections in a second article, or outside any article, no longer paint full-width bands.
- Shading runs the right way when one end of the selection contains the other.
- Word snapping stays on the selected line and handles punctuation, combining marks and rare CJK characters.
