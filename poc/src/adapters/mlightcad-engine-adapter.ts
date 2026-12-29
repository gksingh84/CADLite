import { AcApDocManager, AcEdOpenMode } from '@mlightcad/cad-simple-viewer'
import { AcDbLine, type AcDbDatabase, type AcDbEntity } from '@mlightcad/data-model'
import type {
  CadDocumentSummary,
  CadEngineAdapter,
  CadEntitySummary,
  CadFileFormat,
  CadLayerSummary,
  CadLineModificationResult,
  CadWarning,
  DwgReaderAdapter,
  DwgWriteProbeResult,
  DwgWriterAdapter,
  DxfExportResult
} from '../core/contracts'
import { MLightCadNativeDxfWriter } from './dxf-writer-adapter'

const INSUNITS_MAP: Record<number, string> = {
  0: 'Unitless',
  1: 'Inches',
  2: 'Feet',
  3: 'Miles',
  4: 'Millimeters',
  5: 'Centimeters',
  6: 'Meters',
  7: 'Kilometers',
  8: 'Microinches',
  9: 'Mils',
  10: 'Yards',
  14: 'Decimeters'
}

export class MLightCadEngineAdapter implements CadEngineAdapter {
  private docManager: AcApDocManager | null = null
  private currentFileName = ''
  private currentEntityCounts: Record<string, number> = {}
  private currentWarnings: CadWarning[] = []
  private isDirty = false

  private readonly dwgReader: DwgReaderAdapter | null
  private readonly dwgWriters: DwgWriterAdapter[]
  private readonly dxfWriter = new MLightCadNativeDxfWriter()

  constructor(options: {
    dwgReader?: DwgReaderAdapter | null
    dwgWriters?: DwgWriterAdapter[]
  }) {
    this.dwgReader = options.dwgReader ?? null
    this.dwgWriters = options.dwgWriters ?? []
  }

  async initialize(container: HTMLElement): Promise<void> {
    if (this.dwgReader) {
      await this.dwgReader.registerWithEngine()
    }

    const instance = AcApDocManager.createInstance({
      container,
      autoResize: true,
      // Point baseUrl at local offline assets path (never default GitHub/CDN).
      baseUrl: '/cad-data/',
      preloadDefaultFonts: false,
      useMainThreadDraw: true,
      webworkerFileUrls: {
        mtextRender: '/workers/mtext-renderer-worker.js',
        dwgParser: this.dwgReader ? '/workers/libredwg-parser-worker.js' : undefined
      },
      checkWorkersOnInit: false
    })

    if (!instance) {
      throw new Error('Failed to create AcApDocManager instance.')
    }

    this.docManager = instance
  }

  dispose(): void {
    this.docManager = null
  }

  getDwgReaderInfo() {
    if (!this.dwgReader) {
      return {
        id: 'none',
        displayName: 'No DWG reader registered',
        license: 'N/A',
        isEvaluationOnly: false,
        available: false
      }
    }
    return {
      id: this.dwgReader.id,
      displayName: this.dwgReader.displayName,
      license: this.dwgReader.license,
      isEvaluationOnly: this.dwgReader.isEvaluationOnly,
      available: this.dwgReader.isAvailable()
    }
  }

  async loadFile(fileName: string, data: ArrayBuffer): Promise<CadDocumentSummary> {
    const dm = this.requireDocManager()
    const ext = fileName.split('.').pop()?.toLowerCase()
    if (ext !== 'dxf' && ext !== 'dwg') {
      throw new Error(`Unsupported file extension ".${ext ?? ''}". Only .dxf and .dwg are supported.`)
    }

    if (ext === 'dwg' && (!this.dwgReader || !this.dwgReader.isAvailable())) {
      throw new Error('No DWG reader adapter is enabled. Register a DwgReaderAdapter first.')
    }

    const started = performance.now()
    const ok = await dm.openDocument(fileName, data, {
      mode: AcEdOpenMode.Write,
      drawNoPlotLayers: true
    })

    if (!ok) {
      throw new Error(`MLightCAD failed to open "${fileName}".`)
    }

    // Ensure full extents are visible immediately.
    this.zoomExtents()

    const loadTimeMs = Math.round(performance.now() - started)
    this.currentFileName = fileName
    this.isDirty = false

    const db = this.requireDatabase()
    return this.buildSummary(db, fileName, ext, loadTimeMs)
  }

  zoomExtents(): void {
    const dm = this.docManager
    if (!dm) return
    try {
      const view = dm.curView
      if (view && typeof view.zoomToFitDrawing === 'function') {
        void view.zoomToFitDrawing()
      }
    } catch {
      // Non-fatal in PoC
    }
  }

