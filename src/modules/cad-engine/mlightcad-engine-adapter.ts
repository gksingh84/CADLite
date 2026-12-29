import {
  AcApDocManager,
  AcApSettingManager,
  AcEdOpenMode,
  AcEdViewMode,
  type AcApDocument
} from '@mlightcad/cad-simple-viewer'
import { FontManager } from '@mlightcad/mtext-renderer'
import {
  AcDbLine,
  AcDbOsnapMode,
  AcDbSysVarManager,
  AcGeBox2d,
  acdbOsnapModesToMask,
  type AcDbDatabase,
  type AcDbEntity
} from '@mlightcad/data-model'
import type {
  BoundingBox2D,
  CadEngineAdapter,
  CadEngineCallbacks,
  CadWarning,
  DocumentTabItem,
  DrawingInfo,
  DwgReaderAdapter,
  DwgReaderStatus,
  DwgWriterAdapter,
  DwgWriterStatus,
  DxfExportResult,
  EntityEditableFields,
  EntityPropertyPatch,
  LayerInfo,
  LayoutTabInfo,
  OsnapModeKey,
  OsnapPointResult,
  OsnapSettings,
  Point2D,
  SelectedEntityInfo,
  UndoRedoState,
  ViewInteractionMode
} from '../../shared/types'
import { DxfReaderAdapter } from '../dxf-reader'
import { DxfWriterAdapter } from '../dxf-writer'
import { ErrorHandlingService, isUnsupportedEntityType } from '../error-handling'
import { aciToHex, formatUnits } from '../geometry-operations'
import { extractEntityInfo } from '../properties'
import { UndoRedoService, type UndoableCommand } from '../undo-redo'
import {
  BLANK_METRIC_DXF,
  buildMirrorMatrix,
  buildRotateAboutMatrix,
  buildScaleAboutMatrix,
  buildTranslateMatrix,
  createArcEntity,
  createCircleEntity,
  createLineEntity,
  createMTextEntity,
  createOffsetEntity,
  createPolylineEntity,
  createRectangleEntity,
  createTextEntity,
  extractPreviewShapesFromEntity,
  findEntitiesByIds,
  findEntityById,
  getEntityEditableFields,
  makeAppendEntityCommand,
  makeCopyEntitiesCommand,
  makeEraseEntitiesCommand,
  makeExtendLineCommand,
  makePropertyEditCommand,
  makeTransformEntitiesCommand,
  makeTrimLineCommand
} from './entity-ops'

const OSNAP_KEY_TO_ACDB: Record<OsnapModeKey, AcDbOsnapMode> = {
  endpoint: AcDbOsnapMode.EndPoint,
  midpoint: AcDbOsnapMode.MidPoint,
  center: AcDbOsnapMode.Center,
  node: AcDbOsnapMode.Node,
  quadrant: AcDbOsnapMode.Quadrant,
  intersection: AcDbOsnapMode.Intersection,
  insertion: AcDbOsnapMode.Insertion,
  perpendicular: AcDbOsnapMode.Perpendicular,
  tangent: AcDbOsnapMode.Tangent,
  nearest: AcDbOsnapMode.Nearest
}

const ACDB_TO_OSNAP_KEY: Record<number, OsnapModeKey> = {
  [AcDbOsnapMode.EndPoint]: 'endpoint',
  [AcDbOsnapMode.MidPoint]: 'midpoint',
  [AcDbOsnapMode.Center]: 'center',
  [AcDbOsnapMode.Node]: 'node',
  [AcDbOsnapMode.Quadrant]: 'quadrant',
  [AcDbOsnapMode.Intersection]: 'intersection',
  [AcDbOsnapMode.Insertion]: 'insertion',
  [AcDbOsnapMode.Perpendicular]: 'perpendicular',
  [AcDbOsnapMode.Tangent]: 'tangent',
  [AcDbOsnapMode.Nearest]: 'nearest'
}

interface DocMeta {
  id: string
  fileName: string
  format: 'dxf' | 'dwg'
  loadTimeMs: number
  isDirty: boolean
  history: UndoRedoService
  info: DrawingInfo
  docRef: AcApDocument
}

export class MLightCadEngineAdapter implements CadEngineAdapter {
  private docManager: AcApDocManager | null = null
  private callbacks: CadEngineCallbacks = {}
  private readonly errors = new ErrorHandlingService()
  private readonly dxfReader = new DxfReaderAdapter()
  private readonly dxfWriter = new DxfWriterAdapter(this.errors)
  private readonly dwgReader: DwgReaderAdapter
  private readonly dwgWriter: DwgWriterAdapter

  private readonly docMetaById = new Map<string, DocMeta>()
  private activeDocId: string | null = null
  private containerEl: HTMLElement | null = null
  private currentMode: ViewInteractionMode = 'select'
  private listenersBound = false
  private osnapSettings: OsnapSettings = {
    enabled: true,
    modes: ['endpoint', 'midpoint', 'center', 'quadrant', 'intersection', 'insertion'],
    aperturePx: 14
  }

  constructor(options: { dwgReader: DwgReaderAdapter; dwgWriter: DwgWriterAdapter }) {
    this.dwgReader = options.dwgReader
    this.dwgWriter = options.dwgWriter
  }

