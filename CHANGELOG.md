# Changelog

All notable changes to CAD Lite are documented in this file.

## [0.2.0-stage2] - 2026-12-29

### Fixed
- **Unresponsive single-click selection (taking 2–3 attempts):** MLightCAD's `ACDB_PICKBOX_DEFAULT` is only `3px` (`selectionBoxSize = 1.5px` half-width!). Synchronized `view.selectionBoxSize = 10` and `PICKBOX = 20` on document open and view binding to match our `20px × 20px` visual pickbox square, making single-click selection instant and accurate on the first attempt.
- **`ESC` now clears the current selection:** pressing `Escape` closes autocomplete, cancels any active command/mode, and clears the active entity selection (`engine.clearSelection()`).
- **Light blue-grey UI chrome theme:** switched the top bars (menu bar, toolbar, Draw/Modify/Dim strip, drawing tabs), side panels (Layers/Blocks, Properties/Drawing Info), and bottom dock (layout tabs, command bar, status bar) to a clean very light blue-grey palette (`#e2ecf6` / `#f1f6fb` / `#ffffff`, `#0f172a` text, `#0284c7` accent) while keeping the drawing canvas dark/black (toggleable to white). Also restored `.layer-swatch` (with dark border for white layers), `.layer-eye`, `.layer-row:hover`, and `.layer-name`.
- **Dimensions (`DIMLINEAR`, `DIMALIGNED`, `DIMANGULAR`, `DIMRADIUS`, `DIMDIAMETER`) not appearing after placement:** `appendEntity(dim)` fired `entityAppended` before `recomputeDimBlock()` created the `*D` block, leaving an empty scene entry that `addEntity([dim])` skipped. Added `ensureDimArrowResources(db)` (`new AcDbDataGenerator(db).createArrowBlock()`) and switched all 5 dimension creators (plus `MLEADER` and `ARROW`) to `syncEntityUpdateToView` so MLightCAD drops the empty convert claim and immediately renders the full dimension block with arrowheads and text.
- **Improved live mid-command preview visibility:** upgraded dotted previews to `'3 4'` at `2.2px` width, preserved solid strokes for arrowheads/dimension bars/landings, added auto-contrast colors on white background, synced previews on mid-command zoom/pan via `viewTick`, and rendered true live previews for `ARC`, `ARROW`, `DIMALIGNED`, `DIMLINEAR` (`H`/`V`), and `DIMANGULAR`.
- **Larger cursor selection pickbox (`20px × 20px`):** doubled `.pickbox-square` from `10px` to `20px` (`2px` solid white border) and matched the engine pick radius (`view.pick(world, 20)`) for easier entity selection.
- **Blank screen when hiding/minimizing the left Layers & Blocks panel:** `.workspace` used `display: grid` with `grid-template-columns: 0 1fr 305px` while the panel used `v-show` (`display: none`). Hiding the left panel caused CSS Grid to shift `<main class="viewport">` into the `0px` first column, collapsing the drawing canvas. Switched `.workspace` to `display: flex` with fixed side-panel widths (`245px` / `305px`) and `flex: 1 1 0` on `.viewport`, plus `requestAnimationFrame` + `60 ms` resize notifications so both panels collapse smoothly and the drawing expands cleanly.
- **Opened drawings disappearing after page refresh (especially `.dwg` files & new blank drawings):** MLightCAD's `AcDbWorkerManager` transfers ownership of the input `ArrayBuffer` (`worker.postMessage(msg, [input])`) to the Web Worker, detaching `buffer` before `recoverySvc.saveSnapshot()` ran. Cloned `snapshotCopy = buffer.slice(0)` *before* `engine.openFile()`, saved snapshots immediately for new blank drawings too, added `pagehide` flush + `400 ms` debounce, bumped the IndexedDB snapshot cap to `50 MB`, added explicit warnings on snapshot failure, and showed a loading indicator during restore.
- **Faint/nearly hidden crosshair cursor lines:** changed `.crosshair-x` and `.crosshair-y` from 55% translucent `rgba(230, 237, 245, 0.55)` at `z-index: 4` (below overlays) to full-viewport solid white `#ffffff` at `z-index: 12` (and solid `#000000` on white background) with rounded pixel coordinates and raised `.pickbox-square` (`z-index: 13`, `#ffffff` border).
- **Infinite zoom / disappearing drawing when scrolling during active commands:** MLightCAD's `AcTrBaseView.zoomTo(box, margin)` treats `margin` as a multiplier (`fitWidth = Math.max(size.x * margin, Number.EPSILON)`). Passing `0` collapsed the fit box to `Number.EPSILON` (`~2.2e-16`), exploding the camera zoom in `zoomAtPoint`, `zoomByFactor`, and `panByScreenDelta`. Extracted pure tested math into `src/modules/cad-engine/viewport-math.ts` using `margin = 1` (exact fit) and `margin = 1.05` for `zoomWindow` (previously `0.05`), aligned dimensions with `view.width`/`view.height`, added `deltaY === 0` guard in `onOverlayWheel`, and added `tests/viewport-math.test.ts`.