  modifyFirstLine(deltaX: number, deltaY: number): CadLineModificationResult {
    const db = this.requireDatabase()
    const modelSpace = db.tables.blockTable.modelSpace
    const iterator = modelSpace.newIterator()

    let targetLine: AcDbLine | null = null
    for (const entity of iterator) {
      if (entity instanceof AcDbLine) {
        targetLine = entity
        break
      }
    }

    if (!targetLine) {
      throw new Error('No LINE entity found in model space to modify.')
    }

    const beforeStart = {
      x: targetLine.startPoint.x,
      y: targetLine.startPoint.y,
      z: targetLine.startPoint.z
    }
    const beforeEnd = {
      x: targetLine.endPoint.x,
      y: targetLine.endPoint.y,
      z: targetLine.endPoint.z
    }

    const afterStart = { x: beforeStart.x + deltaX, y: beforeStart.y + deltaY, z: beforeStart.z }
    const afterEnd = { x: beforeEnd.x + deltaX, y: beforeEnd.y + deltaY, z: beforeEnd.z }

    targetLine.startPoint = afterStart
    targetLine.endPoint = afterEnd

    // Trigger database modification event so the Three.js view updates immediately.
    db.events.entityModified.dispatch({ database: db, entity: targetLine })
    this.isDirty = true

    return {
      modifiedHandle: targetLine.objectId || 'unknown',
      layer: targetLine.layer,
      beforeStart,
      beforeEnd,
      afterStart,
      afterEnd
    }
  }

  exportModifiedDxf(): DxfExportResult {
    const db = this.requireDatabase()
    return this.dxfWriter.exportDatabase(db, this.currentFileName, this.currentEntityCounts)
  }

  async probeDwgWriters(): Promise<DwgWriteProbeResult[]> {
    const results: DwgWriteProbeResult[] = []
    for (const writer of this.dwgWriters) {
      results.push(await writer.probe())
    }
    return results
  }

  private buildSummary(
    db: AcDbDatabase,
    fileName: string,
    format: CadFileFormat,
    loadTimeMs: number
  ): CadDocumentSummary {
    const layers: CadLayerSummary[] = []
    for (const layer of db.tables.layerTable.newIterator()) {
      layers.push({
        name: layer.name,
        colorIndex: layer.color?.colorIndex ?? 7,
        isOff: layer.isOff,
        isFrozen: layer.isFrozen,
        isLocked: layer.isLocked
      })
    }

    const blockNames: string[] = []
    for (const blk of db.tables.blockTable.newIterator()) {
      if (blk.name && !blk.name.startsWith('*')) {
        blockNames.push(blk.name)
      }
    }

    const entityCountsByType: Record<string, number> = {}
    const sampleEntities: CadEntitySummary[] = []
    const warnings: CadWarning[] = []
    let entityCount = 0

    for (const entity of db.tables.blockTable.modelSpace.newIterator()) {
      entityCount++
      const typeName = entity.dxfTypeName || entity.type || 'UNKNOWN'
      entityCountsByType[typeName] = (entityCountsByType[typeName] ?? 0) + 1

      if (/unknown|proxy/i.test(typeName)) {
        warnings.push({
          code: 'UNSUPPORTED_ENTITY_DETECTED',
          severity: 'warning',
          entityType: typeName,
          entityHandle: entity.objectId,
          message: `Unsupported or proxy entity "${typeName}" detected (objectId=${entity.objectId}, layer=${entity.layer}). It will NOT be silently deleted.`
        })
      }

      if (sampleEntities.length < 25) {
        sampleEntities.push({
          handle: entity.objectId,
          type: typeName,
          layer: entity.layer,
          details: describeEntity(entity)
        })
      }
    }

    if (format === 'dwg' && this.dwgReader?.isEvaluationOnly) {
      warnings.push({
        code: 'DWG_EVAL_READER_ACTIVE',
        severity: 'warning',
        message:
          'DWG loaded via GPL-3.0 LibreDWG evaluation adapter. Verify entity fidelity and DO NOT ship in a closed-source build without resolving license obligations.'
      })
    }

    const unitsCode = db.insunits
    const units = INSUNITS_MAP[unitsCode] ?? `INSUNITS=${unitsCode}`

    this.currentEntityCounts = entityCountsByType
    this.currentWarnings = warnings

    return {
      fileName,
      format,
      units,
      entityCount,
      entityCountsByType,
      layers,
      blockNames,
      sampleEntities,
      warnings: this.currentWarnings,
      loadTimeMs,
      isDirty: this.isDirty
    }
  }

  private requireDocManager(): AcApDocManager {
    if (!this.docManager) {
      throw new Error('CAD engine adapter has not been initialized.')
    }
    return this.docManager
  }

  private requireDatabase(): AcDbDatabase {
    const dm = this.requireDocManager()
    const db = dm.curDocument?.database
    if (!db) {
      throw new Error('No CAD document is currently open.')
    }
    return db
  }
}

function describeEntity(entity: AcDbEntity): string {
  if (entity instanceof AcDbLine) {
    return `(${entity.startPoint.x.toFixed(1)}, ${entity.startPoint.y.toFixed(1)}) -> (${entity.endPoint.x.toFixed(1)}, ${entity.endPoint.y.toFixed(1)})`
  }
  return `type=${entity.type}`
}