  async initialize(container: HTMLElement, callbacks: CadEngineCallbacks): Promise<void> {
    this.callbacks = callbacks
    this.containerEl = container

    this.dxfReader.ensureRegistered()
    await this.dwgReader.register()

    const assetBase = import.meta.env.BASE_URL || '/'
    const dm = AcApDocManager.createInstance({
      container,
      autoResize: true,
      // Strict offline mode: overrides hardcoded jsDelivr CDN default.
      baseUrl: `${assetBase}cad-data/`,
      preloadDefaultFonts: false,
      useMainThreadDraw: true,
      webworkerFileUrls: {
        mtextRender: `${assetBase}workers/mtext-renderer-worker.js`,
        dwgParser: this.dwgReader.workerUrl
      },
      checkWorkersOnInit: false,
      openFileProgressShowBrand: false,
      // Hide built-in export commands so our guarded Save As DXF flow is the single source of truth.
      disableExport: true
    })

    if (!dm) {
      throw new Error('Failed to initialize MLightCAD AcApDocManager.')
    }

    this.docManager = dm
    await this.configureLocalOfflineFonts(dm)
    this.setOsnapSettings(this.osnapSettings)
    this.bindViewListeners()
  }

  private async configureLocalOfflineFonts(dm: AcApDocManager): Promise<void> {
    const assetBase = import.meta.env.BASE_URL || '/'
    const fontManager = FontManager.instance
    fontManager.baseUrl = `${assetBase}cad-data/`
    fontManager.setDefaultFonts(['dejavusans', 'dejavusansmono'])
    fontManager.setSymbolFonts(['dejavusans'])
    fontManager.setFontMapping({
      simsun: 'dejavusans',
      simplex: 'dejavusansmono',
      'simplex.shx': 'dejavusansmono',
      txt: 'dejavusansmono',
      'txt.shx': 'dejavusansmono',
      romans: 'dejavusansmono',
      'romans.shx': 'dejavusansmono',
      isocp: 'dejavusansmono',
      'isocp.shx': 'dejavusansmono',
      amgdt: 'dejavusans',
      'amgdt.shx': 'dejavusans',
      gdt: 'dejavusans',
      'gdt.shx': 'dejavusans',
      arial: 'dejavusans',
      'arial.ttf': 'dejavusans',
      calibri: 'dejavusans',
      'times new roman': 'dejavusans',
      standard: 'dejavusans'
    })

    fontManager.events.fontNotFound.addEventListener((args) => {
      if (args.fontName) {
        this.callbacks.onWarning?.(
          this.errors.createWarning(
            'FONT_FALLBACK',
            'warning',
            `Font "${args.fontName}" is not bundled locally; falling back to local DejaVuSans/DejaVuSansMono. Add licensed SHX/TTF fonts to public/cad-data/fonts/ if exact metrics are required.`
          )
        )
      }
    })

    try {
      await dm.loadDefaultFonts(['dejavusans', 'dejavusansmono'])
    } catch (err) {
      this.callbacks.onWarning?.(
        this.errors.createWarning(
          'FONT_LOAD_ERROR',
          'warning',
          `Failed to preload local offline fonts: ${err instanceof Error ? err.message : String(err)}`
        )
      )
    }
  }

  dispose(): void {
    this.docMetaById.clear()
    this.activeDocId = null
    this.containerEl = null
    this.docManager = null
    this.listenersBound = false
  }

  async newBlankDrawing(fileName = 'untitled.dxf'): Promise<DrawingInfo> {
    const buffer = new TextEncoder().encode(BLANK_METRIC_DXF).buffer
    return this.openFile(fileName, buffer)
  }

  async openFile(fileName: string, data: ArrayBuffer): Promise<DrawingInfo> {
    const dm = this.requireDocManager()
    const ext = fileName.split('.').pop()?.toLowerCase()
    if (ext !== 'dxf' && ext !== 'dwg') {
      throw new Error(`Unsupported file extension ".${ext ?? ''}". Only .dwg and .dxf files are supported.`)
    }
    if (ext === 'dxf') {
      this.dxfReader.validateBuffer(data)
    }
    if (ext === 'dwg' && !this.dwgReader.isAvailable()) {
      throw new Error('DWG reader adapter is not registered.')
    }

    const started = performance.now()
    this.callbacks.onProgress?.({
      stage: 'PARSE',
      percentage: 10,
      message: `Reading ${fileName} locally${ext === 'dwg' ? ' in Web Worker' : ''}…`
    })

    const ok = await dm.openDocument(fileName, data, {
      // Stage 2 enables 2D editing on the common CAD document model.
      mode: AcEdOpenMode.Write,
      drawNoPlotLayers: true
    })

    if (!ok) {
      throw new Error(`Unable to open "${fileName}". Verify the file is a valid ${ext.toUpperCase()} drawing.`)
    }

    const doc = dm.curDocument
    const db = doc?.database
    if (!doc || !db) {
      throw new Error(`Opened "${fileName}", but no CAD database was created.`)
    }

    const loadTimeMs = Math.round(performance.now() - started)
    const id = doc.docTitle ? `${fileName}::${Date.now()}` : `doc-${Date.now()}`
    const info = this.extractDrawingInfo(db, id, fileName, ext, loadTimeMs)

    this.docMetaById.set(id, {
      id,
      fileName,
      format: ext,
      loadTimeMs,
      isDirty: false,
      history: new UndoRedoService(200),
      info,
      docRef: doc
    })
    this.activeDocId = id

    // Re-bind listeners in case the active view was initialized lazily on first document open.
    this.bindViewListeners()
    this.zoomExtents()

    this.callbacks.onProgress?.({
      stage: 'END',
      percentage: 100,
      message: `Loaded ${fileName} (${info.entityCount} entities in ${loadTimeMs} ms)`
    })
    this.callbacks.onDocumentsChange?.(this.getOpenTabs())
    this.callbacks.onHistoryChange?.(this.getHistoryState())
    this.callbacks.onSelectionChange?.([])

    for (const w of info.warnings) {
      this.callbacks.onWarning?.(w)
    }

    return info
  }

