# Known Issues Register

| ID | Issue / Limitation | Severity | Status | Mitigation |
| --- | --- | --- | --- | --- |
| `KI-001` | Native DWG saving unavailable in V1 (Path 2 approved: DWG Open + DXF Save only) | Critical (Deferred) | Open | `UnavailableDwgWriterAdapter` honestly disables DWG Save; never renames `.dxf` to `.dwg`. Future ODA integration seam ready. |
| `KI-002` | `@mlightcad/libredwg-converter` & `libredwg-web` are GPL-3.0 | Info (Resolved by Decision 1) | Approved V1 | Project licensed `GPL-3.0-or-later`; Web Worker isolated behind replaceable `DwgReaderAdapter`. |
| `KI-003` | Vite emits duplicate `libredwg-web.wasm` into `dist/assets/` | Low | **Resolved** | Confirmed eliminated in Stage 1 build — `dist/sw.js` precaches `workers/libredwg-web.wasm` exactly once. |
| `KI-004` | Independent AutoCAD/BricsCAD/QCAD validation pending on exported DXF fixtures | High | Pending | Test `rcc-footing-F1-all-entities-export.dxf` in an external CAD app. |
| `KI-005` | Real-world binary `.dwg` fixtures (RCC, steel, architectural) pending for benchmarking | High | Pending | Drop anonymized R2000–R2018 `.dwg` files to benchmark entity fidelity & RAM. |
| `KI-006` | Rollup circular-chunk warning on `AcGeMatrix3d` / oversized single bundle | Medium | **Resolved** | `manualChunks` in `vite.config.ts` groups `@mlightcad/*` core cleanly; zero circular warnings and app shell chunk reduced to `55.81 kB` (`18.88 kB` gzip). |
| `KI-007` | Transitive `lodash-es@4.17.21` audit advisories pinned by `@mlightcad/cad-simple-viewer@1.9.0` | Medium | Open | Monitor upstream MLightCAD updates; test npm `overrides` cautiously before Stage 2. |
| `KI-008` | Proprietary/custom structural objects (proxy entities) cannot be natively edited | Medium | Open | Flagged in Drawing Info panel and warnings log. |
| `KI-009` | Browser tab RAM ceiling on very large (50–100+ MB) drawings | Medium | Open | Profile real drawings; keep heavy parsing in Web Workers. |
| `KI-010` | `AcDbDatabase.dxfOut()` omits unrecognized custom/proxy entities (e.g., `CUSTOM_STRUCT_PROXY`) | High | Mitigated | `DxfWriterAdapter` emits mandatory `KI-010_UNSUPPORTED_ENTITY_DROP_RISK` warning before export and never overwrites the original file. |