### Added
- **`STRETCH` (`S` / `STR`) Command (including `HATCH` boundaries!):** drag a green crossing window around the vertices/edges to move, pick base point, then pick destination point (or type `@dx,dy` / hold `Shift` for straight H/V stretch) with live stretched ghost preview. Stretches `LINE`, `POLYLINE`/`RECTANGLE`, **`HATCH`** (both `AcGeLoop2d` line edges and imported `AcGePolyline2d` loops), `CIRCLE`, `ARC`, `TEXT`, `MTEXT`, `INSERT`, `DIMENSION` (regenerating `*D` block), and `MLEADER`/`ARROW` in one atomic Undo/Redo operation.
- **Tests:** `tests/stretch-and-hatch.test.ts` (18/18 test files, 41/41 tests).
- **Draggable & 4-Edge Dockable MLightCAD Viewer Toolbar (`src/modules/cad-engine/toolbar-dock.ts`):** added a drag grip (`⋮⋮`) and quick `L / R / T / B` dock buttons onto MLightCAD's built-in floating viewer toolbar so it can be dragged freely anywhere on the canvas, snapped vertically to the **Left** or **Right** edge (clear of the side-panel toggle buttons), or snapped horizontally along the **Top** or **Bottom** edge of the drawing area. Placement and visibility persist across page refreshes in `localStorage` and can also be switched from **Settings → Viewer Toolbar**.
- **`HATCH` (`H` / `BH` / `BHATCH`) Command:** fills any closed `Rectangle`, `Polyline`, `Circle`, or picked polygon loop (`Points` mode, `Enter`/`C` to finish) with native `AcDbHatch` entities supporting the 10 most common engineering patterns (`ANSI31`, `ANSI32`, `ANSI37`, `AR-CONC`, `SOLID`, `BRICK`, `NET`, `ANGLE`, `GRAVEL`, `DASH`). Includes a compact live Hatch Options bar (**Pattern**, **Scale**, **Color**, **Object / Points** mode) plus editable **Pattern**, **Scale**, **Angle °**, and **Color** inside the right-hand **Properties** panel with full Undo/Redo.
- **Dimension text placed above the dimension line (`DIMTAD = 1`, `DIMTIH = 0`, `DIMTOH = 0`):** updated `CADLITE_DIM` (including existing records), per-dimension `DSTYLE` overrides (`77`, `73`, `74`, `271`, `78`), and anonymous block MText post-cleanup so text always sits cleanly **over** the dimension line with zero unwanted trailing decimal zeros.
- **Tests:** `tests/hatch-and-dim-above.test.ts` (17/17 test files, 39/39 tests).
- **Default mm Dimension Formatting (no decimals on integers, max 2 decimals):** configured `DIMDEC = 2` and `DIMZIN = 8` on `CADLITE_DIM` and via per-dimension `DSTYLE` overrides (`271`, `78`) on every newly created dimension (`1000` → `1000`, `1000.50` → `1000.5`, `1000.456` → `1000.46`). Blank drawings default to `mm` (`$INSUNITS = 4`).
- **`Ctrl + Click` Multi-Selection:** hold `Ctrl` (or `Cmd`) while clicking entities in Select mode to add/remove individual items from the active selection without clearing the rest. Pressing `Esc` clears all selected items.
- **Text Style Selector in Properties (`TEXT`, `MTEXT`, `MLEADER`):** choose `Standard`, `SIMPLEX`, `ROMANC`, `ROMANS`, `COMPLEX`, `Times New Roman`, `S3`, `TXT`, `ISOCP`, `ARIAL`, `CALIBRI`, or any style defined in the drawing. Missing styles are created automatically in `db.tables.textStyleTable` and mapped to locally bundled offline fonts in `public/cad-data/fonts.json` (reversible via Undo/Redo; also copied by `MATCHPROP`).
- **Tests:** `tests/dim-format-and-textstyle.test.ts` (16/16 test files, 37/37 tests).
- **`ARROW` (`AR`) Command:** draw standalone native arrows (`AcDbMLeader` with `NoneContent`, straight shaft, no dogleg, Shift H/V support, live arrowhead preview) and resize **Arrow Size** anytime from the **Properties** box.
- **Temporary Straight H/V Mode (`Shift`):** hold `Shift` while drawing `LINE` (and `POLYLINE`, `MOVE`, `COPY`, `MIRROR`, Hold-Drag) to snap both the live preview and placed point strictly horizontal or vertical without toggling `F8` Ortho permanently. The status bar chip highlights as `ORTHO (SHIFT)` while held.
- **`MATCHPROP` (`MA` / `MATCH`) Command:** click a source object (or pre-select one) and click one or more destination objects to copy layer, color, linetype, lineweight, plus text height (`TEXT`/`MTEXT`/`MLEADER`) and dimension/arrow scale overrides (`DIMENSION`/`MLEADER`), with full Undo/Redo.
- **AutoCAD-style MultiLeader Annotation (`MLEADER` / `MLD` / `LEADER` / `LE`):** click arrow head → click landing shoulder (with live preview) → type callout note → optional text height (Enter auto-scales from leader length). Creates native `AcDbMLeader` entities with arrowhead, straight leader, dogleg landing, and MText.
- **Arrow Scale / Size & Text Height in Properties Box:**
  - **`DIMENSION` entities** (Linear, Aligned, Angular, Radius, Diameter): editable **Arrow Size (`dimasz`)**, **Dim Scale (`dimscale`)**, **Text Height (`dimtxt`)**, and **Text Override** stored via native `ACAD`/`DSTYLE` XData overrides (`acdbReadDimStyleOverrides` / `acdbWriteDimStyleOverrides`) with automatic `recomputeDimBlock()` redraw and Undo/Redo.
  - **`MLEADER` entities:** editable **Content**, **Text Height**, and **Arrow Size**.
  - **`TEXT` / `MTEXT` entities:** **Text Height** clearly labeled and editable.
