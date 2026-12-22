---
"@highlighters/core": patch
---

Faster on large pages. Medians in Chromium:

- Clearing a 1,000-paragraph selection blocked the page for 27.9 s and now takes 4.4 ms.
- Updating a selection on a 2,000-paragraph page drops from 69 ms to about 0.25 ms per frame.
- Mounting 300 marks on the Custom Highlight API drops from 3,330 ms to 146 ms, because marks the browser paints itself are no longer measured.
- Removing `highlightAll` from 500 paragraphs drops from 663 ms to about 12 ms.
- Draw-on over 400 lines drops from 14.4 ms to 6.0 ms per frame, and text search over 2,000 paragraphs from 30 ms to 12.6 ms.
