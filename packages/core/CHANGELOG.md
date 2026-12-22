# @highlighters/core

## 2.1.2

### Patch Changes

- f995d69: Faster on large pages. Medians in Chromium:

  - Clearing a 1,000-paragraph selection blocked the page for 27.9 s and now takes 4.4 ms.
  - Updating a selection on a 2,000-paragraph page drops from 69 ms to about 0.25 ms per frame.
  - Mounting 300 marks on the Custom Highlight API drops from 3,330 ms to 146 ms, because marks the browser paints itself are no longer measured.
  - Removing `highlightAll` from 500 paragraphs drops from 663 ms to about 12 ms.
  - Draw-on over 400 lines drops from 14.4 ms to 6.0 ms per frame, and text search over 2,000 paragraphs from 30 ms to 12.6 ms.

- f995d69: Bug fixes for marks and their options:

  - Hiding one mark no longer hides its neighbours, and removing one no longer detaches an overlay that another mark still uses. The last `remove()` also takes the shared SVG definitions with it.
  - `update({ renderer })` now switches the renderer instead of being ignored. `highlightAll` started on an empty page moves to the faster renderer as text loads, and survives the page body being replaced.
  - `highlightAll` skips excluded elements inside marked ones, and no longer re-measures the page after adding its own SVG definitions.
  - Marks with `trigger: "in-view"` now draw on long pages. The page-sized overlay was being watched instead of the mark.
  - Content that moves mid-draw no longer flashes bands fully painted, and steep easings no longer run backwards.
  - The Custom Highlight API renderer now respects `snap`.
  - An empty glow colour uses the ink colour, out-of-range animation thresholds are clamped instead of throwing, and white ink reads modern colour spaces such as `oklch`.

- f995d69: Bug fixes for where marks land:

  - Bands fit the text instead of the boxes around it, so a short paragraph inside a `<div>` no longer gets a full-width band. Large headings are painted, and hidden text and SVG titles are not.
  - Marks inside a uniformly scaled container line up with the text instead of being drawn at a multiple of its offset and size.
  - Marks follow text that changes inside or before them, whether the target is an element, a `Range`, a text query or the live selection. They also follow fonts that finish loading after the mark is drawn.
  - Reusing a `Range` after passing it to `highlight()` no longer moves the mark.
  - Text search no longer matches across paragraphs, list items or line breaks, so "one" and "two" in neighbouring items are not found as "onetwo", and `\b` works between them.

- f995d69: Bug fixes for `highlightSelection`:

  - The live selection has its own overlay, so clearing it no longer fades static marks, and it is reattached if the page replaces its container.
  - The clear fade finishes when the caret moves during it, instead of leaving the old mark painted.
  - Selections in a second article, or outside any article, no longer paint full-width bands.
  - Shading runs the right way when one end of the selection contains the other.
  - Word snapping stays on the selected line and handles punctuation, combining marks and rare CJK characters.

## 2.1.1

### Patch Changes

