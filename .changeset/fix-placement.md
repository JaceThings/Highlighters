---
"@highlighters/core": patch
---

Bug fixes for where marks land:

- Bands fit the text instead of the boxes around it, so a short paragraph inside a `<div>` no longer gets a full-width band. Large headings are painted, and hidden text and SVG titles are not.
- Marks inside a uniformly scaled container line up with the text instead of being drawn at a multiple of its offset and size.
- Marks follow text that changes inside or before them, whether the target is an element, a `Range`, a text query or the live selection. They also follow fonts that finish loading after the mark is drawn.
- Reusing a `Range` after passing it to `highlight()` no longer moves the mark.
- Text search no longer matches across paragraphs, list items or line breaks, so "one" and "two" in neighbouring items are not found as "onetwo", and `\b` works between them.