  async activateDocument(documentId: string): Promise<DrawingInfo | null> {
    const dm = this.requireDocManager()
    const meta = this.docMetaById.get(documentId)
    if (!meta) return null

    const ok = await dm.activateDocument(meta.docRef)
    if (!ok) return null

    this.activeDocId = documentId
    this.callbacks.onDocumentsChange?.(this.getOpenTabs())
    this.callbacks.onHistoryChange?.(this.getHistoryState())
    this.callbacks.onSelectionChange?.(this.getSelection())
    return meta.info
  }

  async closeDocument(documentId: string): Promise<DocumentTabItem[]> {
    const dm = this.requireDocManager()
    const meta = this.docMetaById.get(documentId)
    if (!meta) return this.getOpenTabs()

    try {
      await dm.closeDocument(meta.docRef)
    } catch {
      // Allow UI cleanup even if engine already released the doc
    }
    this.docMetaById.delete(documentId)

    if (this.activeDocId === documentId) {
      const remaining = [...this.docMetaById.values()]
      const next = remaining[remaining.length - 1] ?? null
      this.activeDocId = next?.id ?? null
      if (next) {
        try {
          await dm.activateDocument(next.docRef)
        } catch {
          // ignore
        }
      }
    }

    const tabs = this.getOpenTabs()
    this.callbacks.onDocumentsChange?.(tabs)
    this.callbacks.onHistoryChange?.(this.getHistoryState())
    this.callbacks.onSelectionChange?.(this.getSelection())
    return tabs
  }

  getOpenTabs(): DocumentTabItem[] {
    return [...this.docMetaById.values()].map((m) => ({
      id: m.id,
      fileName: m.fileName,
      format: m.format,
      isActive: m.id === this.activeDocId,
      isDirty: m.isDirty,
      entityCount: m.info.entityCount
    }))
  }

  getActiveDrawingInfo(): DrawingInfo | null {
    if (!this.activeDocId) return null
    return this.docMetaById.get(this.activeDocId)?.info ?? null
  }

  getLayers(): LayerInfo[] {
    const db = this.getActiveDatabase()
    if (!db) return []
    const layers: LayerInfo[] = []
    for (const layer of db.tables.layerTable.newIterator()) {
      const aci = layer.color?.colorIndex ?? 7
      layers.push({
        name: layer.name,
        colorIndex: aci,
        hexColor: aciToHex(aci),
        isOff: layer.isOff,
        isFrozen: layer.isFrozen,
        isLocked: layer.isLocked
      })
    }
    return layers.sort((a, b) => a.name.localeCompare(b.name))
  }

  setLayerVisibility(layerName: string, visible: boolean): boolean {
    const dm = this.docManager
    const db = this.getActiveDatabase()
    if (!dm || !db) return false

    const layer = db.tables.layerTable.getAt(layerName)
    if (!layer) return false

    const isOff = !visible
    layer.isOff = isOff
    try {
      dm.curView.updateLayer(layer, { isOff })
    } catch {
      // Fallback: property updated on record
    }
    return true
  }

  getLayouts(): LayoutTabInfo[] {
    const db = this.getActiveDatabase()
    if (!db) return []
    return this.readLayoutsFromDatabase(db)
  }

  switchLayout(layoutName: string): boolean {
    const dm = this.docManager
    const db = this.getActiveDatabase()
    const meta = this.getActiveMeta()
    if (!dm || !db || !meta) return false

    const layouts = this.readLayoutsFromDatabase(db)
    const target = layouts.find(
      (l) => l.name.toLowerCase() === layoutName.trim().toLowerCase()
    )
    if (!target) return false

    const view = dm.curView
    const btrId = target.blockTableRecordId

    try {
      db.currentSpaceId = btrId
      db.alignTilemodeToCurrentSpace()
    } catch {
      // continue to view activation
    }

    try {
      view.ensureLayoutView(btrId)
      view.activeLayoutBtrId = btrId
      if (typeof view.ensureLayoutEntitiesLoaded === 'function') {
        void view.ensureLayoutEntitiesLoaded(btrId)
      }
      view.zoomToFitDrawing(undefined, btrId)
    } catch {
      try {
        dm.setActiveLayout(view, db)
        view.zoomToFitDrawing()
      } catch {
        // non-fatal
      }
    }

    meta.info = this.extractDrawingInfo(db, meta.id, meta.fileName, meta.format, meta.loadTimeMs)
    this.callbacks.onSelectionChange?.(this.getSelection())
    return true
  }

  private readLayoutsFromDatabase(db: AcDbDatabase): LayoutTabInfo[] {
    const modelSpaceId = db.tables.blockTable.modelSpace.objectId
    const currentSpaceId = db.currentSpaceId || modelSpaceId
    const list: LayoutTabInfo[] = []

    try {
      for (const layout of db.objects.layout.newIterator()) {
        const btrId = layout.blockTableRecordId
        if (!btrId) continue
        const name = layout.layoutName || (btrId === modelSpaceId ? 'Model' : 'Layout')
        const isModel = name.toLowerCase() === 'model' || btrId === modelSpaceId
        list.push({
          name,
          blockTableRecordId: btrId,
          isModel,
          tabOrder: isModel ? -1 : (layout.tabOrder ?? list.length),
          isActive: btrId === currentSpaceId
        })
      }
    } catch {
      // fallback if layout dictionary is unavailable
    }

    if (list.length === 0) {
      list.push({
        name: 'Model',
        blockTableRecordId: modelSpaceId,
        isModel: true,
        tabOrder: -1,
        isActive: true
      })
    }

    list.sort((a, b) => a.tabOrder - b.tabOrder || a.name.localeCompare(b.name))
    return list
  }

