import {
  AcApDocManager,
  AcApSettingManager,
  AcEdOpenMode,
  AcEdViewMode,
  type AcApDocument
} from '@mlightcad/cad-simple-viewer'
import { FontManager } from '@mlightcad/mtext-renderer'
import { AcCmColor } from '@mlightcad/common'
import {
  AcDbLine,
  AcDbOsnapMode,
  AcDbSysVarManager,
  AcGeBox2d,
  acdbOsnapModesToMask,
  type AcDbDatabase,
  type AcDbEntity
} from '@mlightcad/data-model'
import type { AcGiLineWeight } from '@mlightcad/graphic-interface'
import type {
  BlockSummaryInfo,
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
  HatchOptions,
  LayerInfo,
  LayerPropertyPatch,
  LayoutTabInfo,
  OsnapModeKey,
  OsnapPointResult,
  OsnapSettings,
  Point2D,
  PreviewShape,
  PurgeResult,
  SelectedEntityInfo,
  UndoRedoState,
  ViewInteractionMode
} from '../../shared/types'
import { DxfReaderAdapter } from '../dxf-reader'
import { DxfWriterAdapter } from '../dxf-writer'
import { ErrorHandlingService, isUnsupportedEntityType } from '../error-handling'
import {
  aciToHex,
  formatUnits,
  STANDARD_LINETYPE_NAMES,
  STANDARD_TEXT_STYLE_NAMES
} from '../geometry-operations'
import { extractEntityInfo } from '../properties'
import { UndoRedoService, type UndoableCommand } from '../undo-redo'
import {
  BLANK_METRIC_DXF,
  buildMirrorMatrix,
  buildRotateAboutMatrix,
  buildScaleAboutMatrix,
  buildTranslateMatrix,
  collectDirectStretchPreviewShapes,
  collectStretchPreviewShapes,
  createAlignedDimensionEntity,
  createAngularDimensionEntity,
  createArcEntity,
  createArrowEntity,
  createCircleEntity,
  createDiametricDimensionEntity,
  createHatchFromEntity,
  createHatchFromPoints,
  createLinearDimensionEntity,
  createLineEntity,
  createMLeaderEntity,
  createMTextEntity,
  createOffsetEntity,
  createPolylineEntity,
  createRadialDimensionEntity,
  createRectangleEntity,
  createTextEntity,
  createXlineEntity,
  ensureDimArrowResources,
  ensureLinetypeExists,
  extractPreviewShapesFromEntity,
  findEntitiesByIds,
  findEntityById,
  getEntityEditableFields,
  isArrowOrLeaderEntity,
  listUserBlocks,
  makeAppendDimensionCommand,
  makeAppendEntityCommand,
  makeCopyEntitiesCommand,
  makeDirectStretchCommand,
  makeEraseEntitiesCommand,
  makeExtendLineCommand,
  makeFilletLinesCommand,
  makeMatchPropertiesCommand,
  makePropertyEditCommand,
  makeScaleArrowsAndLeadersCommand,
  makeStretchCommand,
  makeTransformEntitiesCommand,
  makeTrimLineCommand,
  purgeUnusedResources
} from './entity-ops'
import {
  ZOOM_TO_EXACT_MARGIN,
  ZOOM_WINDOW_MARGIN,
  computePannedViewBox,
  computeZoomedViewBox
} from './viewport-math'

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
  editingBlock: { blockName: string; btrId: string; returnSpaceId: string } | null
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
  private readonly onContainerPointerDownCapture = (e: PointerEvent): void => {
    if (this.currentMode !== 'select' || e.button !== 0 || !(e.ctrlKey || e.metaKey)) return
    const view = this.docManager?.curView
    if (!view) return
    e.preventDefault()
    e.stopPropagation()
    const pickedId = this.pickEntityAt(e.clientX, e.clientY)
    if (!pickedId) return
    if (view.selectionSet.has(pickedId)) {
      view.selectionSet.delete(pickedId)
    } else {
      view.selectionSet.add(pickedId)
    }
    this.callbacks.onSelectionChange?.(this.getSelection())
  }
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
    this.containerEl?.removeEventListener('pointerdown', this.onContainerPointerDownCapture, true)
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
      docRef: doc,
      editingBlock: null
    })
    this.activeDocId = id

    // Match the 20px visual pickbox square (ACDB_PICKBOX_DEFAULT is only 3px => 1.5px radius!).
    const view = dm.curView
    if (view) {
      view.selectionBoxSize = 10
    }
    try {
      AcDbSysVarManager.instance().setVar('PICKBOX', 20, db)
    } catch {
      // non-fatal
    }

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
        lineType: layer.linetype || 'Continuous',
        lineWeight: typeof layer.lineWeight === 'number' ? layer.lineWeight : -3,
        isOff: layer.isOff,
        isFrozen: layer.isFrozen,
        isLocked: layer.isLocked
      })
    }
    return layers.sort((a, b) => a.name.localeCompare(b.name))
  }

  getAvailableLineTypes(): string[] {
    const seen = new Set<string>()
    const list: string[] = []
    const add = (name: string) => {
      const clean = name.trim()
      if (!clean) return
      const key = clean.toUpperCase()
      if (!seen.has(key)) {
        seen.add(key)
        list.push(clean)
      }
    }
    for (const std of STANDARD_LINETYPE_NAMES) add(std)
    const db = this.getActiveDatabase()
    if (db) {
      for (const rec of db.tables.linetypeTable.newIterator()) {
        if (rec.name) add(rec.name)
      }
    }
    return list
  }

  getAvailableTextStyles(): string[] {
    const seen = new Set<string>()
    const list: string[] = []
    const add = (name: string) => {
      const clean = name.trim()
      if (!clean) return
      const key = clean.toUpperCase()
      if (!seen.has(key)) {
        seen.add(key)
        list.push(clean)
      }
    }
    for (const std of STANDARD_TEXT_STYLE_NAMES) add(std)
    const db = this.getActiveDatabase()
    if (db) {
      for (const rec of db.tables.textStyleTable.newIterator()) {
        if (rec.name) add(rec.name)
      }
    }
    return list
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

  private applyPatchToLayerRecord(
    db: AcDbDatabase,
    layer: NonNullable<ReturnType<AcDbDatabase['tables']['layerTable']['getAt']>>,
    patch: LayerPropertyPatch
  ): boolean {
    const changes: { color?: AcCmColor; linetype?: string; lineWeight?: AcGiLineWeight } = {}
    let changed = false

    if (patch.colorIndex !== undefined && Number.isFinite(patch.colorIndex)) {
      const color = new AcCmColor()
      color.colorIndex = patch.colorIndex
      layer.color = color
      changes.color = color
      changed = true
    }

    if (patch.lineType !== undefined && patch.lineType.trim()) {
      const resolvedLt = ensureLinetypeExists(db, patch.lineType)
      layer.linetype = resolvedLt
      changes.linetype = resolvedLt
      changed = true
    }

    if (patch.lineWeight !== undefined && Number.isFinite(patch.lineWeight)) {
      layer.lineWeight = patch.lineWeight as AcGiLineWeight
      changes.lineWeight = patch.lineWeight as AcGiLineWeight
      changed = true
    }

    if (changed) {
      try {
        this.docManager?.curView?.updateLayer(layer, changes)
      } catch {
        // fallback to regen below
      }
    }
    return changed
  }

  updateLayerProperties(layerName: string, patch: LayerPropertyPatch): boolean {
    const db = this.getActiveDatabase()
    const meta = this.getActiveMeta()
    if (!db || !meta) return false

    const layer = db.tables.layerTable.getAt(layerName)
    if (!layer) return false

    const changed = this.applyPatchToLayerRecord(db, layer, patch)
    if (changed) {
      meta.isDirty = true
      this.regenActiveDatabase()
      this.callbacks.onDocumentsChange?.(this.getOpenTabs())
    }
    return changed
  }

  updateAllLayersProperties(patch: LayerPropertyPatch): number {
    const db = this.getActiveDatabase()
    const meta = this.getActiveMeta()
    if (!db || !meta) return 0

    let count = 0
    for (const layer of db.tables.layerTable.newIterator()) {
      if (this.applyPatchToLayerRecord(db, layer, patch)) {
        count++
      }
    }
    if (count > 0) {
      meta.isDirty = true
      this.regenActiveDatabase()
      this.callbacks.onDocumentsChange?.(this.getOpenTabs())
    }
    return count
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

  getBlocks(): BlockSummaryInfo[] {
    const db = this.getActiveDatabase()
    if (!db) return []
    return listUserBlocks(db)
  }

  getEditingBlockName(): string | null {
    return this.getActiveMeta()?.editingBlock?.blockName ?? null
  }

  openBlockEditor(blockName: string): boolean {
    const dm = this.docManager
    const db = this.getActiveDatabase()
    const meta = this.getActiveMeta()
    if (!dm || !db || !meta) return false

    const trimmed = blockName.trim()
    if (!trimmed || trimmed.startsWith('*')) return false
    const btr = db.tables.blockTable.getAt(trimmed)
    if (!btr) return false

    const returnSpaceId = meta.editingBlock
      ? meta.editingBlock.returnSpaceId
      : db.currentSpaceId || db.tables.blockTable.modelSpace.objectId

    meta.editingBlock = {
      blockName: btr.name,
      btrId: btr.objectId,
      returnSpaceId
    }

    const view = dm.curView
    try {
      db.currentSpaceId = btr.objectId
      view.ensureLayoutView(btr.objectId)
      view.activeLayoutBtrId = btr.objectId
      if (typeof view.ensureLayoutEntitiesLoaded === 'function') {
        void view.ensureLayoutEntitiesLoaded(btr.objectId)
      }
      view.zoomToFitDrawing(undefined, btr.objectId)
    } catch {
      // non-fatal
    }

    this.clearSelection()
    meta.info = this.extractDrawingInfo(db, meta.id, meta.fileName, meta.format, meta.loadTimeMs)
    return true
  }

  closeBlockEditor(): boolean {
    const dm = this.docManager
    const db = this.getActiveDatabase()
    const meta = this.getActiveMeta()
    if (!dm || !db || !meta || !meta.editingBlock) return false

    const returnSpaceId = meta.editingBlock.returnSpaceId
    meta.editingBlock = null

    const view = dm.curView
    try {
      db.currentSpaceId = returnSpaceId
      db.alignTilemodeToCurrentSpace()
      view.ensureLayoutView(returnSpaceId)
      view.activeLayoutBtrId = returnSpaceId
      void db.regen()
      view.zoomToFitDrawing(undefined, returnSpaceId)
    } catch {
      // non-fatal
    }

    this.clearSelection()
    meta.info = this.extractDrawingInfo(db, meta.id, meta.fileName, meta.format, meta.loadTimeMs)
    this.callbacks.onDocumentsChange?.(this.getOpenTabs())
    return true
  }

  purgeUnused(): PurgeResult {
    const { db, meta } = this.requireActiveDoc()
    if (meta.editingBlock) {
      this.closeBlockEditor()
    }
    const result = purgeUnusedResources(db)
    if (result.totalPurged > 0) {
      meta.isDirty = true
      meta.history.clear()
      meta.info = this.extractDrawingInfo(db, meta.id, meta.fileName, meta.format, meta.loadTimeMs)
      this.regenActiveDatabase()
      this.callbacks.onDocumentsChange?.(this.getOpenTabs())
      this.callbacks.onHistoryChange?.(this.getHistoryState())
    }
    return result
  }

  getSelection(): SelectedEntityInfo[] {
    const dm = this.docManager
    const db = this.getActiveDatabase()
    const meta = this.getActiveMeta()
    if (!dm || !db) return []

    const ids = dm.curView?.selectionSet?.ids ?? []
    const units = formatUnits(db.insunits)
    const items: SelectedEntityInfo[] = []

    const space = this.getActiveEditSpace(db, meta)
    const entityMap = new Map<string, AcDbEntity>()
    for (const entity of space.newIterator()) {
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

  private getActiveEditSpace(db: AcDbDatabase, meta: DocMeta | null) {
    if (meta?.editingBlock) {
      const btr = db.tables.blockTable.getAt(meta.editingBlock.blockName)
      if (btr) return btr
    }
    return db.tables.blockTable.modelSpace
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
    const w = view.width || el.clientWidth || rect.width || 800
    const h = view.height || el.clientHeight || rect.height || 600
    const localX = clientX - rect.left
    const localY = clientY - rect.top
    try {
      const anchor = view.screenToWorld({ x: localX, y: localY })
      const p1 = view.screenToWorld({ x: 0, y: 0 })
      const p2 = view.screenToWorld({ x: w, y: h })
      const next = computeZoomedViewBox(p1, p2, anchor, factor)
      if (!next) return
      const box = new AcGeBox2d()
        .expandByPoint({ x: next.minX, y: next.minY })
        .expandByPoint({ x: next.maxX, y: next.maxY })
      // MLightCAD's AcTrBaseView.zoomTo treats margin as a multiplier (1.0 = exact fit).
      view.zoomTo(box, ZOOM_TO_EXACT_MARGIN)
    } catch {
      // ignore if camera not initialized yet
    }
  }

  panByScreenDelta(dxPx: number, dyPx: number): void {
    const view = this.docManager?.curView
    const el = this.containerEl
    if (!view || !el) return
    const w = view.width || el.clientWidth || 800
    const h = view.height || el.clientHeight || 600
    try {
      const p1 = view.screenToWorld({ x: 0, y: 0 })
      const p2 = view.screenToWorld({ x: w, y: h })
      const next = computePannedViewBox(p1, p2, w, h, dxPx, dyPx)
      if (!next) return
      const box = new AcGeBox2d()
        .expandByPoint({ x: next.minX, y: next.minY })
        .expandByPoint({ x: next.maxX, y: next.maxY })
      view.zoomTo(box, ZOOM_TO_EXACT_MARGIN)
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
    const geBox = new AcGeBox2d()
      .expandByPoint({ x: box.minX, y: box.minY })
      .expandByPoint({ x: box.maxX, y: box.maxY })
    if (!geBox.isEmpty()) {
      view.zoomTo(geBox, ZOOM_WINDOW_MARGIN)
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
    const space = this.getActiveEditSpace(db, this.getActiveMeta())
    const entity = findEntityById(db, objectId, space)
    return entity ? getEntityEditableFields(entity) : null
  }

  applyPropertyEdit(objectId: string, patch: EntityPropertyPatch): boolean {
    const db = this.getActiveDatabase()
    const meta = this.getActiveMeta()
    if (!db || !meta) return false
    const space = this.getActiveEditSpace(db, meta)
    const entity = findEntityById(db, objectId, space)
    if (!entity) return false

    this.commitCommand(meta, makePropertyEditCommand(db, entity, patch))
    this.syncEntityUpdateToView([entity])
    if (
      patch.arrowSize !== undefined ||
      patch.dimScale !== undefined ||
      patch.dimTextHeight !== undefined ||
      patch.dimTextOverride !== undefined ||
      patch.textStyle !== undefined ||
      patch.hatchPattern !== undefined ||
      patch.hatchScale !== undefined ||
      patch.hatchAngleDeg !== undefined
    ) {
      this.regenActiveDatabase()
    }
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
      // Match the larger 20px AutoCAD-style pickbox square so lines/arcs are easy to pick.
      const hits = view.pick(world, 20)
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
    const space = this.getActiveEditSpace(db, this.getActiveMeta())
    const entities = findEntitiesByIds(db, ids, space)
    const shapes = []
    for (const e of entities) {
      shapes.push(...extractPreviewShapesFromEntity(e))
    }
    return shapes
  }

  drawLine(start: Point2D, end: Point2D, layer = '0'): string {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const entity = createLineEntity(start, end, layer)
    this.commitCommand(meta, makeAppendEntityCommand(db, entity, 'Draw LINE', space))
    return entity.objectId
  }

  drawPolyline(points: Point2D[], closed = false, layer = '0'): string {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const entity = createPolylineEntity(points, closed, layer)
    this.commitCommand(meta, makeAppendEntityCommand(db, entity, 'Draw POLYLINE', space))
    return entity.objectId
  }

  drawCircle(center: Point2D, radius: number, layer = '0'): string {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const entity = createCircleEntity(center, radius, layer)
    this.commitCommand(meta, makeAppendEntityCommand(db, entity, 'Draw CIRCLE', space))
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
    const space = this.getActiveEditSpace(db, meta)
    const entity = createArcEntity(center, radius, startAngleRad, endAngleRad, layer)
    this.commitCommand(meta, makeAppendEntityCommand(db, entity, 'Draw ARC', space))
    return entity.objectId
  }

  drawRectangle(p1: Point2D, p2: Point2D, layer = '0'): string {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const entity = createRectangleEntity(p1, p2, layer)
    this.commitCommand(meta, makeAppendEntityCommand(db, entity, 'Draw RECTANGLE', space))
    return entity.objectId
  }

  drawXline(basePoint: Point2D, orientation: 'H' | 'V', layer = '0'): string {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const entity = createXlineEntity(basePoint, orientation, layer)
    this.commitCommand(
      meta,
      makeAppendEntityCommand(db, entity, `Draw XLINE (${orientation})`, space)
    )
    this.syncEntityAddToView([entity])
    return entity.objectId
  }

  drawText(position: Point2D, text: string, height: number, layer = '0'): string {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const entity = createTextEntity(position, text, height, layer)
    this.commitCommand(meta, makeAppendEntityCommand(db, entity, 'Draw TEXT', space))
    return entity.objectId
  }

  drawMText(position: Point2D, text: string, height: number, width = 1200, layer = '0'): string {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const entity = createMTextEntity(position, text, height, width, layer)
    this.commitCommand(meta, makeAppendEntityCommand(db, entity, 'Draw MTEXT', space))
    return entity.objectId
  }

  moveEntities(ids: string[], dx: number, dy: number): number {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const entities = findEntitiesByIds(db, ids, space)
    if (entities.length === 0) return 0
    const matrix = buildTranslateMatrix(dx, dy)
    this.commitCommand(meta, makeTransformEntitiesCommand(db, entities, matrix, `Move ${entities.length} object(s)`))
    this.syncEntityUpdateToView(entities)
    this.callbacks.onSelectionChange?.(this.getSelection())
    return entities.length
  }

  copyEntities(ids: string[], dx: number, dy: number): number {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const entities = findEntitiesByIds(db, ids, space)
    if (entities.length === 0) return 0
    const matrix = buildTranslateMatrix(dx, dy)
    const copies = entities.map((e) => e.getTransformedCopy(matrix))
    this.commitCommand(meta, makeCopyEntitiesCommand(db, copies, `Copy ${copies.length} object(s)`, space))
    this.syncEntityAddToView(copies)
    return copies.length
  }

  rotateEntities(ids: string[], center: Point2D, angleDeg: number): number {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const entities = findEntitiesByIds(db, ids, space)
    if (entities.length === 0) return 0
    const matrix = buildRotateAboutMatrix(center, angleDeg)
    this.commitCommand(meta, makeTransformEntitiesCommand(db, entities, matrix, `Rotate ${entities.length} object(s)`))
    this.syncEntityUpdateToView(entities)
    this.callbacks.onSelectionChange?.(this.getSelection())
    return entities.length
  }

  mirrorEntities(ids: string[], p1: Point2D, p2: Point2D): number {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const entities = findEntitiesByIds(db, ids, space)
    const matrix = buildMirrorMatrix(p1, p2)
    if (entities.length === 0 || !matrix) return 0
    const copies = entities.map((e) => e.getTransformedCopy(matrix))
    this.commitCommand(meta, makeCopyEntitiesCommand(db, copies, `Mirror ${copies.length} object(s)`, space))
    this.syncEntityAddToView(copies)
    return copies.length
  }

  scaleEntities(ids: string[], base: Point2D, factor: number): number {
    if (!Number.isFinite(factor) || factor <= 1e-6) return 0
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const entities = findEntitiesByIds(db, ids, space)
    if (entities.length === 0) return 0
    const matrix = buildScaleAboutMatrix(base, factor)
    this.commitCommand(meta, makeTransformEntitiesCommand(db, entities, matrix, `Scale ${entities.length} object(s)`))
    this.syncEntityUpdateToView(entities)
    this.callbacks.onSelectionChange?.(this.getSelection())
    return entities.length
  }

  offsetEntity(id: string, sidePoint: Point2D, distance: number): string | null {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const src = findEntityById(db, id, space)
    if (!src) return null
    const off = createOffsetEntity(src, sidePoint, distance)
    if (!off) return null
    this.commitCommand(meta, makeAppendEntityCommand(db, off, 'Offset entity', space))
    this.syncEntityAddToView([off])
    return off.objectId
  }

  trimLineAt(id: string, pickPoint: Point2D): boolean {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const entity = findEntityById(db, id, space)
    if (!(entity instanceof AcDbLine)) return false
    const cmd = makeTrimLineCommand(db, entity, pickPoint)
    if (!cmd) return false
    this.commitCommand(meta, cmd)
    this.syncEntityUpdateToView([entity])
    return true
  }

  extendLineAt(id: string, pickPoint: Point2D): boolean {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const entity = findEntityById(db, id, space)
    if (!(entity instanceof AcDbLine)) return false
    const cmd = makeExtendLineCommand(db, entity, pickPoint)
    if (!cmd) return false
    this.commitCommand(meta, cmd)
    this.syncEntityUpdateToView([entity])
    return true
  }

  filletLines(
    idA: string,
    pickA: Point2D,
    idB: string,
    pickB: Point2D,
    radius: number
  ): { ok: boolean; reason?: string } {
    const { db, meta } = this.requireActiveDoc()
    if (idA === idB) {
      return { ok: false, reason: 'Select two different LINE entities to fillet.' }
    }
    const space = this.getActiveEditSpace(db, meta)
    const lineA = findEntityById(db, idA, space)
    const lineB = findEntityById(db, idB, space)
    if (!(lineA instanceof AcDbLine) || !(lineB instanceof AcDbLine)) {
      return { ok: false, reason: 'FILLET currently supports straight LINE entities.' }
    }
    const res = makeFilletLinesCommand(db, lineA, pickA, lineB, pickB, radius, space)
    if (!res.ok || !res.command) {
      return { ok: false, reason: res.reason }
    }
    this.commitCommand(meta, res.command)
    this.syncEntityUpdateToView([lineA, lineB])
    if (res.createdArc) {
      this.syncEntityAddToView([res.createdArc])
    }
    return { ok: true }
  }

  getStretchPreviewShapes(box: BoundingBox2D): PreviewShape[] {
    const db = this.getActiveDatabase()
    if (!db) return []
    const space = this.getActiveEditSpace(db, this.getActiveMeta())
    return collectStretchPreviewShapes(db, box, space)
  }

  stretchByCrossingWindow(box: BoundingBox2D, dx: number, dy: number): number {
    const { db, meta } = this.requireActiveDoc()
    if (Math.hypot(dx, dy) < 1e-6) return 0
    const space = this.getActiveEditSpace(db, meta)
    const { command, affectedEntities, count } = makeStretchCommand(db, box, dx, dy, space)
    if (count === 0) return 0
    this.commitCommand(meta, command)
    this.syncEntityUpdateToView(affectedEntities)
    this.regenActiveDatabase()
    this.callbacks.onSelectionChange?.(this.getSelection())
    return count
  }

  getDirectStretchPreviewShapes(ids: string[], grabPoint: Point2D, dx: number, dy: number): PreviewShape[] {
    const db = this.getActiveDatabase()
    if (!db || ids.length === 0) return []
    const space = this.getActiveEditSpace(db, this.getActiveMeta())
    return collectDirectStretchPreviewShapes(db, ids, grabPoint, dx, dy, space)
  }

  directStretchEntities(ids: string[], grabPoint: Point2D, dx: number, dy: number): number {
    const { db, meta } = this.requireActiveDoc()
    if (ids.length === 0 || Math.hypot(dx, dy) < 1e-6) return 0
    const space = this.getActiveEditSpace(db, meta)
    const { command, affectedEntities, count } = makeDirectStretchCommand(db, ids, grabPoint, dx, dy, space)
    if (count === 0) return 0
    this.commitCommand(meta, command)
    this.syncEntityUpdateToView(affectedEntities)
    this.regenActiveDatabase()
    this.callbacks.onSelectionChange?.(this.getSelection())
    return count
  }

  matchEntityProperties(sourceId: string, targetId: string): boolean {
    if (sourceId === targetId) return false
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const source = findEntityById(db, sourceId, space)
    const target = findEntityById(db, targetId, space)
    if (!source || !target) return false
    this.commitCommand(meta, makeMatchPropertiesCommand(db, source, target))
    this.syncEntityUpdateToView([target])
    this.regenActiveDatabase()
    return true
  }

  scaleArrowsAndLeaders(scope: 'selected' | 'all', factor: number): number {
    const { db, meta } = this.requireActiveDoc()
    if (!Number.isFinite(factor) || factor <= 1e-4) return 0
    const space = this.getActiveEditSpace(db, meta)
    const targets: AcDbEntity[] = []
    if (scope === 'selected') {
      const selectedIds = this.getSelection().map((s) => s.objectId)
      for (const e of findEntitiesByIds(db, selectedIds, space)) {
        if (isArrowOrLeaderEntity(e)) targets.push(e)
      }
    } else {
      for (const e of space.newIterator()) {
        if (isArrowOrLeaderEntity(e)) targets.push(e)
      }
    }
    if (targets.length === 0) return 0
    const { command, affectedEntities, count } = makeScaleArrowsAndLeadersCommand(db, targets, factor)
    if (count === 0) return 0
    this.commitCommand(meta, command)
    this.syncEntityUpdateToView(affectedEntities)
    this.regenActiveDatabase()
    this.callbacks.onSelectionChange?.(this.getSelection())
    return count
  }

  drawArrow(tailPoint: Point2D, headPoint: Point2D, arrowSize?: number, layer = '0'): string {
    const { db, meta } = this.requireActiveDoc()
    ensureDimArrowResources(db)
    const space = this.getActiveEditSpace(db, meta)
    const arrow = createArrowEntity(tailPoint, headPoint, arrowSize, layer)
    this.commitCommand(meta, makeAppendEntityCommand(db, arrow, 'Draw ARROW', space))
    this.syncEntityUpdateToView([arrow])
    return arrow.objectId
  }

  drawHatchFromEntity(entityId: string, options: HatchOptions): string | null {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const entity = findEntityById(db, entityId, space)
    if (!entity) return null
    const hatch = createHatchFromEntity(entity, options)
    if (!hatch) return null
    this.commitCommand(meta, makeAppendEntityCommand(db, hatch, `Hatch (${options.patternName})`, space))
    this.syncEntityUpdateToView([hatch])
    return hatch.objectId
  }

  drawHatchFromPoints(points: Point2D[], options: HatchOptions): string | null {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const hatch = createHatchFromPoints(points, options)
    if (!hatch) return null
    this.commitCommand(meta, makeAppendEntityCommand(db, hatch, `Hatch (${options.patternName})`, space))
    this.syncEntityUpdateToView([hatch])
    return hatch.objectId
  }

  drawMLeader(
    arrowPoint: Point2D,
    landingPoint: Point2D,
    text: string,
    textHeight?: number,
    layer = '0'
  ): string {
    const { db, meta } = this.requireActiveDoc()
    ensureDimArrowResources(db)
    const space = this.getActiveEditSpace(db, meta)
    const ml = createMLeaderEntity(arrowPoint, landingPoint, text, textHeight, layer)
    this.commitCommand(meta, makeAppendEntityCommand(db, ml, 'Create MultiLeader', space))
    this.syncEntityUpdateToView([ml])
    return ml.objectId
  }

  drawLinearDimension(
    p1: Point2D,
    p2: Point2D,
    dimLinePoint: Point2D,
    orientation: 'auto' | 'H' | 'V' = 'auto',
    layer = '0'
  ): string {
    const { db, meta } = this.requireActiveDoc()
    ensureDimArrowResources(db)
    const space = this.getActiveEditSpace(db, meta)
    const dim = createLinearDimensionEntity(db, p1, p2, dimLinePoint, orientation, layer)
    this.commitCommand(meta, makeAppendDimensionCommand(db, dim, 'Linear Dimension', space))
    // Use updateEntity (NOT addEntity): entityAppended ran before recomputeDimBlock(),
    // so updateEntity releases the empty convert claim and re-converts WITH the *D block!
    this.syncEntityUpdateToView([dim])
    return dim.objectId
  }

  drawAlignedDimension(p1: Point2D, p2: Point2D, dimLinePoint: Point2D, layer = '0'): string {
    const { db, meta } = this.requireActiveDoc()
    ensureDimArrowResources(db)
    const space = this.getActiveEditSpace(db, meta)
    const dim = createAlignedDimensionEntity(db, p1, p2, dimLinePoint, layer)
    this.commitCommand(meta, makeAppendDimensionCommand(db, dim, 'Aligned Dimension', space))
    this.syncEntityUpdateToView([dim])
    return dim.objectId
  }

  drawAngularDimension(
    center: Point2D,
    p1: Point2D,
    p2: Point2D,
    arcPoint: Point2D,
    layer = '0'
  ): string {
    const { db, meta } = this.requireActiveDoc()
    ensureDimArrowResources(db)
    const space = this.getActiveEditSpace(db, meta)
    const dim = createAngularDimensionEntity(db, center, p1, p2, arcPoint, layer)
    this.commitCommand(meta, makeAppendDimensionCommand(db, dim, 'Angular Dimension', space))
    this.syncEntityUpdateToView([dim])
    return dim.objectId
  }

  drawRadialDimension(entityId: string, pickPoint: Point2D, layer = '0'): string | null {
    const { db, meta } = this.requireActiveDoc()
    ensureDimArrowResources(db)
    const space = this.getActiveEditSpace(db, meta)
    const entity = findEntityById(db, entityId, space)
    if (!entity) return null
    const dim = createRadialDimensionEntity(db, entity, pickPoint, layer)
    if (!dim) return null
    this.commitCommand(meta, makeAppendDimensionCommand(db, dim, 'Radius Dimension', space))
    this.syncEntityUpdateToView([dim])
    return dim.objectId
  }

  drawDiametricDimension(entityId: string, pickPoint: Point2D, layer = '0'): string | null {
    const { db, meta } = this.requireActiveDoc()
    ensureDimArrowResources(db)
    const space = this.getActiveEditSpace(db, meta)
    const entity = findEntityById(db, entityId, space)
    if (!entity) return null
    const dim = createDiametricDimensionEntity(db, entity, pickPoint, layer)
    if (!dim) return null
    this.commitCommand(meta, makeAppendDimensionCommand(db, dim, 'Diameter Dimension', space))
    this.syncEntityUpdateToView([dim])
    return dim.objectId
  }

  deleteEntities(ids: string[]): number {
    const { db, meta } = this.requireActiveDoc()
    const space = this.getActiveEditSpace(db, meta)
    const entities = findEntitiesByIds(db, ids, space)
    if (entities.length === 0) return 0
    this.commitCommand(meta, makeEraseEntitiesCommand(db, entities, undefined, space))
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
    const w = view.width || el.clientWidth || 800
    const h = view.height || el.clientHeight || 600
    try {
      const p1 = view.screenToWorld({ x: 0, y: 0 })
      const p2 = view.screenToWorld({ x: w, y: h })
      const anchor = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 }
      const next = computeZoomedViewBox(p1, p2, anchor, factor)
      if (!next) return
      const box = new AcGeBox2d()
        .expandByPoint({ x: next.minX, y: next.minY })
        .expandByPoint({ x: next.maxX, y: next.maxY })
      view.zoomTo(box, ZOOM_TO_EXACT_MARGIN)
    } catch {
      // ignore if camera not initialized yet
    }
  }

  private bindViewListeners(): void {
    const view = this.docManager?.curView
    if (!view) return

    // Always keep native click-selection radius synchronized with our 20px visual pickbox.
    view.selectionBoxSize = 10

    if (this.listenersBound) return

    this.containerEl?.addEventListener('pointerdown', this.onContainerPointerDownCapture, true)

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
