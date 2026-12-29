# Stage 1 — Offline CAD Viewer Test Checklist

Run **`start-cad-lite.bat`** (or `npm run preview` → `http://localhost:4174`) and check each item before approving **Stage 2**:

## 1. File Opening & Multi-Tab Management
- [ ] Click **Sample DXF** — loads `rcc-footing-F1-all-entities.dxf` with progress bar and zero errors.
- [ ] Open a local **`.dxf`** file via **Open** button (`Ctrl+O`) and via **drag & drop**.
- [ ] Open a real local **`.dwg`** file via LibreDWG Web Worker without freezing the UI.
- [ ] Switch between 2+ open drawing tabs and close one tab cleanly.
- [ ] Verify **Recent Files** appears in **Drawing Info** and click a cached file to reopen it offline.

## 2. Rendering Accuracy (All 12 Required Entity Types)
- [ ] `LINE`
- [ ] `LWPOLYLINE`
- [ ] `CIRCLE`
- [ ] `ARC`
- [ ] `ELLIPSE`
- [ ] `SPLINE`
- [ ] `TEXT`
- [ ] `MTEXT`
- [ ] `DIMENSION`
- [ ] `HATCH`
- [ ] `BLOCK` definition (`REBAR_MARK`)
- [ ] `INSERT` block references

## 3. Navigation
- [ ] Mouse-wheel zoom (preserves aspect ratio & coordinates).
- [ ] Middle-mouse drag pan + **Pan** toolbar mode.
- [ ] **Zoom In**, **Zoom Out**, **Zoom Extents** (`ZE`), **Zoom Window**, **Reset View**, **Fullscreen**.
- [ ] Toggle **Grid** and **Crosshair** overlays.

## 4. Layers, Selection & Properties
- [ ] Left **Layers** panel shows layer name, colour swatch, visibility, and lock status.
- [ ] Show/hide layers updates the drawing canvas live.
- [ ] Single click, multi-select, window (L→R), and crossing (R→L) selection highlight entities.
- [ ] Right **Properties** panel shows Entity type, Layer, Colour, Line type, Lineweight, Coordinates, Length, Radius, Area, Text content, and Dimension measurement.
- [ ] **Drawing Info** shows Filename, Format, Entity count, Units, Extents, Layers, Blocks, and flags **`CUSTOM_STRUCT_PROXY`** as unsupported.

## 5. Offline Operation & Safety Rules
- [ ] DevTools **Network** tab shows **zero** requests outside `http://localhost:4174`.
- [ ] Reload with DevTools **Offline** enabled — app still loads via Service Worker (`Offline Ready (SW)`).
- [ ] **Save As DXF** downloads `*-export.dxf` (never overwrites original) and shows the `KI-010` warning on `rcc-footing-F1-all-entities.dxf`.
- [ ] **Save As DWG** is honestly disabled (never renamed from DXF).
- [ ] Open the exported DXF in AutoCAD, BricsCAD, or QCAD to verify independent compatibility (`KI-004`).