  getSelection(): SelectedEntityInfo[] {
    const dm = this.docManager
    const db = this.getActiveDatabase()
    if (!dm || !db) return []

    const ids = dm.curView?.selectionSet?.ids ?? []
    const units = formatUnits(db.insunits)
    const items: SelectedEntityInfo[] = []

    const modelSpace = db.tables.blockTable.modelSpace
    const entityMap = new Map<string, AcDbEntity>()
    for (const entity of modelSpace.newIterator()) {
      if (ids.includes(entity.objectId)) {
        entityMap.set(entity.objectId, entity)
      }
    }

    for (const id of ids) {
      const entity = entityMap.get(id)
      if (entity) {
        items.push(extractEntityInfo(entity, units))
      }
    }

    return items
  }

  clearSelection(): void {
    try {
      this.docManager?.curView?.selectionSet?.clear()
    } catch {
      // ignore
    }
    this.callbacks.onSelectionChange?.([])
  }

  setInteractionMode(mode: ViewInteractionMode): void {
    this.currentMode = mode
    const view = this.docManager?.curView
    if (!view) return
    if (mode === 'pan') {
      view.mode = AcEdViewMode.PAN
    } else {
      view.mode = AcEdViewMode.SELECTION
    }
  }

  zoomIn(): void {
    this.zoomByFactor(0.75)
  }

  zoomOut(): void {
    this.zoomByFactor(1.33)
  }

  zoomAtPoint(clientX: number, clientY: number, factor: number): void {
    const view = this.docManager?.curView
    const el = this.containerEl
    if (!view || !el || !Number.isFinite(factor) || factor <= 0) return
    const rect = el.getBoundingClientRect()
    const w = el.clientWidth || rect.width || 800
    const h = el.clientHeight || rect.height || 600
    const localX = clientX - rect.left
    const localY = clientY - rect.top
    try {
      const anchor = view.screenToWorld({ x: localX, y: localY })
      const p1 = view.screenToWorld({ x: 0, y: 0 })
      const p2 = view.screenToWorld({ x: w, y: h })
      const minX = Math.min(p1.x, p2.x)
      const maxX = Math.max(p1.x, p2.x)
      const minY = Math.min(p1.y, p2.y)
      const maxY = Math.max(p1.y, p2.y)

      const nextMinX = anchor.x - (anchor.x - minX) * factor
      const nextMaxX = anchor.x + (maxX - anchor.x) * factor
      const nextMinY = anchor.y - (anchor.y - minY) * factor
      const nextMaxY = anchor.y + (maxY - anchor.y) * factor

      if (nextMaxX > nextMinX && nextMaxY > nextMinY) {
        view.zoomTo(new AcGeBox2d({ x: nextMinX, y: nextMinY }, { x: nextMaxX, y: nextMaxY }), 0)
      }
    } catch {
      // ignore if camera not initialized yet
    }
  }

  panByScreenDelta(dxPx: number, dyPx: number): void {
    const view = this.docManager?.curView
    const el = this.containerEl
    if (!view || !el) return
    const w = el.clientWidth || 800
    const h = el.clientHeight || 600
    try {
      const p1 = view.screenToWorld({ x: 0, y: 0 })
      const p2 = view.screenToWorld({ x: w, y: h })
      const worldPerPxX = (p2.x - p1.x) / w
      const worldPerPxY = (p2.y - p1.y) / h
      const shiftX = -dxPx * worldPerPxX
      const shiftY = -dyPx * worldPerPxY
      const minX = Math.min(p1.x, p2.x) + shiftX
      const maxX = Math.max(p1.x, p2.x) + shiftX
      const minY = Math.min(p1.y, p2.y) + shiftY
      const maxY = Math.max(p1.y, p2.y) + shiftY
      view.zoomTo(new AcGeBox2d({ x: minX, y: minY }, { x: maxX, y: maxY }), 0)
    } catch {
      // ignore if camera not initialized yet
    }
  }

  zoomExtents(): void {
    try {
      this.docManager?.curView?.zoomToFitDrawing()
    } catch {
      // ignore
    }
  }

  zoomWindow(box: BoundingBox2D): void {
    const view = this.docManager?.curView
    if (!view) return
    const geBox = new AcGeBox2d({ x: box.minX, y: box.minY }, { x: box.maxX, y: box.maxY })
    if (!geBox.isEmpty()) {
      view.zoomTo(geBox, 0.05)
    }
  }

  resetView(): void {
    this.setInteractionMode('select')
    this.clearSelection()
    this.zoomExtents()
  }

  setGridVisible(_visible: boolean): void {
    // Grid overlay is rendered cleanly by the UI viewport layer synced with WCS status.
  }

  setCrosshairVisible(_visible: boolean): void {
    // Crosshair cursor styling is managed cleanly by the viewport CSS overlay.
  }

  getBackgroundTheme(): 'black' | 'white' {
    const view = this.docManager?.curView
    const db = this.getActiveDatabase()
    if (!view || !db) return 'black'
    try {
      const isModelSpace = view.activeLayoutBtrId === view.modelSpaceBtrId
      const varName = isModelSpace ? 'MODELBKCOLOR' : 'PAPERBKCOLOR'
      const raw = AcDbSysVarManager.instance().getVar(varName, db)
      if (typeof raw === 'number') {
        const r = (raw >> 16) & 0xff
        const g = (raw >> 8) & 0xff
        const b = raw & 0xff
        return r + g + b > 382 ? 'white' : 'black'
      }
    } catch {
      // default to black if sysvar unavailable
    }
    return 'black'
  }

