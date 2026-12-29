# CAD Lite — Stage 0 Proof of Concept

> **Evaluation Only:** This prototype includes `@mlightcad/libredwg-converter` (`GPL-3.0`) strictly behind an isolated Web Worker adapter for Stage 0 testing. **Do not distribute** a closed-source build containing `libredwg-*` packages.

## Quick Start

```powershell
cd poc
npm install
npm run dev
```

Open the local URL printed by Vite (default `http://localhost:5173`).

## What to Test

1. **Load Sample DXF** — loads the embedded offline `sample-rcc-footing-F1.dxf` (`AC1015`, mm, 6 layers, footing `F1`, column `C1`, grid lines, rebar circles, text) and displays its geometry.
2. **Open DXF / DWG** — load any local `.dxf` or `.dwg` file from disk (stays 100% local in the browser).
3. **Modify First Line (+250, +150)** — shifts the first `LINE` entity in model space by `(+250, +150)` drawing units and refreshes the WebGL scene.
4. **Export Modified DXF** — serializes the modified `AcDbDatabase` via native MIT `AcDbDatabase.dxfOut()` and downloads a new `*-modified.dxf` file (never overwrites the original).
5. **Save DWG (Unavailable)** — intentionally disabled; check the right-hand **Native DWG Writer Routes** panel for the honest probe results.

## Headless DXF Round-Trip Check

```powershell
node poc/scripts/dxf-roundtrip-check.mjs
```

Outputs `test-output/sample-rcc-footing-F1-modified.dxf` and verifies units (`INSUNITS=4`), layers, entity count, and updated line coordinates by re-parsing into a fresh `AcDbDatabase`.

## Production Build Check

```powershell
npm run build --prefix poc
```