- **Tests:** `tests/matchprop-mleader-props.test.ts` (14/14 test files, 33/33 tests).
- **Layer Color, Line Type & Line Weight Editing (per-layer & Apply to All Layers):** click any layer swatch/name in the left **Layers** panel to edit its Color, Line Type (`Continuous`, `DASHED`, `DASHDOT`, `CENTER`, `HIDDEN`, `DOT`, `PHANTOM`, plus any linetype in the drawing), and Line Weight (`Default`, `0.00 mm`–`2.11 mm`). Click **All** (or **Layers → Change Style for All Layers…**) to apply Color, Line Type, and/or Line Weight across every layer in one click. Missing standard linetypes are registered automatically in `db.tables.linetypeTable` (`ensureLinetypeExists`).
- **Upgraded `ROTATE` (`RO`) Command:** now supports both pre-selected objects and pick-first object selection when nothing is selected, followed by base point, live rotated ghost preview, and either mouse-click angle or typed degrees in the command line.
- **`FILLET` (`F`) Command:** fillets corners between two `LINE` entities with configurable radius (`R` or type a numeric value; `0` creates a sharp corner, `> 0` trims/extends both lines and inserts a tangent `AcDbArc`). Fully reversible via Undo/Redo.
- **Native Dimension Commands (`Dim` strip, `Annotate` menu, and command shortcuts):** creates real MLightCAD dimension entities with regenerated `*D` anonymous blocks (`recomputeDimBlock()`), proportional `CADLITE_DIM` style sizing when needed, live previews, and Undo/Redo:
  - **Linear** (`DIMLINEAR`, `DLI`, `DIMLIN`, `LINEAR`) with auto horizontal/vertical detection and optional `H`/`V` override (`AcDbRotatedDimension`).
  - **Aligned** (`DIMALIGNED`, `DAL`, `ALIGNED`) (`AcDbAlignedDimension`).
  - **Angular** (`DIMANGULAR`, `DAN`, `ANGULAR`) 3-point angle (`AcDb3PointAngularDimension`).
  - **Radius** (`DIMRADIUS`, `DRA`, `RADIUS`) on `CIRCLE`/`ARC` (`AcDbRadialDimension`).
  - **Diameter** (`DIMDIAMETER`, `DDI`, `DIAMETER`) on `CIRCLE`/`ARC` (`AcDbDiametricDimension`).
