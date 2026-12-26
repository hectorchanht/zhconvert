---
name: hidden-and-reflow
description: A box with the `hidden` attribute still shows, or the page is wider than a 320px screen. Cause, fix and the rendered check that guards both.
symptoms: empty banner or file card on first load, checkVisibility() true on a [hidden] element, el.hidden = true does nothing, scrollWidth larger than clientWidth at 320px, header button cut off at the right edge
---

# Hidden boxes that show, pages wider than 320px

1. Reproduce: `node test-fixtures/test-layout.mjs`. It renders this tree in Chrome at 320px and names each
   displayed `[hidden]` element and each cut-off control. For a deployed copy:
   `LAYOUT_URL=https://zhconvert.dawnstudio.app node test-fixtures/test-layout.mjs`.
2. Hidden box shows: the browser hides `[hidden]` with a plain `display: none`, so any class that sets
   `display` beats it. `src/style.css` has one `[hidden] { display: none !important; }` for the whole app;
   do not add a rule per class.
3. Page too wide: a flex row that does not wrap is the usual cause. Give it `flex-wrap: wrap` and a `gap`.
   Check the longest label too: the theme button is widest at 「主題：跟系統」.
4. New state worth guarding (a new box, a longer label)? Add a scenario to the test.

Trap: the Vite dev server answers `/api/` with the home page. Ask for `/api/index.html`.