- 8e2bd43: `highlightSelection` now keeps one instance per document: calling it again removes the previous one instead of stacking a second listener and escape layer. Sites that re-run their setup on every client-side navigation (Astro's `astro:page-load`, Turbo, etc.) were painting every selection once per visited page, which read as the mark getting darker with each navigation.

## 2.1.0

### Minor Changes

- 9c85485: Drop the per-mark noise mask. It resolved to fully opaque alpha in every engine, so it never changed the look, yet Firefox re-rasterized it in software on every paint and zoom. Removes `buildNoiseTile`, `buildNoiseTileDataUrl`, the `NoiseTile` and `MaskOffset` types, and `MarkGeometry.noiseTile` / `maskOffset`.

### Patch Changes

- 9c85485: Bug fixes found while profiling:

  - Lines that share a top edge (table cells, columns, flex rows) now each get their own band; previously they collided on one seed and only the first was painted.
  - `highlightAll` no longer re-measures the page in response to its own overlay insertions, so mounting is one layout pass instead of two.
  - `highlightSelection` in vivid mode now moves the blend escape layer along with the overlay when the selection jumps to a different positioned ancestor, instead of leaving stale bands under the old one.
  - Named easing lookup no longer resolves prototype keys such as `constructor`, and a `null` color from JS callers falls back to the palette instead of throwing.

- 9c85485: Internal cleanup with no API change. The SVG and CSS renderers now share one band reconciliation loop, text search indexes text nodes by cumulative offset instead of allocating a slot per character, and dead environment guards were removed. Core bundle shrinks by about 1 kB brotli.
- 9c85485: `fadeOnClear` now fades the bands wherever they are painted. When the ink plan puts the bands in a blend escape layer beside the overlay container (vivid mode, or a backdrop that needs a different blend), the fade used to target only the container, so the visible highlight vanished instantly. Renderers now expose the active escape layer as `layer`, and the clear fade transitions both elements.
- 9c85485: Skip the SVG edge filter in Firefox once devicePixelRatio passes 2 (zooming on a retina display). Gecko rasterizes SVG filters in software at device resolution, which made zoomed highlighting crawl; marks keep their clip shape and pool gradient and only lose the frayed edge while zoomed.

## 2.0.0

### Major Changes

- 643fb25: Remove the `shape` option and the `ShapeType` type. Both were undocumented aliases for `markType` and `MarkType`; `mergeOptions` already resolved `shape` into `markType` and deleted it, so the alias only ever added a second word for one concept. Callers passing `shape` should pass `markType`, and anyone importing `ShapeType` should import `MarkType`.

  Trim the render and measure hot paths. `highlight()` no longer computes an anchor before measuring, so each range's rects are read in a single layout pass instead of two; `rangesToLineRects` takes the anchor as optional and falls back to the `columnBounds` the caller already supplies. Style writes now go through a per-element cache, so a re-render that resolves to the same declaration skips the DOM write. The clip-path builder walks edge vertices directly instead of materialising two intermediate arrays per frame, and `buildMarkGeometry` shifts edges into mark space in place.

  Style writes also moved from a camelCase index behind a type assertion to `el.style.setProperty()` with real CSS property names, and `mergeRectsByLine` now returns real `DOMRect` instances instead of object literals shaped like one.

  `findSelectionAnchor` now skips a positioned ancestor that is not an `HTMLElement` rather than returning it as one. This is only reachable through a positioned SVG ancestor, where the previous result could not host an overlay anyway.

## 1.2.0

### Minor Changes

- 506b8b5: Add a `vivid` option for keeping the ink visible on dark or saturated surfaces, where the default `multiply` optic (`backdrop x ink`) drives a colour toward black and the band disappears. When set, the ink composites on a private escape layer against the page instead of sinking under the shared multiply container. Reuses the existing dark-surface escape path; wins over `blendMode`; keeps the ink's own blend for self-overlaps (a mark crossing itself still darkens); no effect on the flat Tier C (Custom Highlight API) path.

  - `true`: a translucent colour wash (`normal` blend). Deterministic and SSR-safe (no backdrop detection), but the band sits over the text, so light text on a dark surface is muted; pair it with a saturated ink.
  - `"screen"`: composite the band with `screen`. On a dark surface this mirrors `multiply` on light paper: a bright band that keeps light text legible. It washes out on light surfaces.

  Default `false`, so behaviour is unchanged for existing callers.

## 1.1.2

### Patch Changes

- e62c4e6: The live selection marker now honors `data-highlight-exclude`. Because the marker paints by range geometry, which covers `user-select: none` text too, a select-all (Cmd+A) previously banded over opted-out subtrees. Such subtrees are now carved out of the painted ranges, while the runs around them keep their exact geometry.

## 1.1.1

### Patch Changes

- d287778: Hit the noise-tile cache on ink-knob drags. `buildNoiseTileDataUrl` now quantizes `streakiness`, `feathering`, and `dryout` into 0.02 buckets before both the cache key and the SVG (so they always agree), and a cache hit re-promotes its entry to most-recent, so a continuous drag reuses hot tiles instead of rebuilding the SVG every frame. Knob values not aligned to 0.02 snap to the nearest bucket; `seed` and tile size are untouched.

  Also: static-mark `update()` now caches its layout measurement and re-measures only on viewport reflow, range re-collection, or a `snap` change, so option-only updates force no reflow. Performance only, no API change.

## 1.1.0

### Minor Changes

- 079a254: Keep near-white ink visible. A near-white highlight previously vanished under the default `multiply` blend (multiply with white is a no-op); it now adapts to the backdrop behind the mark: a bright wash on dark backgrounds (its own isolated `normal`-blend layer) and a soft off-white on light ones. Saturated colours and any explicit `blendMode` are unchanged.

  Also: export `findSelectionAnchor`, keep live-selection marks aligned on viewport reflow, and guard the renderer against a null overlay container (speed sampling before mount, and the clear-fade timer after teardown).

## 1.0.0

### Major Changes

- Initial public release.
