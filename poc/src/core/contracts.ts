export type CadFileFormat = 'dxf' | 'dwg'

export interface Point2D {
  x: number
  y: number
}

export interface Point3D extends Point2D {
  z: number
}

export interface CadWarning {
  code: string
  severity: 'info' | 'warning' | 'error'
  message: string
  entityType?: string
  entityHandle?: string
}

export interface CadLayerSummary {
  name: string
  colorIndex: number
  isOff: boolean
  isFrozen: boolean
  isLocked: boolean
}

export interface CadEntitySummary {
  handle: string
  type: string
  layer: string
  details: string
}

export interface CadDocumentSummary {
  fileName: string
  format: CadFileFormat
  units: string
  entityCount: number
  entityCountsByType: Record<string, number>
  layers: CadLayerSummary[]
  blockNames: string[]
  sampleEntities: CadEntitySummary[]
  warnings: CadWarning[]
  loadTimeMs: number
  isDirty: boolean
}

export interface CadLineModificationResult {
  modifiedHandle: string
  layer: string
  beforeStart: Point3D
  beforeEnd: Point3D
  afterStart: Point3D
  afterEnd: Point3D
}

export interface DxfExportResult {
  fileName: string
  byteLength: number
  content: string
  warnings: CadWarning[]
  exportedEntityCount: number
  skippedEntities: Record<string, number>
}

export interface DwgWriteProbeResult {
  routeName: string
  license: string
  available: boolean
  supportsOfflineBrowser: string
  supportsR2018Save: string
  details: string
  detectedExports?: string[]
}

export interface DwgReaderAdapter {
  readonly id: string
  readonly displayName: string
  readonly license: string
  readonly isEvaluationOnly: boolean
  isAvailable(): boolean
  registerWithEngine(): Promise<void>
}

export interface DwgWriterAdapter {
  readonly id: string
  readonly displayName: string
  readonly license: string
  probe(): Promise<DwgWriteProbeResult>
  write(_buffer: unknown, _targetVersion: string): Promise<never>
}

export interface DxfWriterAdapter {
  readonly id: string
  readonly displayName: string
  readonly license: string
  exportFromSummary(
    originalFileName: string,
    layers: CadLayerSummary[],
    entities: ExportableEntity[]
  ): DxfExportResult
}

export type ExportableEntity =
  | {
      kind: 'LINE'
      handle: string
      layer: string
      colorIndex?: number
      start: Point3D
      end: Point3D
    }
  | {
      kind: 'CIRCLE'
      handle: string
      layer: string
      colorIndex?: number
      center: Point3D
      radius: number
    }
  | {
      kind: 'ARC'
      handle: string
      layer: string
      colorIndex?: number
      center: Point3D
      radius: number
      startAngleDeg: number
      endAngleDeg: number
    }
  | {
      kind: 'LWPOLYLINE'
      handle: string
      layer: string
      colorIndex?: number
      closed: boolean
      vertices: Array<{ x: number; y: number; bulge?: number }>
    }
  | {
      kind: 'TEXT'
      handle: string
      layer: string
      colorIndex?: number
      position: Point3D
      height: number
      text: string
      rotationDeg?: number
    }
  | {
      kind: 'UNSUPPORTED'
      handle: string
      layer: string
      rawType: string
    }

export interface CadEngineAdapter {
  initialize(container: HTMLElement): Promise<void>
  dispose(): void
  loadFile(fileName: string, data: ArrayBuffer): Promise<CadDocumentSummary>
  zoomExtents(): void
  modifyFirstLine(deltaX: number, deltaY: number): CadLineModificationResult
  exportModifiedDxf(): DxfExportResult
  probeDwgWriters(): Promise<DwgWriteProbeResult[]>
  getDwgReaderInfo(): {
    id: string
    displayName: string
    license: string
    isEvaluationOnly: boolean
    available: boolean
  }
}