  setBackgroundTheme(theme: 'black' | 'white'): 'black' | 'white' {
    const view = this.docManager?.curView
    const db = this.getActiveDatabase()
    if (!view || !db) return theme
    try {
      if (view.readingModeEnabled) {
        view.toggleReadingMode()
      }
      const isModelSpace = view.activeLayoutBtrId === view.modelSpaceBtrId
      const varName = isModelSpace ? 'MODELBKCOLOR' : 'PAPERBKCOLOR'
      const sysVarManager = AcDbSysVarManager.instance()
      const color = theme === 'white' ? 0xffffff : 0x000000
      sysVarManager.setVar(varName, color, db)
    } catch {
      // non-fatal
    }
    return theme
  }

  toggleBackgroundTheme(): 'black' | 'white' {
    const next = this.getBackgroundTheme() === 'white' ? 'black' : 'white'
    return this.setBackgroundTheme(next)
  }

  setOsnapSettings(settings: OsnapSettings): void {
    this.osnapSettings = {
      enabled: settings.enabled,
      modes: [...settings.modes],
      aperturePx: Math.max(6, Math.min(40, Math.round(settings.aperturePx)))
    }
    const acdbModes = this.osnapSettings.enabled
      ? this.osnapSettings.modes.map((k) => OSNAP_KEY_TO_ACDB[k])
      : []
    AcApSettingManager.instance.osnapModes = acdbOsnapModesToMask(acdbModes)
  }

  resolveOsnap(clientX: number, clientY: number, lastPoint?: Point2D): OsnapPointResult | null {
    if (!this.osnapSettings.enabled || this.osnapSettings.modes.length === 0) {
      return null
    }
    const view = this.docManager?.curView
    const el = this.containerEl
    if (!view || !el || !this.getActiveDatabase()) {
      return null
    }
    const rect = el.getBoundingClientRect()
    const screenPt = { x: clientX - rect.left, y: clientY - rect.top }
    try {
      const cursorWcs = view.screenToWorld(screenPt)
      const snapped = view.osnapResolver.resolve({
        cursorWcs,
        lastPoint: lastPoint ? { x: lastPoint.x, y: lastPoint.y, z: 0 } : undefined,
        hitRadiusPx: this.osnapSettings.aperturePx
      })
      if (!snapped) return null
      const modeKey = ACDB_TO_OSNAP_KEY[snapped.type]
      if (!modeKey) return null
      const snappedScreen = view.worldToScreen({ x: snapped.x, y: snapped.y })
      return {
        x: snapped.x,
        y: snapped.y,
        z: snapped.z ?? 0,
        mode: modeKey,
        screenX: snappedScreen.x,
        screenY: snappedScreen.y
      }
    } catch {
      return null
    }
  }

  worldToScreen(point: Point2D): Point2D | null {
    const view = this.docManager?.curView
    if (!view) return null
    try {
      const pt = view.worldToScreen(point)
      return { x: pt.x, y: pt.y }
    } catch {
      return null
    }
  }

  getEditableFields(objectId: string): EntityEditableFields | null {
    const db = this.getActiveDatabase()
    if (!db) return null
    const entity = findEntityById(db, objectId)
    return entity ? getEntityEditableFields(entity) : null
  }

  applyPropertyEdit(objectId: string, patch: EntityPropertyPatch): boolean {
    const db = this.getActiveDatabase()
    const meta = this.getActiveMeta()
    if (!db || !meta) return false
    const entity = findEntityById(db, objectId)
    if (!entity) return false

    this.commitCommand(meta, makePropertyEditCommand(db, entity, patch))
    this.syncEntityUpdateToView([entity])
    this.callbacks.onSelectionChange?.(this.getSelection())
    return true
  }

  pickEntityAt(clientX: number, clientY: number): string | null {
    const view = this.docManager?.curView
    const el = this.containerEl
    if (!view || !el) return null
    const rect = el.getBoundingClientRect()
    try {
      const world = view.screenToWorld({ x: clientX - rect.left, y: clientY - rect.top })
      // Use a generous 12px hit radius so thin lines/arcs are easy to grab.
      const hits = view.pick(world, 12)
      const valid = (hits ?? []).find(
        (h) => h.id && (h.children === undefined || h.children.length > 0)
      )
      return valid?.id ?? hits?.[0]?.id ?? null
    } catch {
      return null
    }
  }

  getEntityPreviewShapes(ids: string[]) {
    const db = this.getActiveDatabase()
    if (!db || ids.length === 0) return []
    const entities = findEntitiesByIds(db, ids)
    const shapes = []
    for (const e of entities) {
      shapes.push(...extractPreviewShapesFromEntity(e))
    }
    return shapes
  }

  drawLine(start: Point2D, end: Point2D, layer = '0'): string {
    const { db, meta } = this.requireActiveDoc()
    const entity = createLineEntity(start, end, layer)
    this.commitCommand(meta, makeAppendEntityCommand(db, entity, 'Draw LINE'))
    return entity.objectId
  }

  drawPolyline(points: Point2D[], closed = false, layer = '0'): string {
    const { db, meta } = this.requireActiveDoc()
    const entity = createPolylineEntity(points, closed, layer)
    this.commitCommand(meta, makeAppendEntityCommand(db, entity, 'Draw POLYLINE'))
    return entity.objectId
  }

