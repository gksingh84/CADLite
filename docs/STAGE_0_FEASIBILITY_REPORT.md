# CAD Lite — Stage 0 Technical Feasibility & Architecture Report

**Date:** 2026-12-28  
**Stage:** Stage 0 — Technical Research and Proof of Concept  
**Status:** Ready for Review & Approval (Full application development NOT started)  
**Target:** Windows-compatible, browser-based, completely offline 2D CAD application (Vue 3 + TypeScript + Vite + MLightCAD)

> [!IMPORTANT]
> **Critical Findings Summary**
> 1. **DXF reading AND native DXF writing are both available under MIT** inside `@mlightcad/data-model` (`AcDbNativeDxfConverter` + `AcDbDatabase.dxfOut()` / `AcDbDxfFiler`). Round-trip modification & export passed in Stage 0 testing.
> 2. **Native DWG writing is NOT ready to advertise or implement in Stage 0.** ODA Drawings inWEB SDK requires a commercial ODA membership (Sustaining: **$7,500 Year 1 / $4,500 Year 2+** for commercial Web/SaaS distribution) AND its official docs reference a companion **`ProtectionServer` (.NET)** to validate tokens and serve `DrawingWeb.js` / `.wasm` — which conflicts with a pure static offline browser app unless ODA explicitly licenses a standalone offline/client-only deployment.
> 3. **DWG reading via `@mlightcad/libredwg-converter` is GPL-3.0.** Even though it runs inside a Web Worker (`libredwg-parser-worker.js`, WASM binary **7.52 MB raw / ~2.0 MB gzipped**), Web Worker isolation is **not** guaranteed legal immunity from GPL-3.0 copyleft for a closed-source distributed product. For commercial closed-source distribution, plan to purchase **`@mlightcad/dwg-converter`** (**$3,000 one-time perpetual license**) or **ODA Drawings inWEB SDK**.
> 4. **Runtime inspection confirmed `@mlightcad/libredwg-web@0.9.16` exposes NO `dwg_write_file` / DWG writer API** — only `dwg_read_data` and `dwg_write_dxf` (DWG→DXF export).

---

## 1. MLightCAD Ecosystem Study (Verified from Installed Packages & Official Docs)

All package versions, licenses, file sizes, and APIs below were inspected directly from npm registry metadata and installed TypeScript declarations (`.d.ts`) in `poc/node_modules/@mlightcad/` as of **2026-12-28**.

- Official repository: https://github.com/mlightcad/mlightcad
- Official docs: https://mlightcad.com/mlightcad/docs/

### 1.1 Package-by-Package Findings

| Package | Inspected Version | License | Measured Package Size | Key Findings |
| --- | --- | --- | --- | --- |
| `@mlightcad/data-model` | `1.16.31` (latest `1.17.9`) | MIT | 10.47 MB | Core ObjectARX-inspired CAD DB (`AcDbDatabase`), tables (`layerTable`, `blockTable`, `dimStyleTable`, `linetypeTable`, `textStyleTable`, `appIdTable`), built-in MIT DXF reader (`AcDbNativeDxfConverter`), **AND built-in MIT DXF writer (`AcDbDatabase.dxfOut()` / `AcDbDxfFiler`)** supporting both ASCII & binary DXF. Preserves `_dxfHeaderExtras`, `AcDbUnknownObject`, `AcDbUnknownEntity`, XData + AppIds, and `ACAD_LAYERFILTERS`. |
| `@mlightcad/cad-simple-viewer` | `1.9.0` | MIT | 21.99 MB | Framework-agnostic viewer/editor runtime (`AcApDocManager`, `AcTrView2d`, `AcEdCommandStack`, `AcApPluginManager`). Pins `@mlightcad/data-model: "1.16.31"`. Includes `mtext-renderer-worker.js` (1.40 MB), `cdxf` export command, raster exports (`pngout`/`jpgout`/`bmpout`), markup & measurement tools. Explicitly does **not** register a DWG converter by default because LibreDWG is GPL. |
| `@mlightcad/cad-editor` | `1.9.0` | MIT | Not installed | Full AutoCAD-style UI shell. **Do NOT adopt directly** — peer dependencies pull in `element-plus`, `vue-i18n`, `@vueuse/core`, **plus cloud/AI plugins** (`@mlightcad/cad-onedrive-plugin`, `@mlightcad/cad-google-drive-plugin`, `@mlightcad/cad-llm-plugin`, `@mlightcad/cad-paddleocr-plugin`, `@mlightcad/cad-agent-plugin`). Those violate our strict offline/local-only architecture unless carefully stripped. |
| `@mlightcad/cad-viewer` | `1.7.8` | MIT | Not installed | Older Vue 3 viewer component pinning `@mlightcad/data-model: "1.15.21"`; superseded by `cad-editor` `1.9.0`. |
| `@mlightcad/geometry-engine` | `3.17.9` | MIT | 1.59 MB | 2D/3D points, vectors, matrices (`AcGePoint3d`, `AcGeMatrix3d`, `AcGeBox3d`), intersection primitives, curves. |
| `@mlightcad/graphic-interface` | `3.17.9` | MIT | 0.11 MB | Abstract rendering interface (`AcGiRenderer`) decoupling entities from Three.js. |
| `@mlightcad/three-renderer` | `1.9.0` | MIT | 3.82 MB | Three.js (`^0.186.1`) WebGL2 renderer implementation using `@velipso/polybool` (`0BSD`). |
| `@mlightcad/mtext-parser` | `1.5.8` | MIT | 0.33 MB | AutoCAD MText formatting parser. |
| `@mlightcad/mtext-renderer` | `0.13.19` | MIT | 3.27 MB | Text/MText glyph layout & worker (`mtext-renderer-worker.js`, 1.40 MB). |
| `@mlightcad/shx-parser` | `1.4.6` | MIT | 0.15 MB | Local SHX vector font parser (installed transitively). |
| `@mlightcad/common` | `1.17.9` | MIT | 0.30 MB | Event manager (`AcCmEventManager`), color (`AcCmColor`), transparency, task errors (`loglevel` dep). |
| `@mlightcad/libredwg-converter` | `3.16.31` (latest `3.17.9`) | **GPL-3.0** | 8.29 MB | Optional DWG parser adapter wrapping `@mlightcad/libredwg-web@0.9.16`. Ships `dist/libredwg-parser-worker.js` (218.6 KB) + `dist/libredwg-web.wasm` (**7.52 MB**). |
| `@mlightcad/libredwg-web` | `0.9.16` (latest `0.10.2`) | **GPL-3.0** | 9.19 MB | Emscripten WASM build of GNU LibreDWG (`wasm/libredwg-web.wasm`, **7.52 MB**). |
| `@mlightcad/libdxfrw-converter` | `3.12.0` | **GPL-2.0** | Not installed | Legacy/alternative GPL-2.0 converter — **avoid** (redundant with MIT native DXF + stricter GPL-2.0 conflict with GPL-3.0). |
| `@mlightcad/cad-pdf-plugin` / `cad-svg-plugin` / `cad-html-plugin` | `1.9.0` | MIT | Not installed | Optional lazy-loaded export plugins (`cpdf`, `csvg`, `chtml`). Good candidates for later Export module stages. |

