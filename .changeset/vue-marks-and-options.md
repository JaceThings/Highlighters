---
"@highlighters/vue": patch
---

Marks disappear while a kept-alive component is inactive and return when it is activated again. Options removed between renders go back to their defaults, elements with a `value` property work as targets, and a mark is no longer set up twice on mount.