  drawCircle(center: Point2D, radius: number, layer = '0'): string {
    const { db, meta } = this.requireActiveDoc()
    const entity = createCircleEntity(center, radius, layer)
    this.commitCommand(meta, makeAppendEntityCommand(db, entity, 'Draw CIRCLE'))
    return entity.objectId
  }

  drawArc(
    center: Point2D,
    radius: number,
    startAngleRad: number,
    endAngleRad: number,
    layer = '0'
  ): string {
    const { db, meta } = this.requireActiveDoc()
    const entity = createArcEntity(center, radius, startAngleRad, endAngleRad, layer)
    this.commitCommand(meta, makeAppendEntityCommand(db, entity, 'Draw ARC'))
    return entity.objectId
  }

  drawRectangle(p1: Point2D, p2: Point2D, layer = '0'): string {
    const { db, meta } = this.requireActiveDoc()
    const entity = createRectangleEntity(p1, p2, layer)
    this.commitCommand(meta, makeAppendEntityCommand(db, entity, 'Draw RECTANGLE'))
    return entity.objectId
  }

  drawText(position: Point2D, text: string, height: number, layer = '0'): string {
    const { db, meta } = this.requireActiveDoc()
    const entity = createTextEntity(position, text, height, layer)
    this.commitCommand(meta, makeAppendEntityCommand(db, entity, 'Draw TEXT'))
    return entity.objectId
  }

  drawMText(position: Point2D, text: string, height: number, width = 1200, layer = '0'): string {
    const { db, meta } = this.requireActiveDoc()
    const entity = createMTextEntity(position, text, height, width, layer)
    this.commitCommand(meta, makeAppendEntityCommand(db, entity, 'Draw MTEXT'))
    return entity.objectId
  }

  moveEntities(ids: string[], dx: number, dy: number): number {
    const { db, meta } = this.requireActiveDoc()
    const entities = findEntitiesByIds(db, ids)
    if (entities.length === 0) return 0
    const matrix = buildTranslateMatrix(dx, dy)
    this.commitCommand(meta, makeTransformEntitiesCommand(db, entities, matrix, `Move ${entities.length} object(s)`))
    this.syncEntityUpdateToView(entities)
    this.callbacks.onSelectionChange?.(this.getSelection())
    return entities.length
  }

  copyEntities(ids: string[], dx: number, dy: number): number {
    const { db, meta } = this.requireActiveDoc()
    const entities = findEntitiesByIds(db, ids)
    if (entities.length === 0) return 0
    const matrix = buildTranslateMatrix(dx, dy)
    const copies = entities.map((e) => e.getTransformedCopy(matrix))
    this.commitCommand(meta, makeCopyEntitiesCommand(db, copies, `Copy ${copies.length} object(s)`))
    this.syncEntityAddToView(copies)
    return copies.length
  }

  rotateEntities(ids: string[], center: Point2D, angleDeg: number): number {
    const { db, meta } = this.requireActiveDoc()
    const entities = findEntitiesByIds(db, ids)
    if (entities.length === 0) return 0
    const matrix = buildRotateAboutMatrix(center, angleDeg)
    this.commitCommand(meta, makeTransformEntitiesCommand(db, entities, matrix, `Rotate ${entities.length} object(s)`))
    this.syncEntityUpdateToView(entities)
    this.callbacks.onSelectionChange?.(this.getSelection())
    return entities.length
  }

  mirrorEntities(ids: string[], p1: Point2D, p2: Point2D): number {
    const { db, meta } = this.requireActiveDoc()
    const entities = findEntitiesByIds(db, ids)
    const matrix = buildMirrorMatrix(p1, p2)
    if (entities.length === 0 || !matrix) return 0
    const copies = entities.map((e) => e.getTransformedCopy(matrix))
    this.commitCommand(meta, makeCopyEntitiesCommand(db, copies, `Mirror ${copies.length} object(s)`))
    this.syncEntityAddToView(copies)
    return copies.length
  }

  scaleEntities(ids: string[], base: Point2D, factor: number): number {
    if (!Number.isFinite(factor) || factor <= 1e-6) return 0
    const { db, meta } = this.requireActiveDoc()
    const entities = findEntitiesByIds(db, ids)
    if (entities.length === 0) return 0
    const matrix = buildScaleAboutMatrix(base, factor)
    this.commitCommand(meta, makeTransformEntitiesCommand(db, entities, matrix, `Scale ${entities.length} object(s)`))
    this.syncEntityUpdateToView(entities)
    this.callbacks.onSelectionChange?.(this.getSelection())
    return entities.length
  }

  offsetEntity(id: string, sidePoint: Point2D, distance: number): string | null {
    const { db, meta } = this.requireActiveDoc()
    const src = findEntityById(db, id)
    if (!src) return null
    const off = createOffsetEntity(src, sidePoint, distance)
    if (!off) return null
    this.commitCommand(meta, makeAppendEntityCommand(db, off, 'Offset entity'))
    this.syncEntityAddToView([off])
    return off.objectId
  }

  trimLineAt(id: string, pickPoint: Point2D): boolean {
    const { db, meta } = this.requireActiveDoc()
    const entity = findEntityById(db, id)
    if (!(entity instanceof AcDbLine)) return false
    const cmd = makeTrimLineCommand(db, entity, pickPoint)
    if (!cmd) return false
    this.commitCommand(meta, cmd)
    this.syncEntityUpdateToView([entity])
    return true
  }

  extendLineAt(id: string, pickPoint: Point2D): boolean {
    const { db, meta } = this.requireActiveDoc()
    const entity = findEntityById(db, id)
    if (!(entity instanceof AcDbLine)) return false
    const cmd = makeExtendLineCommand(db, entity, pickPoint)
    if (!cmd) return false
    this.commitCommand(meta, cmd)
    this.syncEntityUpdateToView([entity])
    return true
  }