### 1.2 Architecture Notes from MLightCAD

- **DXF Converter:** Built into `@mlightcad/data-model` (`AcDbNativeDxfConverter`, MIT). Registered by default on `AcDbDatabaseConverterManager.instance`. Covers header, tables, blocks, entities, dimensions (`AcDbDxfDimensionAssembler`), inserts (`AcDbDxfInsertAssembler`), polylines (`AcDbDxfPolylineAssembler`), objects, and `ACDSDATA`.
- **DWG Converter Registration:** Pluggable via `AcDbDatabaseConverterManager.instance.register(AcDbFileType.DWG, converter)`. Ideal seam for our replaceable `DwgReaderAdapter`.
- **Rendering Architecture:** `AcDbEntity` renders via `AcGiRenderer` (`@mlightcad/graphic-interface`) implemented by `@mlightcad/three-renderer` on top of Three.js (`0.186.1`). Supports `useMainThreadDraw: true | false` (main thread = lower memory / slower initial display; worker = higher memory / faster display).
- **Command Manager:** `AcEdCommandStack` registers built-in (`ACAD`) and custom (`USER`) commands extending `AcEdCommand`. Triggerable programmatically via `AcApDocManager.instance.sendStringToExecute('COMMAND')`.
- **Plugin System:** `AcApPluginManager` manages `AcApPlugin` (`onLoad` / `onUnload`) with dynamic-import lazy registration so heavy export features stay out of the core bundle.
- **Offline Fonts & Templates (`baseUrl`):** By default MLightCAD fetches fonts/templates from GitHub/CDN unless `baseUrl` is configured! In `AcApDocManager.createInstance({ baseUrl: '/cad-data/', preloadDefaultFonts: false })`, all SHX/TTF/WOFF fonts, `fonts.json`, and templates (`acadiso.dxf`) are served strictly from local bundled/cached assets.
- **Entity Support Verified in `@mlightcad/data-model/lib/entity/`:** `AcDbLine`, `AcDbPolyline`, `AcDb2dPolyline`, `AcDb3dPolyline`, `AcDbCircle`, `AcDbArc`, `AcDbEllipse`, `AcDbSpline`, `AcDbPoint`, `AcDbRay`, `AcDbXline`, `AcDbMLine`, `AcDbHatch`, `AcDbText`, `AcDbMText`, `AcDbArcAlignedText`, `AcDbBlockReference`, `AcDbMInsertBlock`, `AcDbAttribute`, `AcDbAttributeDefinition`, `AcDbLeader`, `AcDbMLeader`, `AcDbTable`, `AcDbWipeout`, `AcDbViewport`, `AcDbRasterImage`, `AcDbOleFrame`/`Ole2Frame`, `AcDb3dSolid`, `AcDbSurface`, `AcDbSubDMesh`, `AcDbProxyEntity`, `AcDbUnknownEntity`, plus dimensions (`AcDbAlignedDimension`, `AcDb3PointAngularDimension`, `AcDbArcDimension`, `AcDbDiametricDimension`, `AcDbOrdinateDimension`, `AcDbRadialDimension`, `AcDbDimension`).

### 1.3 Reuse Directly vs Custom Development