- **Tests:** `tests/fillet-dimensions-layers.test.ts` (13/13 test files, 30/30 tests).
- **AutoCAD-style Command Shortcuts & Live Autocomplete (`src/modules/command-catalog/`):** start typing anywhere on the canvas to focus the command line and display ranked command suggestions (exact alias → prefix → substring/description) with `↑`/`↓`, `Tab`, `Enter`, and click support, automatically suppressed for numeric/coordinate input (`x,y`, `@dx,dy`).
- **Collapsible side panels:** hide/unhide toggles for left **Layers & Blocks** (`Ctrl+2`) and right **Properties & Drawing Info** (`Ctrl+1`) via toolbar buttons and viewport edge tabs.
- **`PURGE` (`PU`) command:** iteratively removes unused user blocks and unused layers (never removes `0`, `Defpoints`, or any layer/block still referenced). Accessible from **File → Purge Unused…**, **Layers → Purge**, left sidebar **Purge** buttons, and command line.
- **Horizontal & Vertical `XLINE` (`XLine H`, `XLine V`, `XL H`, `XL V`, `XLH`, `XLV`):** creates native `AcDbXline` infinite construction lines with live full-screen dotted preview, OSNAP support, coordinate entry, and Undo/Redo.
- **Block Editor (`BEDIT` / `BCLOSE`):** left sidebar **Layers | Blocks** tab switcher listing user blocks with entity & reference counts, **`Edit Block "<name>"`** button in Properties when an `INSERT` is selected, active amber Block Editor banner with **Close Block Editor** (refreshes all references via `db.regen()`), and all draw/modify/delete/property-edit/undo-redo tools scoped to the active block definition.
- **Tests:** `tests/purge-xline-blocks.test.ts` (10/10 test files, 19/19 tests).
- **Stage 2 Basic 2D CAD Editor** operating on the common `AcDbDatabase` model via `src/modules/cad-engine/entity-ops.ts` and `src/modules/editor-commands/index.ts`.
- **Drawing commands:** `LINE` (`L`), `POLYLINE` (`PL`, with `C` close), `CIRCLE` (`C`), `ARC` (`A`, 3-point), `RECTANGLE` (`REC`), `TEXT` (`T`), `MTEXT` (`MT`). Supports mouse clicks with **OSNAP** + **ORTHO (`F8`)**, absolute `x,y`, relative `@dx,dy`, polar `@dist<angle`, and live dashed SVG previews.
- **Modification commands:** `MOVE` (`M`), `COPY` (`CO`), `ROTATE` (`RO`), `MIRROR` (`MI`), `SCALE` (`SC`), `OFFSET` (`O`), `TRIM` (`TR`), `EXTEND` (`EX`), `DELETE` (`DEL`).
- **Properties Editing:** live editable form in right Properties panel displaying only fields relevant to the selected entity (`Layer`, `Colour`, `Line Type`, `Lineweight`, `LINE` endpoints, `CIRCLE` center/radius, `ARC` center/radius/angles, `TEXT`/`MTEXT` content/height/position), reversible via Undo/Redo.
- **Command-based Undo/Redo (`Ctrl+Z` / `Ctrl+Y`):** reversible per-document history stack (no full-drawing copies per edit).
- **Editing Safety:** `File → New Blank DXF (mm)`, unsaved `*` indicator on tabs, close confirmation dialog for unsaved tabs, `beforeunload` warning, non-destructive `Save As DXF` (`Ctrl+S`).
- **Tests:** `tests/geometry-ops-stage2.test.ts` and `tests/editor-engine-stage2.test.ts` (8/8 test files, 16/16 tests passing).

## [0.1.0-stage1] - 2026-12-28

### Fixed
- **Missing `TEXT`/`MTEXT` glyphs when opening AutoCAD `.dwg`/`.dxf` files:** bundled open-source offline fonts (`DejaVuSans.ttf`, `DejaVuSansMono.ttf` via `dejavu-fonts-ttf`) into `public/cad-data/fonts/`, populated `public/cad-data/fonts.json` with common AutoCAD SHX/TTF aliases (`simplex`, `romans`, `txt`, `isocp`, `simsun`, `amgdt`, `gdt`, `arial`, `calibri`, `standard`, etc.), configured `FontManager.instance` default/symbol chains and font mapping, preloaded both local faces at startup, and surfaced unmapped fonts in the Warnings Log.

### Added
- **Object Snap (`OSNAP`) module (`src/modules/osnap/`):** backed natively by MLightCAD's spatial-index `AcEdOsnapResolver` + `AcApSettingManager.osnapModes` (`EndPoint`, `MidPoint`, `Center`, `Quadrant`, `Intersection`, `Insertion`, `Node`, `Perpendicular`, `Tangent`, `Nearest`).
  - Live AutoCAD-style SVG snap markers & label badges on hover, snapped WCS coordinate readout (`[END]`, `[MID]`, `[CEN]`, etc.), exact snapped picking + rubber-band line in **Measure** mode.
  - Status-bar OSNAP mode popover (individual checkboxes, Select All, Clear All, Aperture slider 6–40 px), **`F3`** shortcut, **Settings → Configure OSNAP Modes…**, and `OSNAP` / `OS` / `OSNAP ON` / `OSNAP OFF` command-line commands.
  - Unit tests in `tests/osnap.test.ts`.
