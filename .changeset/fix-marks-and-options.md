---
"@highlighters/core": patch
---

Bug fixes for marks and their options:

- Hiding one mark no longer hides its neighbours, and removing one no longer detaches an overlay that another mark still uses. The last `remove()` also takes the shared SVG definitions with it.
- `update({ renderer })` now switches the renderer instead of being ignored. `highlightAll` started on an empty page moves to the faster renderer as text loads, and survives the page body being replaced.
- `highlightAll` skips excluded elements inside marked ones, and no longer re-measures the page after adding its own SVG definitions.
- Marks with `trigger: "in-view"` now draw on long pages. The page-sized overlay was being watched instead of the mark.
- Content that moves mid-draw no longer flashes bands fully painted, and steep easings no longer run backwards.
- The Custom Highlight API renderer now respects `snap`.
- An empty glow colour uses the ink colour, out-of-range animation thresholds are clamped instead of throwing, and white ink reads modern colour spaces such as `oklch`.