| Capability | Recommendation | Notes |
| --- | --- | --- |
| Core data model (`AcDbDatabase`, tables, entities, transactions) | **Reuse directly** | Wrapped behind our `CadEngineAdapter` so UI never imports `@mlightcad/*`. |
| DXF reader (`AcDbNativeDxfConverter`) | **Reuse directly** | MIT, no worker required for normal files; add worker wrapper later for very large DXFs if needed. |
| DXF writer (`AcDbDatabase.dxfOut` / `AcDbDxfFiler`) | **Reuse + wrap** | Major Stage 0 win. Wrap with pre/post validation, unsupported-entity warnings, and non-destructive Save-As naming. |
| WebGL/Three.js renderer (`@mlightcad/three-renderer` + `AcTrView2d`) | **Reuse directly** | Keep inside `rendering` module. |
| Geometry math (`@mlightcad/geometry-engine`) | **Reuse directly** | Add custom 2D CAD editing tools (trim/extend/offset/fillet/snap) in `geometry-operations` module. |
| SHX/MText rendering (`shx-parser`, `mtext-parser`, `mtext-renderer`) | **Reuse directly** | Configure `baseUrl` strictly to local offline `/cad-data/` directory. |
| DWG reader | **Replaceable adapter** | LibreDWG for dev/eval only (GPL-3.0). Commercial build: `@mlightcad/dwg-converter` or ODA inWEB. |
| DWG writer | **Custom adapter (blocked on ODA)** | Do NOT advertise DWG saving until a genuine commercial writer is licensed, verified offline, and round-trip tested. |
| Application UI (ribbon/toolbars/panels/status bar) | **Custom Vue 3 UI** | Avoid `@mlightcad/cad-editor` cloud/AI peer deps. |
| Selection, Properties, Layer Manager, Measurement panels | **Custom UI + adapter services** | Leverage viewer hooks & `AcDbDatabase` events behind interfaces. |
| Undo/Redo | **Custom command-history wrapper** | Build on `AcDbDatabase` transaction/change tracking with strict memory caps. |
| Offline PWA / Service Worker / IndexedDB / Recovery / File System Access API | **Custom modules** | Not provided by MLightCAD core. |
| Drawing audit & unsupported-entity warning system | **Custom module** | Surface `AcDbUnknownEntity`, `AcDbProxyEntity`, and missing fonts explicitly. |

---

## 2. DWG Reading Evaluation

| Criterion | `@mlightcad/libredwg-converter` (GNU LibreDWG WASM) | `@mlightcad/dwg-converter` (MLightCAD Proprietary) | ODA Drawings inWEB SDK (WASM) |
| --- | --- | --- | --- |
| **Supported DWG Versions (Read)** | Early R1.1–R2022 (incl. R2000, R2004, R2007, R2010, R2013, R2018); some R2010+ specialized objects skipped. | Vendor claims broader entity & version coverage than LibreDWG (unverified without trial access). | R12 (`AC1009`) through **R2025 (`AC1032`)** (industry-standard fidelity). |
| **Entity Coverage** | Good for core 2D (lines, polylines, arcs, circles, text, layers, blocks); weaker on complex R2010+ objects, tables, MLeaders, dynamic blocks, custom/proxy objects. | Higher coverage than LibreDWG (requires trial testing on real RCC/steel drawings). | Highest — full DWG schema including dynamic blocks, constraints, MLeaders, tables, hatches, dimensions. |
| **Bundle / WASM Size** | **7.52 MB raw / 2.01 MB gzipped** (`libredwg-web.wasm`, measured) + **218.6 KB** worker JS. | Vendor documentation reports **~437 KB** (significantly smaller; verify in trial). | Not publicly downloadable; typically multi-MB Emscripten WASM (verify in 60-day eval). |
| **Memory Requirements** | **High** — Emscripten linear heap duplicates C `Dwg_Data` + JS `DwgDatabase` + `AcDbDatabase`. Large structural DWGs risk OOM in 32-bit/constrained tabs. | Vendor claims lower memory footprint than LibreDWG (benchmark required in trial). | Supports partial/multithreaded loading & incremental saving (verify RAM usage in eval). |
| **Loading Performance** | Moderate-slow startup due to 7.52 MB WASM compile + worker message cloning; runs off main thread. | Vendor claims faster startup & parse speed (benchmark required). | Production-grade C++ compiled to WASM (benchmark required). |
| **Licensing** | **GPL-3.0 (Copyleft)** — **NOT safe** for closed-source commercial distribution without resolving GPL obligations. | **Commercial perpetual** — **$3,000 USD one-time** (optional annual upgrades). Unlimited users/files/SaaS/on-prem. No standalone SDK resale. | **Commercial ODA Membership** — Commercial (≤100 copies, no web/SaaS): **$3,000 yr 1 / $2,250 yr 2+**. Sustaining (unlimited + web/SaaS): **$7,500 yr 1 / $4,500 yr 2+**. Founding (source): **$37,500 yr 1 / $18,000 yr 2+**. |
| **Offline Compatibility** | **Yes** — 100% local WASM + Web Worker (`libredwg-parser-worker.js` resolves `libredwg-web.wasm` via `import.meta.url`). | **Yes** — pre-bundled npm package; confirm zero runtime phone-home during trial. | **Unverified / Risk** — ODA docs reference a companion `.NET ProtectionServer` to validate tokens and serve `DrawingWeb.js` / `.wasm`. |
| **Distribution Access** | Public npm (`@mlightcad/libredwg-converter`). | Private GitHub Packages (requires license & `GITHUB_TOKEN` with `read:packages`). | ODA Member Portal (60-day eval available on request). |

