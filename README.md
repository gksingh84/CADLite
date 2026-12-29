# CAD Lite — Stage 2 Basic 2D CAD Editor

Windows-compatible, browser-based, completely offline 2D engineering CAD editor built with **Vue 3 + TypeScript + Vite + MLightCAD + GNU LibreDWG WASM**.

- **License:** `GPL-3.0-or-later` (Decision 1 — Open Source)
- **Version 1 Format Scope:** **DWG Open + DXF Open/Save** only (Decision 2 — Path 2). Native DWG saving is intentionally disabled; DXF files are never renamed to `.dwg`.
- **Stage 2 Scope:** View, navigate, OSNAP, ORTHO, draw (`LINE`, `POLYLINE`, `CIRCLE`, `ARC`, `RECTANGLE`, `TEXT`, `MTEXT`), modify (`MOVE`, `COPY`, `ROTATE`, `MIRROR`, `SCALE`, `OFFSET`, `TRIM`, `EXTEND`, `DELETE`), edit entity properties, command-based Undo/Redo, coordinate entry (`x,y`, `@dx,dy`, `@dist<angle`), and non-destructive `Save As DXF`.

## Commands

- **Windows 1-click offline launch:** double-click **`start-cad-lite.bat`** (starts local server and opens `http://localhost:4174` automatically).

```powershell
npm install
npm run copy:workers   # copies local mtext & libredwg worker/WASM assets into public/workers/
npm run dev            # local offline dev server (http://localhost:5174)
npm test               # run Vitest unit & DXF round-trip test suite
npm run build          # typecheck + Vite + PWA Service Worker build into dist/
npm run preview        # preview offline production build (http://localhost:4174)
```

## Documentation

- [Stage 0 Technical Feasibility & Architecture Report](docs/STAGE_0_FEASIBILITY_REPORT.md)
- [Known Issues Register](docs/KNOWN_ISSUES.md)
- [Third-Party Notices](THIRD_PARTY_NOTICES.md)
- [Changelog](CHANGELOG.md)
- [Stage 0 Proof of Concept (preserved reference)](poc/README.md)