- One-click Windows offline launcher (`start-cad-lite.bat`) and Stage 1 test checklist (`docs/STAGE_1_TEST_CHECKLIST.md`).
- Stage 1 Offline CAD Viewer scaffolded at workspace root (`src/ui/`, `src/shared/`, `src/modules/` across 20 independent modules) with zero `@mlightcad/*` imports in UI components.
- Full engineering CAD interface: top menu bar (File, Edit, View, Draw, Modify, Annotate, Layers, Measure, Settings, Help), main toolbar, multi-drawing tab bar, left Layer Manager panel (colour, visibility toggle, lock status), right Properties & Drawing Info panel, bottom Command Line & status bar (WCS coords, OSNAP, ORTHO, GRID, Units, Model/Layout, Offline SW status).
- File opening: Open DWG (LibreDWG Web Worker), Open DXF (native MIT), drag & drop, File System Access API with fallback `<input type="file">`, IndexedDB recent files & local recovery snapshots.
- Non-destructive `Save As DXF` via native MIT `AcDbDatabase.dxfOut()` with `KI-010` unsupported-entity drop warning (original never overwritten; DXF never renamed to `.dwg`; DWG Save honestly disabled per V1 Path 2).
- Navigation: mouse-wheel zoom, middle-mouse pan, Zoom In/Out/Extents/Window, Reset View, Fullscreen, Grid & Crosshair toggles.
- Selection & inspection: native single, multiple, window, and crossing selection with highlighting; Properties inspector for `LINE`, `LWPOLYLINE`, `CIRCLE`, `ARC`, `ELLIPSE`, `SPLINE`, `TEXT`, `MTEXT`, `HATCH`, `BLOCK`/`INSERT`, `DIMENSION`.
- Offline hardening: `vite-plugin-pwa` Service Worker precaching, strict zero-CDN Content-Security-Policy, local `/cad-data/fonts.json` and `/workers/*`.
- `manualChunks` splitting (`vendor-vue`, `vendor-three`, `cad-mlightcad`, `dwg-libredwg`).
- Vitest automated test suite (5 test files, 7 passing tests covering all 12 DXF entity types, `KI-010`, file safety, DWG writer contract, measurement, and bounded undo/redo).
- Documentation: `README.md`, `THIRD_PARTY_NOTICES.md`, `docs/KNOWN_ISSUES.md`.

## [0.0.1-stage0] - 2026-12-28

### Added
- Stage 0 Technical Feasibility & Architecture Report (`docs/STAGE_0_FEASIBILITY_REPORT.md`).
- Stage 0 Proof of Concept (`poc/`) using Vue 3 + TypeScript + Vite + MLightCAD (`@mlightcad/cad-simple-viewer@1.9.0`, `@mlightcad/data-model@1.16.31`, `@mlightcad/three-renderer@1.9.0`).
- Adapter interfaces (`CadEngineAdapter`, `DwgReaderAdapter`, `DwgWriterAdapter`, `DxfWriterAdapter`) keeping UI completely decoupled from `@mlightcad/*` internals.
- Native MIT DXF writer adapter wrapping `AcDbDatabase.dxfOut()`.
- Extended DXF round-trip verification script (`poc/scripts/dxf-roundtrip-check.mjs`) covering `LINE`, `LWPOLYLINE`, `ARC`, `CIRCLE`, `TEXT`, `BLOCK`/`INSERT`, `DIMENSION`, layers, `INSUNITS`, and unknown proxy detection (`KI-010`).
- Honest ODA Drawings inWEB stub and LibreDWG runtime write-API probe (`poc/src/adapters/dwg-writer-stubs.ts`).
- Offline worker assets copied locally into `poc/public/workers/` and local font catalog `poc/public/cad-data/fonts.json` (`[]`) overriding MLightCAD's default jsDelivr CDN URL.

### Decisions Recorded
- **Decision 1 (Approved):** Open Source (`GPL-3.0`) for Version 1 (`@mlightcad/libredwg-converter` isolated in Web Worker).
- **Decision 2 (Approved):** Path 2 — Version 1 launches with **DWG Open + DXF Save only**, 100% offline in the browser (no DWG Save button advertised; `DwgWriterAdapter` kept replaceable for future ODA integration).