  deleteEntities(ids: string[]): number {
    const { db, meta } = this.requireActiveDoc()
    const entities = findEntitiesByIds(db, ids)
    if (entities.length === 0) return 0
    this.commitCommand(meta, makeEraseEntitiesCommand(db, entities))
    this.syncEntityRemoveFromView(entities)
    this.clearSelection()
    return entities.length
  }

  undo(): string | null {
    const meta = this.getActiveMeta()
    if (!meta) return null
    const cmd = meta.history.undo()
    if (!cmd) return null
    this.regenActiveDatabase()
    this.refreshAfterModelMutation(meta)
    return cmd.label
  }

  redo(): string | null {
    const meta = this.getActiveMeta()
    if (!meta) return null
    const cmd = meta.history.redo()
    if (!cmd) return null
    this.regenActiveDatabase()
    this.refreshAfterModelMutation(meta)
    return cmd.label
  }

  private syncEntityAddToView(entities: AcDbEntity[]): void {
    try {
      this.docManager?.curView?.addEntity(entities)
    } catch {
      // fallback to regen if view rejects duplicate add
    }
  }

  private syncEntityUpdateToView(entities: AcDbEntity[]): void {
    try {
      this.docManager?.curView?.updateEntity(entities)
    } catch {
      this.regenActiveDatabase()
    }
  }

  private syncEntityRemoveFromView(entities: AcDbEntity[]): void {
    try {
      this.docManager?.curView?.removeEntity(entities)
    } catch {
      this.regenActiveDatabase()
    }
  }

  private regenActiveDatabase(): void {
    const db = this.getActiveDatabase()
    if (!db) return
    try {
      void db.regen()
    } catch {
      // non-fatal
    }
  }

  getHistoryState(): UndoRedoState {
    const meta = this.getActiveMeta()
    if (!meta) {
      return { canUndo: false, canRedo: false, undoLabel: null, redoLabel: null }
    }
    return meta.history.getState()
  }

  markDocumentSaved(): void {
    const meta = this.getActiveMeta()
    if (!meta) return
    meta.isDirty = false
    this.callbacks.onDocumentsChange?.(this.getOpenTabs())
  }

  private getActiveMeta(): DocMeta | null {
    if (!this.activeDocId) return null
    return this.docMetaById.get(this.activeDocId) ?? null
  }

  private requireActiveDoc(): { db: AcDbDatabase; meta: DocMeta } {
    const db = this.getActiveDatabase()
    const meta = this.getActiveMeta()
    if (!db || !meta) {
      throw new Error('No drawing is currently open.')
    }
    return { db, meta }
  }

  private commitCommand(meta: DocMeta, cmd: UndoableCommand): void {
    meta.history.execute(cmd)
    meta.isDirty = true
    this.refreshAfterModelMutation(meta)
  }

  private refreshAfterModelMutation(meta: DocMeta): void {
    const db = this.getActiveDatabase()
    if (db) {
      meta.info = this.extractDrawingInfo(db, meta.id, meta.fileName, meta.format, meta.loadTimeMs)
    }
    this.callbacks.onHistoryChange?.(this.getHistoryState())
    this.callbacks.onDocumentsChange?.(this.getOpenTabs())
    this.callbacks.onSelectionChange?.(this.getSelection())
  }

  executeCommand(rawCommand: string): string {
    const cmd = rawCommand.trim().toUpperCase()
    if (!cmd) return ''

    switch (cmd) {
      case 'ZE':
      case 'ZOOM E':
      case 'EXTENTS':
        this.zoomExtents()
        return 'Zoomed to drawing extents.'
      case 'ZI':
      case 'ZOOM IN':
        this.zoomIn()
        return 'Zoomed in.'
      case 'ZO':
      case 'ZOOM OUT':
        this.zoomOut()
        return 'Zoomed out.'
      case 'PAN':
      case 'P':
        this.setInteractionMode('pan')
        return 'Switched to Pan mode (middle-drag also pans anytime).'
      case 'SELECT':
      case 'SEL':
      case 'ESC':
        this.setInteractionMode('select')
        return 'Switched to Select mode (left-to-right = window, right-to-left = crossing).'
      case 'DIST':
      case 'MEASURE':
      case 'DI':
        this.setInteractionMode('measure')
        return 'Measure mode: click two points in the drawing to measure distance.'
      case 'INFO': {
        const info = this.getActiveDrawingInfo()
        if (!info) return 'No drawing open.'
        return `${info.fileName} | ${info.format.toUpperCase()} | ${info.entityCount} entities | ${info.layerCount} layers | ${info.blockCount} blocks | Units: ${info.units}`
      }
      case 'HELP':
      case '?':
        return 'Draw: LINE(L), POLYLINE(PL), CIRCLE(C), ARC(A), RECTANGLE(REC), TEXT(T), MTEXT(MT) | Modify: MOVE(M), COPY(CO), ROTATE(RO), MIRROR(MI), SCALE(SC), OFFSET(O), TRIM(TR), EXTEND(EX), DELETE(DEL) | Edit: UNDO(U), REDO | View: ZE, ZI, ZO, PAN, SELECT, DIST, OSNAP, ORTHO, GRID, INFO, CLEAR. Coordinates: x,y | @dx,dy | @dist<angle.'
      case 'CLEAR':
        this.clearSelection()
        return 'Selection cleared.'
      default:
        return `Unknown command "${cmd}". Type HELP for available commands.`
    }
  }

