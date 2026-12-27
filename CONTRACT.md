# Freeform Replica — Web UI Contract

Project root: `/Users/aashrith/Projects/freeform-replica-app/`

## Ownership
- The web-UI engineer owns: `web/index.html`, `web/app.css`, `web/app.js` (may add extra `web/js/*.js` files).
- Do NOT touch `mac/`, `scripts/`, `build.sh`, or the pre-made assets: `web/assets/shapes.js`, `web/assets/brushes.js`, `web/assets/brushes/*.svg`, `web/assets/AppIcon.icns`.

## Runtime
- The page is loaded by a native macOS WKWebView shell via `loadFileURL` on `web/index.html` (file:// origin).
- Relative `<script src="assets/shapes.js">` tags work. `fetch()` may NOT work under file://, so ALL data must arrive via script tags or inline strings. No frameworks, no build step, plain ES2020.

## Pre-loaded global data
- `window.REPLICA_SHAPES = { categories: [ { id, name, shapes: [ { id, name, path, viewBox } ] } ] }`
  — the REAL Apple Freeform library: 15 categories (Geometry, Objects, Animals, Nature, Food, Symbols, Education, Arts, Science, People, Places, Activities, Transportation, Work, Ornaments), 814 shapes, real SVG `path` + computed `viewBox`.
- `window.REPLICA_BRUSHES = { basic, basicRounded, basicSquare, pen, featheredBrush, pencil, crayon, chalk2, dryBrush: "<svg …>" }`
  — the 9 real `CRLBrush_*` SVG brush tips from Freeform.app.

## Native bridge (Swift ⇄ JS)
Expose exactly: `window.ReplicaApp = { run(action, payload) }`. The native menu bar calls
`window.ReplicaApp.run('<action>')`. Implement ALL of:
`newBoard`, `duplicateBoard`, `closeBoard`, `addStickyNote`, `addTextBox`, `openShapeLibrary`,
`closeShapeLibrary`, `toggleDrawing`, `toggleGrid`, `toggleSidebar`, `toggleLightBackground`,
`zoomIn`, `zoomOut`, `zoomActual`, `zoomFit`, `undo`, `redo`, `insertShapeByName` (payload = shape name),
`exportPdf` (must call `window.print()`).

## Visual spec (1:1 with Apple Freeform 5.1)
- Colors: sidebar `#262628`; canvas dark `#1e1e20`, canvas light `#f5f5f7`; dot grid 24px spacing, dots `rgba(255,255,255,0.14)` dark / `rgba(0,0,0,0.14)` light; popovers/pills `#2c2c2e` at ~95% with backdrop blur and `white/12` borders; accent `#5ac8f5` (active tools, selection rings, primary buttons) with dark text `#1c1c1e` on accent fills.
- Font stack: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif`.
- Sidebar (left, 220px, `#262628`): collapse toggle; "New Board" button; section rows All Boards / Recents / Shared / Favorites each with live count badges; below, the board list (title + item count + updated date), active board highlighted; favorite star toggle per board.
- Top toolbar (in-page, ~52px, `#262628`/90 blur): sidebar-toggle icon (only when collapsed), click-to-rename board title, then icon buttons: Sticky Note, Text Box, Shape, Drawing (Drawing toggles drawing mode, active = accent fill), and a light/dark canvas toggle ("Show with Light Background"). Clean line SVG icons, white/85 strokes.
- Canvas: infinite pan (drag empty canvas, or Space+drag, or middle-drag), wheel zoom 20%–350% anchored at cursor, dot-grid background that pans/zooms with content.
- Bottom-left zoom pill: `−` `100%` `+` `Fit` (rounded-full dark pill). Bottom-right pill: dot-grid icon + "Grid" toggle.
- Drawing ribbon (visible only in drawing mode, bottom-center floating pill): Pen / Highlighter / Eraser tool buttons; brush popover listing the 9 real brushes by name (Basic, Basic Rounded, Basic Square, Pen, Feathered Brush, Pencil, Crayon, Chalk2, Dry Brush) each previewed with a sample stroke; width presets Fine/Medium/Bold (wavy-stroke icons); quick color swatches + custom color input; Undo/Redo buttons.
- Brush rendering: draw canvas-2D strokes using `createPattern` from the brush SVG (rasterize the SVG string into an offscreen canvas, tile as pattern, stroke with it; fall back to solid color if rasterization fails). Highlighter = wider, ~0.4 opacity. Eraser deletes items it touches.
- Shape library popover (open via Shape button or `openShapeLibrary`): dark rounded panel ~480×420; search field top; left column = the 15 real categories with counts; right grid = shapes rendered from `REPLICA_SHAPES` (filled `currentColor`, name under each); click inserts the shape at viewport center; search filters across all categories.
- Items: sticky notes (200×190 default; palette Yellow `#fef08a`, Orange `#fed7aa`, Pink `#fbcfe8`, Purple `#ddd6fe`, Blue `#bae6fd`, Green `#bbf7d0`, Gray `#e5e7eb`; double-click edits text; selected shows a color-swatch bar + delete); text boxes (double-click edit); shapes (120×120, fill `rgba(90,200,245,0.22)`, stroke `#5ac8f5`).
- Selection/interaction: click selects (accent ring), drag moves, Delete/Backspace deletes, Escape deselects/double-click edits; Cmd+Z undo, Shift+Cmd+Z redo (item-level history).
- Gallery (no board open): header with collection title + count + "New Board" button; card grid with dot-grid preview thumbnails, title, item count; click opens the board.
- Persistence: `localStorage` key `freeform-replica:boards:v1`, array of boards `{id,title,createdAt,updatedAt,favorite,showGrid,lightBackground,items[]}`; items `{id,type,x,y,width,height,…}` (types: stroke/sticky/text/shape). Survive reload.
- All visible labels in English exactly as Freeform: "Sticky Note", "Text Box", "Shape", "Drawing", "Grid", "Fit", "New Board", "All Boards", "Recents", "Shared", "Favorites", "Sort By", "as Icons", "as List", brush names above.

## Deliverables
`web/index.html`, `web/app.css`, `web/app.js`. Syntax-check JS with `node --check web/app.js` before finishing.