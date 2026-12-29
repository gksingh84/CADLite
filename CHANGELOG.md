# Changelog

All notable changes to CAD Lite are documented in this file.

## [0.2.0-stage2] - 2026-12-29

### Added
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