  exportActiveDxf(): DxfExportResult {
    const db = this.getActiveDatabase()
    const info = this.getActiveDrawingInfo()
    if (!db || !info) {
      throw new Error('No drawing is currently open to export.')
    }
    return this.dxfWriter.exportDatabase(db, info.fileName, info.unsupportedEntities)
  }

  getDwgReaderStatus(): DwgReaderStatus {
    return {
      id: this.dwgReader.id,
      displayName: this.dwgReader.displayName,
      license: this.dwgReader.license,
      available: this.dwgReader.isAvailable(),
      workerUrl: this.dwgReader.workerUrl
    }
  }

  getDwgWriterStatus(): DwgWriterStatus {
    return this.dwgWriter.getStatus()
  }

  screenToWorld(clientX: number, clientY: number): Point2D | null {
    const view = this.docManager?.curView
    const el = this.containerEl
    if (!view || !el) return null
    const rect = el.getBoundingClientRect()
    try {
      const world = view.screenToWorld({ x: clientX - rect.left, y: clientY - rect.top })
      return { x: world.x, y: world.y }
    } catch {
      return null
    }
  }

  private zoomByFactor(factor: number): void {
    const view = this.docManager?.curView
    const el = this.containerEl
    if (!view || !el) return
    const w = el.clientWidth || 800
    const h = el.clientHeight || 600
    try {
      const p1 = view.screenToWorld({ x: 0, y: 0 })
      const p2 = view.screenToWorld({ x: w, y: h })
      const cx = (p1.x + p2.x) / 2
      const cy = (p1.y + p2.y) / 2
      const halfW = (Math.abs(p2.x - p1.x) / 2) * factor
      const halfH = (Math.abs(p2.y - p1.y) / 2) * factor
      if (halfW > 0 && halfH > 0) {
        view.zoomTo(new AcGeBox2d({ x: cx - halfW, y: cy - halfH }, { x: cx + halfW, y: cy + halfH }), 0)
      }
    } catch {
      // ignore if camera not initialized yet
    }
  }

  private bindViewListeners(): void {
    if (this.listenersBound) return
    const view = this.docManager?.curView
    if (!view) return

    view.events.mouseMove.addEventListener((args) => {
      this.callbacks.onCursorMove?.({ x: args.x, y: args.y })
    })

    const selSet = view.selectionSet
    if (selSet?.events) {
      selSet.events.selectionAdded.addEventListener(() => {
        this.callbacks.onSelectionChange?.(this.getSelection())
      })
      selSet.events.selectionRemoved.addEventListener(() => {
        this.callbacks.onSelectionChange?.(this.getSelection())
      })
    }

    this.listenersBound = true
    if (this.currentMode === 'pan') {
      view.mode = AcEdViewMode.PAN
    }
  }

  private extractDrawingInfo(
    db: AcDbDatabase,
    documentId: string,
    fileName: string,
    format: 'dxf' | 'dwg',
    loadTimeMs: number
  ): DrawingInfo {
    const entityCountsByType: Record<string, number> = {}
    const unsupportedMap = new Map<string, { type: string; count: number; handles: string[] }>()
    const warnings: CadWarning[] = []
    let entityCount = 0

    for (const entity of db.tables.blockTable.modelSpace.newIterator()) {
      entityCount++
      const typeName = entity.dxfTypeName || entity.type || 'UNKNOWN'
      entityCountsByType[typeName] = (entityCountsByType[typeName] ?? 0) + 1

      if (isUnsupportedEntityType(typeName)) {
        const prev = unsupportedMap.get(typeName) ?? { type: typeName, count: 0, handles: [] }
        prev.count++
        if (prev.handles.length < 20) prev.handles.push(entity.objectId)
        unsupportedMap.set(typeName, prev)
      }
    }

    const unsupportedEntities = [...unsupportedMap.values()]
    for (const item of unsupportedEntities) {
      warnings.push(
        this.errors.createWarning(
          'UNSUPPORTED_ENTITY',
          'warning',
          `Detected ${item.count} unsupported/proxy entity "${item.type}". It is NOT silently removed in memory; verify before exporting DXF.`,
          { entityType: item.type }
        )
      )
    }

    let layerCount = 0
    for (const _layer of db.tables.layerTable.newIterator()) {
      layerCount++
    }

    const blockNames: string[] = []
    for (const blk of db.tables.blockTable.newIterator()) {
      if (blk.name && !blk.name.startsWith('*')) {
        blockNames.push(blk.name)
      }
    }

    let extents: BoundingBox2D | null = null
    try {
      const box = db.extents
      if (box && !box.isEmpty()) {
        extents = { minX: box.min.x, minY: box.min.y, maxX: box.max.x, maxY: box.max.y }
      }
    } catch {
      extents = null
    }

    const layouts = this.readLayoutsFromDatabase(db)
    const activeLayout = layouts.find((l) => l.isActive)?.name ?? 'Model'

    return {
      documentId,
      fileName,
      format,
      units: formatUnits(db.insunits),
      insunits: db.insunits,
      entityCount,
      entityCountsByType,
      layerCount,
      blockCount: blockNames.length,
      blockNames,
      unsupportedEntities,
      extents,
      activeLayout,
      layouts,
      loadTimeMs,
      warnings
    }
  }

  private requireDocManager(): AcApDocManager {
    if (!this.docManager) {
      throw new Error('CAD engine has not been initialized.')
    }
    return this.docManager
  }

  private getActiveDatabase(): AcDbDatabase | null {
    return this.docManager?.curDocument?.database ?? null
  }
}