**Recommendation for DWG Reading:** Keep DWG reading strictly behind `DwgReaderAdapter`. Use `@mlightcad/libredwg-converter` **only** inside isolated internal Stage 0 R&D (never in a closed-source release). For Stage 1 commercial readiness, request a **trial of `@mlightcad/dwg-converter`** (lowest cost, drops directly into MLightCAD's converter interface) AND evaluate **ODA Drawings inWEB** in parallel because ODA is the only route that also solves native DWG writing.

---

## 3. Native DWG Writing Evaluation (Mandatory Research Task)

### 3.1 ODA Drawings inWEB SDK — Verification Checklist

Official product page: https://www.opendesign.com/products/drawings  
Pricing page: https://www.opendesign.com/pricing

| Verification Question | Status | Verified Public Fact / Gap |
| --- | --- | --- |
| Can it open DWG? | **Yes (documented)** | Compiles ODA C++ Drawings SDK to WebAssembly (`DrawingWeb.js` + `.wasm`); supports R12–R2025. Exact JS/TS method names must be taken from the licensed member-portal SDK docs — **not invented here**. |
| Can it modify entities? | **Yes (documented)** | ODA Drawings inWEB advertises interactive 2D/3D viewing and editing via JS API mirroring `OdDbDatabase`. Requires licensed SDK examples to confirm exact JS wrapper signatures. |
| Can it add new entities? | **Yes (documented)** | Advertises creating DWG/DXF files and drawing primitives from scratch. Requires licensed SDK verification. |
| Can it modify layers? | **Yes (in SDK scope)** | Layer table access is core to `OdDbDatabase` architecture; exact inWEB JS bindings require member-portal API docs. |
| Can it save modified drawings to DWG? | **Yes (documented)** | Advertises full DWG saving and **incremental saving** (only modified chunks) for large files. Must verify output in AutoCAD/BricsCAD during 60-day eval. |
| Can it preserve blocks & dimensions? | **Yes (in SDK scope)** | Underlying Drawings SDK supports Dynamic Blocks, standard blocks, Xrefs, dimensions, leaders, TTF/SHX fonts, and constraints. Verify full round-trip fidelity during eval. |
| Can it work **entirely offline** inside our browser app? | **RISK — UNVERIFIED** | **Critical blocker:** Public ODA documentation states running inWEB requires a companion **`ProtectionServer`** (typically a local `.NET` / backend service) that validates tokens and serves `DrawingWeb.js` and `.wasm`. A pure static browser PWA with **zero** companion local server may NOT be supported under standard licensing/packaging — confirm directly with ODA sales/engineering! |
| Can it run inside Vue 3 + TypeScript + Vite? | **Likely Yes** | ODA states framework-agnostic JS API (compatible with React, Angular, Svelte, etc.); Vue 3/Vite compatibility and Service Worker caching of `.wasm` must be tested in the 60-day eval. |
| Can we get actual SDK docs & examples without membership? | **No** | Detailed inWEB API reference, `ProtectionServer` configuration, and sandbox source code are gated behind the ODA Personal Account portal (60-day evaluation or paid membership). |

### 3.2 Alternative DWG Writing Check: GNU LibreDWG WASM

Stage 0 performed a direct runtime inspection of `@mlightcad/libredwg-web@0.9.16` (`LibreDwg.prototype`):

- **Detected read/convert methods:** `dwg_read_data`, `dwg_write_dxf`, `dwg_get_version_type`, `dwg_get_codepage`, `convert`, `convertEx`, `dwg_to_svg`, `dwg_free`, etc.
- **Detected DWG binary write methods:** **NONE** (`dwg_write_file` / `dwg_encode` are NOT exposed by the JS wrapper).
- **Upstream GNU LibreDWG writer limitations:** Stable only for **R2000**, beta for **R2004**, **R2007 unimplemented**, and **R2010+ experimental** (frequently producing AutoCAD warnings/errors). Combined with **GPL-3.0**, LibreDWG is **NOT** a viable production DWG writer for a closed-source engineering CAD product.

### 3.3 Honest Policy & Recommended Path

- **Do NOT advertise "Save DWG"** in the UI until a licensed native DWG writer (ODA Drawings inWEB or a licensed Windows local companion bridge running ODA Drawings SDK C++/.NET) is integrated and round-trip verified in AutoCAD/BricsCAD.
- **Never rename `.dxf` to `.dwg`.**
- **Two viable architectures to evaluate with ODA during the 60-day trial:**
  1. **Option A — Pure Browser ODA Drawings inWEB:** Only viable if ODA confirms an offline/serverless license mode (without a required external token server or `.NET ProtectionServer`).
  2. **Option B — Browser App + Optional Local Windows Helper / Desktop Wrapper (Tauri/Electron or local service):** If ODA requires `ProtectionServer` or if the product is also packaged as a Windows desktop app, ODA Drawings SDK (desktop C++/.NET) provides mature, 100% offline native DWG R12–R2025 read/write with zero browser memory limits — still subject to ODA membership fees (**Sustaining $7,500 yr 1 / $4,500 yr 2+** if >100 seats or SaaS; **Commercial $3,000 yr 1 / $2,250 yr 2+** if ≤100 desktop copies, non-web/SaaS).

---

## 4. Dependency & Licensing Matrix

| Dependency | Version Inspected | License | Redistribution & Commercial Use | Fee | Closed-Source Approval |
| --- | --- | --- | --- | --- | --- |
| `vue` | `3.5.48` (PoC `^3.5.13`) | MIT | Unrestricted commercial & redistribution w/ notice | Free | Approved |
| `typescript` | `5.7.x` (latest `7.1.2`) | Apache-2.0 | Unrestricted commercial & redistribution w/ notice + NOTICE file | Free | Approved |
| `vite` | `6.4.6` (latest `8.4.6`) | MIT | Build-time only; unrestricted | Free | Approved |
| `@vitejs/plugin-vue` | `^5.2.3` | MIT | Build-time only; unrestricted | Free | Approved |
| `vite-plugin-pwa` | `2.0.0` | MIT | Build-time / SW generation; unrestricted | Free | Approved |
| `idb` | `8.0.4` | ISC | Unrestricted commercial & redistribution w/ notice | Free | Approved |
| `three` | `0.186.1` (latest `0.188.0`) | MIT | Unrestricted commercial & redistribution w/ notice | Free | Approved |
| `lodash-es` | `4.17.21` (latest `4.18.1`) | MIT | Unrestricted commercial & redistribution w/ notice | Free | Approved |
| `@velipso/polybool` | `1.1.1` (latest `2.0.11`) | 0BSD | Public-domain-equivalent; no notice required | Free | Approved |
| `emf-converter` | `^5.0.14` (latest `5.1.3`) | Apache-2.0 | Transitive dep of `@mlightcad/data-model`; preserve Apache-2.0 notice | Free | Approved |
| `uid` | `^2.0.2` | MIT | Transitive dep; preserve notice | Free | Approved |
| `loglevel` | `^1.9.1` (latest `1.9.2`) | MIT | Transitive dep; preserve notice | Free | Approved |
| `@mlightcad/data-model` | `1.16.31` | MIT | Core data model + DXF reader/writer; preserve notice | Free | Approved |
| `@mlightcad/geometry-engine` | `3.17.9` | MIT | Preserve notice | Free | Approved |
| `@mlightcad/graphic-interface` | `3.17.9` | MIT | Preserve notice | Free | Approved |
| `@mlightcad/common` | `1.17.9` | MIT | Preserve notice | Free | Approved |
| `@mlightcad/three-renderer` | `1.9.0` | MIT | Preserve notice | Free | Approved |
| `@mlightcad/cad-simple-viewer` | `1.9.0` | MIT | Preserve notice | Free | Approved |
| `@mlightcad/mtext-parser` | `1.5.8` | MIT | Preserve notice | Free | Approved |
| `@mlightcad/mtext-renderer` | `0.13.19` | MIT | Preserve notice | Free | Approved |
| `@mlightcad/shx-parser` | `1.4.6` | MIT | Preserve notice | Free | Approved |
| `@mlightcad/cad-pdf-plugin` / `svg` / `html` | `1.9.0` | MIT | Optional export plugins; preserve notice | Free | Approved |
| `@tarikjabiri/dxf` | `2.10.1` | MIT | Evaluated in Stage 0; **not needed** since `AcDbDatabase.dxfOut()` is superior | Free | Optional (exclude) |
| `@mlightcad/libredwg-converter` | `3.16.31` | **GPL-3.0** | Strong copyleft; distributed combined work must disclose source under GPL-3.0 | Free | **BLOCKED** for closed-source (Stage 0 eval only) |
| `@mlightcad/libredwg-web` | `0.9.16` | **GPL-3.0** | Same GPL-3.0 obligations as above | Free | **BLOCKED** for closed-source (Stage 0 eval only) |
| `@mlightcad/libdxfrw-converter` / `web` | `3.12.0` / `0.1.0` | **GPL-2.0** | Strong copyleft; redundant with MIT native DXF | Free | **BLOCKED / DO NOT USE** |
| `@mlightcad/dwg-converter` | Private | **Commercial** | Embedded in closed-source web/desktop/SaaS/on-prem; no standalone SDK resale | **$3,000 USD one-time** (optional annual upgrade) | Candidate (needs trial & legal review) |
| **ODA Drawings inWEB / Drawings SDK** | Licensed | **Commercial** | Commercial (≤100 copies, no web/SaaS); Sustaining (unlimited + web/SaaS) | **$3,000/$2,250** (Commercial) or **$7,500/$4,500** (Sustaining) or **$37,500/$18,000** (Founding) | Candidate (pending ODA eval & offline check) |

> [!WARNING]
> **Critical Build Hygiene Finding from Stage 0 PoC:** Even when `@mlightcad/libredwg-web` was dynamically imported inside a probe adapter, Vite emitted `dist/assets/libredwg-web-*.wasm` (7.52 MB) into the production build output! Production closed-source builds must **completely remove** GPL-3.0 packages from `package.json` and `dist/` (enforce via a CI license-check script!).

---

## 5. Stage 0 Proof of Concept — Executed & Verified Results

Location: `poc/` (runnable Vue 3 + TypeScript + Vite prototype)

### 5.1 What Was Implemented

- Clean `CadEngineAdapter`, `DwgReaderAdapter`, `DwgWriterAdapter`, and `DxfExportResult` contracts in `poc/src/core/contracts.ts`.
- UI (`poc/src/App.vue`) has **zero** direct imports of `@mlightcad/*`.
- Built-in offline AC1015 RCC structural footing DXF sample (`poc/src/samples/rcc-footing-sample.ts`: footing `F1` 2000×2000 mm, column `C1` 400×400 mm, grid lines, 4× rebar circles, text annotations, layers `S-GRID`, `S-CONCRETE`, `S-COLUMN`, `S-REBAR`, `S-TEXT`, `INSUNITS = 4` mm).
- Local Web Worker & WASM assets copied to `poc/public/workers/` (`mtext-renderer-worker.js`, `libredwg-parser-worker.js`, `libredwg-web.wasm`) and `baseUrl` set to `/cad-data/` (zero CDN/internet calls).
- Interactive buttons: **Load Sample DXF**, **Open DXF / DWG** (local file picker), **Zoom Extents**, **Modify First Line (+250, +150)**, **Export Modified DXF** (downloads new file `-modified.dxf`, never overwrites original), **Save DWG (Unavailable)** (honestly disabled), plus **Native DWG Writer Routes Probe** panel.

## 5.2 Measured Verification Results

| Test | Command | Result | Details |
| --- | --- | --- | --- |
| Dependency Install | `npm install --prefix poc` | **PASS** | 83 packages installed, 0 peer dependency conflicts. (5 npm audit advisories documented in `KI-007` below.) |
| TypeScript + Production Build | `npm run build --prefix poc` (`vue-tsc --noEmit && vite build`) | **PASS (17.90s)** | Exit 0. Main bundle `5,919.69 kB` (`1,561.55 kB` gzip). `libredwg-web.wasm` `7,880.65 kB` (`2,056.49 kB` gzip). |
| Extended DXF Load → Modify Line → `dxfOut` → Re-parse Round-Trip | `node poc/scripts/dxf-roundtrip-check.mjs` | **PASS w/ Finding** | `insunits`: `4 → 4` (mm); all 7 layers preserved; `REBAR_MARK` block preserved; `LINE`, `LWPOLYLINE`, `ARC`, `CIRCLE`, `TEXT`, `INSERT`, `DIMENSION` all preserved (`7/7` known entities); first `AcDbLine` shifted `(0,0)→(2000,0)` to `(250,150)→(2250,150)`; exported `6,977 bytes`. **Critical catch (`KI-010`):** unrecognized `CUSTOM_STRUCT_PROXY` entity was loaded (`8` entities) and **silently dropped on `dxfOut()`** (`7` entities). Stage 1 MUST show a pre-export warning listing any unsupported entities that cannot round-trip. |
| Offline Font Catalog & Default CDN Audit | Static scan of `@mlightcad/cad-simple-viewer` & `@mlightcad/mtext-renderer` | **PASS** | Verified hardcoded default `DEFAULT_BASE_URL = 'https://cdn.jsdelivr.net/gh/mlightcad/cad-data@main'` in `AcApDocManager.js:146`. Overridden via `baseUrl: '/cad-data/'` (trailing slash required; loader fetches `baseUrl + "fonts.json"`). Local `poc/public/cad-data/fonts.json` (`[]`) added to prevent 404/network calls. |
| Runtime `LibreDwg` Export Inspection | Node ESM import of `@mlightcad/libredwg-web` | **PASS** | Verified `dwg_read_data` & `dwg_write_dxf` exist; confirmed **zero** DWG write/encode methods exposed. |
| Interactive Browser Render & Local `.dwg` File Load | Manual test (`npm run dev --prefix poc`) | **PENDING USER SAMPLE** | No binary `.dwg` sample file exists in the workspace yet. Open any real RCC/architectural `.dwg` and verify `test-output/sample-rcc-footing-F1-modified.dxf` in AutoCAD/BricsCAD/QCAD. |

---

## 6. Proposed Target Architecture

### 6.1 Proposed Folder Structure (All 20 Independent Modules)

```text
cad-lite/
├── docs/                          # Architecture, licensing, ADRs, known-issues register
├── tests/                         # Unit, round-trip, regression & fixture tests
├── public/
│   ├── cad-data/                  # Local offline SHX/TTF/WOFF fonts, fonts.json, templates
│   └── workers/                   # Local bundled worker JS & WASM assets
└── src/
    ├── app/                       # Bootstrap, DI wiring, feature flags (e.g. DWG write flag)
    ├── ui/                        # Pure Vue 3 UI (ribbon, panels, dialogs, status bar) — NO engine imports
    ├── modules/
    │   ├── file-management/       # File System Access API + fallback download/upload, Save-As guard
    │   ├── document-management/   # Multi-doc lifecycle, dirty state, units/CRS metadata
    │   ├── cad-engine/            # Engine abstraction interfaces + MLightCAD adapter
    │   ├── dwg-reader/            # Replaceable DwgReaderAdapter implementations
    │   ├── dwg-writer/            # Replaceable DwgWriterAdapter (stub until ODA approved)
    │   ├── dxf-reader/            # DXF read adapter wrapping AcDbNativeDxfConverter
    │   ├── dxf-writer/            # DXF write adapter wrapping AcDbDatabase.dxfOut()
    │   ├── geometry-operations/   # 2D draw/edit commands, OSNAP, ortho, polar, trim/offset
    │   ├── rendering/             # AcTrView2d / Three.js lifecycle, zoom/pan, display toggles
    │   ├── selection/             # Pick/window/crossing selection, grips, highlight state
    │   ├── properties/            # Entity property inspection & safe transactional editing
    │   ├── layers/                # Layer list, visibility/freeze/lock/color/linetype controls
    │   ├── measurement/           # Distance, area, perimeter, angle, calibration readout
    │   ├── undo-redo/             # Command/transaction history stack with memory budget
    │   ├── font-management/       # Local SHX/TTF registry, fallback chain, missing-font warnings
    │   ├── error-handling/        # Structured error codes, user warnings, unsupported-entity registry
    │   ├── offline-management/    # Service Worker registration, cache manifest, offline status indicator
    │   ├── drawing-recovery/      # IndexedDB periodic autosave snapshots + crash recovery dialog
    │   └── export/                # PDF, SVG, PNG/BMP, self-contained HTML export plugins
    └── shared/                    # Common types, coordinate/unit helpers, logging
```

### 6.2 CAD Engine Abstraction Design

```mermaid
flowchart TD
    UI["Vue 3 Application UI (src/ui)"] --> DocSvc["Document Management"]
    UI --> ModSvc["Feature Modules: Layers / Properties / Selection / Measurement / Undo-Redo"]
    DocSvc --> EngineIF["CadEngineAdapter Interface (src/modules/cad-engine)"]
    ModSvc --> EngineIF
    EngineIF --> MLight["MLightCADAdapter (@mlightcad/cad-simple-viewer + data-model)"]
    MLight --> DxfR["DxfReaderAdapter (AcDbNativeDxfConverter · MIT)"]
    MLight --> DxfW["DxfWriterAdapter (AcDbDatabase.dxfOut · MIT)"]
    MLight --> DwgR["DwgReaderAdapter Interface"]
    MLight --> DwgW["DwgWriterAdapter Interface"]
    DwgR --> EvalLibre["LibreDWG Worker (Eval Only · GPL-3.0)"]
    DwgR --> PropMLight["@mlightcad/dwg-converter (Commercial · $3k)"]
    DwgR --> OdaRead["ODA Drawings inWEB (Commercial · TBD)"]
    DwgW --> OdaWrite["ODA Drawings inWEB (Blocked: Membership + Offline Check)"]
    FileMgmt["File Management (FSA API + Fallback)"] --> DocSvc
    Recovery["Drawing Recovery (IndexedDB)"] --> DocSvc
    Offline["Offline Management (Service Worker + Local Fonts/Workers)"] --> MLight
```

### 6.3 DWG / DXF Compatibility Matrix (Engineering Drawings)

| Drawing Element | DXF Read (MIT) | DXF Write (`dxfOut` · MIT) | DWG Read (LibreDWG Eval) | DWG Read (ODA Target) | DWG Write (ODA Target) |
| --- | --- | --- | --- | --- | --- |
| Lines, Polylines (`LWPOLYLINE`, 2D/3D), Circles, Arcs, Ellipses, Splines | High | High (verified line round-trip; expand tests) | High (R2000–R2018) | Very High | Very High (unverified) |
| Layers, Colors (ACI/RGB), Linetypes, Lineweights, Freeze/Lock/Off | High | High (layers verified) | High | Very High | Very High (unverified) |
| Units (`$INSUNITS`) & WCS Coordinates | High | High (verified `INSUNITS=4`) | High | Very High | Very High (unverified) |
| Blocks, Block References (`INSERT`), Attributes | High | High (class-level supported; **needs AutoCAD test**) | Moderate–High | Very High (incl. Dynamic Blocks) | Very High (unverified) |
| Text (`TEXT`) & MText (`MTEXT`) w/ SHX/TTF | High (w/ local fonts) | High (needs font-mapping test) | Moderate–High | Very High | Very High (unverified) |
| Dimensions & Leaders (`DIM*`, `LEADER`, `MLEADER`) | High | Moderate–High (**needs AutoCAD test**) | Moderate | Very High | Very High (unverified) |
| Hatches (RCC section / steel symbols) | High | Moderate–High (**needs complex-hatch test**) | Moderate | Very High | Very High (unverified) |
| Tables (Bar Bending Schedules, Title Blocks) | Moderate | Moderate (**needs test**) | Low–Moderate | Very High | Very High (unverified) |
| XRefs & Paper Space Layouts / Viewports | Moderate | Moderate (**needs test**) | Low–Moderate | Very High | Very High (unverified) |
| Proxy / Custom Third-Party Entities (e.g., Civil/Structural Add-ins) | Preserved as `AcDbUnknownEntity` / `Proxy` | Re-emitted where raw tags kept + **user warning** | Often skipped / partial | High (round-trip proxy preservation) | High (unverified) |

### 6.4 Performance Risks (Including Measured PoC Data)

1. **Large Initial JS Bundle (Measured: `5.92 MB` raw / `1.56 MB` gzipped):** Needs Vite `manualChunks` separating `three`, `@mlightcad/data-model`, `@mlightcad/three-renderer`, and lazy-loaded editing/export plugins.
2. **Rollup Circular Chunk Warning (Measured):** `AcGeMatrix3d` circular dependency between `@mlightcad/geometry-engine` and `@mlightcad/cad-simple-viewer`'s `AcApStretchPreviewJig`. Group MLightCAD core packages in a single Rollup chunk or test execution order thoroughly.
3. **Heavy WASM / Memory Pressure on Large Structural DWGs:** LibreDWG WASM is **7.52 MB raw** and holds duplicate heaps during conversion; 50–100 MB structural/architectural drawings can hit browser tab memory limits (~2–4 GB). Mitigation: benchmark real drawings, evaluate `@mlightcad/dwg-converter` & ODA partial loading, and expose memory/progress guards.
4. **Main-Thread UI Blocking:** Default `useMainThreadDraw: true` saves RAM but delays initial render on huge drawings. Offer adaptive worker rendering (`useMainThreadDraw: false`) based on file size and available device memory.
5. **Text/SHX Font Resolution Overhead:** Large Indian/ISO/AutoCAD drawings referencing unavailable SHX fonts fall back slowly if misconfigured. Bundle standard engineering SHX/TTF fonts locally (`isocp`, `romans`, `txt`, `simplex`, Noto Sans/Liberation) and configure deterministic fallback mapping.
6. **IndexedDB Recovery Snapshots:** Serializing full `dxfOut` snapshots on large drawings can spike CPU/disk; debounce autosave and store incremental dirty checkpoints with size limits.

### 6.5 Offline Architecture

- **Zero External Requests:** Configure `baseUrl: '/cad-data/'` and local `webworkerFileUrls` at startup. Add a strict Content-Security-Policy (`connect-src 'self'`, `font-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`).
- **Service Worker (`vite-plugin-pwa` / Workbox):** Precache app shell, JS chunks, CSS, local worker JS, WASM (if commercially licensed), and core font subset; lazy-cache optional SHX/TTF font packs and templates.
- **IndexedDB (`idb`):** Store autosave crash-recovery snapshots, recent file metadata, user preferences, custom font uploads (user-provided licensed SHX/TTF files), and unit/layer presets.
- **File System Access API + Fallback:** Use `showOpenFilePicker` / `showSaveFilePicker` on Windows Chromium (Edge/Chrome) with mandatory **Save As / never auto-overwrite original** safeguards, falling back to `<input type="file">` and `<a download>` Blob export on unsupported browsers.
- **Optional Windows Packaging:** Verify COOP/COEP headers if SharedArrayBuffer/multi-threaded WASM is used (note: SW caching + `require-corp` require all assets to be same-origin — aligned with our zero-CDN rule).

### 6.6 Development Estimates (Moderate-Feature 2D Engineering CAD)

| Stage | Scope | Estimate (1–2 Sr. Eng.) | Key Exit Gate |
| --- | --- | --- | --- |
| **Stage 0** *(done)* | Research, licensing audit, adapter PoC, report | 1 week | Stakeholder approval + licensing decision |
| **Stage 1** | Core shell, all 20 module boundaries, PWA offline shell, local fonts, CSP, DXF open/inspect/modify/export, recovery, test suite | 3–4 weeks | Zero network requests verified; AutoCAD DXF round-trip test pass |
| **Stage 2** | Commercial DWG reader integration (`@mlightcad/dwg-converter` or ODA eval) + benchmarking on real RCC/steel/arch DWGs | 2–3 weeks | GPL-3.0 completely removed from prod build; entity/RAM benchmark report |
| **Stage 3** | Layer manager, selection/grips, properties editor, measurement tools, undo/redo, unsupported-entity warning UI | 4–5 weeks | Full inspection & moderate editing workflow verified |
| **Stage 4** | 2D drafting/editing tools (line, polyline, arc, circle, text, move, copy, rotate, mirror, scale, offset, trim/extend, OSNAP, ortho, polar) | 5–6 weeks | Structural/architectural markup & minor-edit acceptance tests |
| **Stage 5** | Native DWG writer integration *(conditional on ODA license + offline verification)* | 3–6 weeks | Genuine DWG R2018 round-trip verified in AutoCAD/BricsCAD |
| **Stage 6** | PDF/SVG/HTML export, Windows QA, large-drawing stress tests, docs, changelog, release hardening | 2–3 weeks | Production release sign-off |

**Total Estimate (DXF R/W + DWG Read only):** ~17–22 engineering weeks.  
**Total Estimate (incl. Native DWG Write via ODA):** ~20–28 engineering weeks *(plus external ODA procurement/legal lead time)*.

### 6.7 Technical Limitations & Initial Known-Issues Register

| ID | Issue / Limitation | Severity | Mitigation / Owner |
| --- | --- | --- | --- |
| `KI-001` | Native DWG saving unavailable until ODA Drawings inWEB licensing & offline `ProtectionServer` question are resolved | **Critical** | Do not advertise DWG Save; engage ODA sales + 60-day eval. |
| `KI-002` | `@mlightcad/libredwg-converter` & `libredwg-web` are GPL-3.0 and unsuitable for closed-source distribution | **Critical** | Stage 0 eval only; replace with `@mlightcad/dwg-converter` or ODA before shipping. |
| `KI-003` | Vite emits `libredwg-web.wasm` into `dist/assets/` when referenced by runtime probe | **High** | Remove GPL packages from production `package.json`; add CI license gate. |
| `KI-004` | No independent AutoCAD/BricsCAD validation run yet on `test-output/sample-rcc-footing-F1-modified.dxf` | **High** | Open in AutoCAD/BricsCAD/QCAD during Stage 0 review. |
| `KI-005` | No real-world binary `.dwg` fixtures in repo yet for entity/memory benchmarking | **High** | Provide anonymized RCC, steel, and architectural `.dwg` test files (R2000–R2018). |
| `KI-006` | Main JS bundle is 5.92 MB raw (1.56 MB gzip) and emits Rollup circular chunk warning on `AcGeMatrix3d` | **Medium** | Implement `manualChunks` optimization in Stage 1. |
| `KI-007` | 5 npm audit warnings (2 high, 3 moderate): `lodash-es@4.17.21` (`GHSA-r5fr-rjxr-66jc`, CVSS 8.1; `GHSA-xxjr-mmjv-4gpg`, CVSS 6.5 — pinned by `@mlightcad/cad-simple-viewer@1.9.0`), plus dev-only `vue-tsc` → `@vue/language-core` → `minimatch` | **Medium** | Test npm `overrides` for `lodash-es >= 4.18.1` and upgrade `vue-tsc` to `3.4.x` in Stage 1. |
| `KI-008` | Proprietary/custom structural objects (e.g., AutoCAD Architecture / Civil / Revit-exported proxies) cannot be natively edited | **Medium** | Preserve raw tags where possible; display explicit warnings to user. |
| `KI-009` | Browser tab RAM ceiling limits very large (50–100+ MB) drawings vs native desktop CAD | **Medium** | Profile real files; evaluate partial loading or desktop wrapper if needed. |
| `KI-010` | **Verified:** `AcDbDatabase.dxfOut()` silently dropped unrecognized `CUSTOM_STRUCT_PROXY` entity during extended round-trip test (`8 → 7` entities) | **High** | Track loaded unsupported/unknown entity types and handles in `cad-engine` and display a mandatory **pre-export warning** before writing DXF (never silently remove unsupported entities). |

---

## 7. Approved Stage 0 Decisions (2026-12-28)

1. **Decision 1 — APPROVED: Open Source (GPL-3.0).**
   - `@mlightcad/libredwg-converter` + `@mlightcad/libredwg-web` (Web Worker isolated) are **approved for Version 1** under GPL-3.0 obligations.
   - Keep DWG reading behind the replaceable `DwgReaderAdapter` interface so a future commercial license migration remains straightforward if business needs change.
2. **Decision 2 — APPROVED: Path 2 (Version 1 = DWG Open + DXF Save Only, 100% Offline Browser App).**
   - Native **DWG Save is NOT advertised or enabled** in Version 1.
   - **Never** rename `.dxf` to `.dwg`.
   - Keep the replaceable `DwgWriterAdapter` seam ready for a future ODA Drawings inWEB / desktop SDK stage.
   - Include GPL-3.0 license notices and source-availability compliance documentation when distributing builds.

### Remaining Inputs Needed Before/During Stage 1–2 Testing
- **Test Drawing Corpus:** Provide 5–10 anonymized `.dwg`/`.dxf` engineering drawings (RCC, steel, architectural; R2000–R2018) for fidelity and memory benchmarking.
- **Independent CAD Validation Tool:** Confirm access to AutoCAD, BricsCAD, or QCAD to verify exported DXF compatibility (`KI-004`).
