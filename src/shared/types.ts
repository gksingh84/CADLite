export type CadFileFormat = 'dxf' | 'dwg'

export type ViewInteractionMode = 'select' | 'pan' | 'zoom-window' | 'measure' | 'command' | 'drag-move'

export type PreviewLineStyle = 'dotted' | 'dashed' | 'solid' | 'off'

export type EditorCommandId =
  | 'LINE'
  | 'POLYLINE'
  | 'CIRCLE'
  | 'ARC'
  | 'RECTANGLE'
  | 'TEXT'
  | 'MTEXT'
  | 'MOVE'
  | 'COPY'
  | 'ROTATE'
  | 'MIRROR'
  | 'SCALE'
  | 'OFFSET'
  | 'TRIM'
  | 'EXTEND'
  | 'DELETE'

export interface EntityEditableFields {
  objectId: string
  type: string
  layer: string
  colorIndex: number | null // null = ByLayer
  lineType: string
  lineWeight: number
  // LINE
  startX?: number
  startY?: number
  endX?: number
  endY?: number
  // CIRCLE / ARC
  centerX?: number
  centerY?: number
  radius?: number
  startAngleDeg?: number
  endAngleDeg?: number
  // TEXT / MTEXT
  textContent?: string
  textHeight?: number
  posX?: number
  posY?: number
}

export interface EntityPropertyPatch {
  layer?: string
  colorIndex?: number | null
  lineType?: string
  lineWeight?: number
  startX?: number
  startY?: number
  endX?: number
  endY?: number
  centerX?: number
  centerY?: number
  radius?: number
  startAngleDeg?: number
  endAngleDeg?: number
  textContent?: string
  textHeight?: number
  posX?: number
  posY?: number
}

export interface PreviewShape {
  kind: 'line' | 'polyline' | 'circle' | 'rect' | 'arc'
  points?: Point2D[]
  center?: Point2D
  radius?: number
  startAngleRad?: number
  endAngleRad?: number
  closed?: boolean
  dashed?: boolean
  color?: string
}

export interface UndoRedoState {
  canUndo: boolean
  canRedo: boolean
  undoLabel: string | null
  redoLabel: string | null
}

export type OsnapModeKey =
  | 'endpoint'
  | 'midpoint'
  | 'center'
  | 'node'
  | 'quadrant'
  | 'intersection'
  | 'insertion'
  | 'perpendicular'
  | 'tangent'
  | 'nearest'

export interface OsnapSettings {
  enabled: boolean
  modes: OsnapModeKey[]
  aperturePx: number
}

export interface OsnapPointResult {
  x: number
  y: number
  z: number
  mode: OsnapModeKey
  screenX: number
  screenY: number
}

export interface Point2D {
  x: number
  y: number
}

export interface Point3D extends Point2D {
  z: number
}

export interface BoundingBox2D {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface CadWarning {
  id: string
  code: string
  severity: 'info' | 'warning' | 'error'
  message: string
  entityType?: string
  entityHandle?: string
  timestamp: number
}

export interface LayerInfo {
  name: string
  colorIndex: number
  hexColor: string
  isOff: boolean
  isFrozen: boolean
  isLocked: boolean
}

export interface EntityPropertyEntry {
  group: 'General' | 'Geometry' | 'Content' | 'Display'
  label: string
  value: string
}

export interface SelectedEntityInfo {
  objectId: string
  type: string
  layer: string
  color: string
  lineType: string
  lineWeight: string
  coordinates: string
  length?: string
  radius?: string
  area?: string
  textContent?: string
  properties: EntityPropertyEntry[]
}

export interface LayoutTabInfo {
  name: string
  blockTableRecordId: string
  isModel: boolean
  tabOrder: number
  isActive: boolean
}

export interface DrawingInfo {
  documentId: string
  fileName: string
  format: CadFileFormat
  units: string
  insunits: number
  entityCount: number
  entityCountsByType: Record<string, number>
  layerCount: number
  blockCount: number
  blockNames: string[]
  unsupportedEntities: Array<{ type: string; count: number; handles: string[] }>
  extents: BoundingBox2D | null
  activeLayout: string
  layouts: LayoutTabInfo[]
  loadTimeMs: number
  warnings: CadWarning[]
}

export interface DocumentTabItem {
  id: string
  fileName: string
  format: CadFileFormat
  isActive: boolean
  isDirty: boolean
  entityCount: number
}

export interface RecentFileEntry {
  id: string
  fileName: string
  format: CadFileFormat
  sizeBytes: number
  lastOpenedAt: number
}

export interface LoadProgressEvent {
  stage: string
  percentage: number
  message: string
}

export interface DxfExportResult {
  fileName: string
  byteLength: number
  content: string
  droppedUnsupportedEntities: Array<{ type: string; count: number; handles: string[] }>
  warnings: CadWarning[]
}

export interface DwgReaderStatus {
  id: string
  displayName: string
  license: string
  available: boolean
  workerUrl: string
}

export interface DwgWriterStatus {
  id: string
  displayName: string
  available: boolean
  reason: string
}

export interface DwgReaderAdapter {
  readonly id: string
  readonly displayName: string
  readonly license: string
  readonly workerUrl: string
  isAvailable(): boolean
  register(): Promise<void>
}

export interface DwgWriterAdapter {
  readonly id: string
  readonly displayName: string
  getStatus(): DwgWriterStatus
  write(_source: unknown, _targetVersion: string): Promise<never>
}

export interface CadEngineCallbacks {
  onCursorMove?: (point: Point2D) => void
  onSelectionChange?: (entities: SelectedEntityInfo[]) => void
  onProgress?: (progress: LoadProgressEvent) => void
  onWarning?: (warning: CadWarning) => void
  onDocumentsChange?: (tabs: DocumentTabItem[]) => void
  onHistoryChange?: (history: UndoRedoState) => void
}

export interface CadEngineAdapter {
  initialize(container: HTMLElement, callbacks: CadEngineCallbacks): Promise<void>
  dispose(): void
  newBlankDrawing(fileName?: string): Promise<DrawingInfo>
  openFile(fileName: string, data: ArrayBuffer): Promise<DrawingInfo>
  activateDocument(documentId: string): Promise<DrawingInfo | null>
  closeDocument(documentId: string): Promise<DocumentTabItem[]>
  getOpenTabs(): DocumentTabItem[]
  getActiveDrawingInfo(): DrawingInfo | null
  getLayers(): LayerInfo[]
  setLayerVisibility(layerName: string, visible: boolean): boolean
  getLayouts(): LayoutTabInfo[]
  switchLayout(layoutName: string): boolean
  getSelection(): SelectedEntityInfo[]
  getEditableFields(objectId: string): EntityEditableFields | null
  applyPropertyEdit(objectId: string, patch: EntityPropertyPatch): boolean
  clearSelection(): void
  setInteractionMode(mode: ViewInteractionMode): void
  zoomIn(): void
  zoomOut(): void
  zoomAtPoint(clientX: number, clientY: number, factor: number): void
  panByScreenDelta(dxPx: number, dyPx: number): void
  zoomExtents(): void
  zoomWindow(box: BoundingBox2D): void
  resetView(): void
  setGridVisible(visible: boolean): void
  setCrosshairVisible(visible: boolean): void
  getBackgroundTheme(): 'black' | 'white'
  setBackgroundTheme(theme: 'black' | 'white'): 'black' | 'white'
  toggleBackgroundTheme(): 'black' | 'white'
  setOsnapSettings(settings: OsnapSettings): void
  resolveOsnap(clientX: number, clientY: number, lastPoint?: Point2D): OsnapPointResult | null
  worldToScreen(point: Point2D): Point2D | null
  pickEntityAt(clientX: number, clientY: number): string | null
  getEntityPreviewShapes(ids: string[]): PreviewShape[]
  executeCommand(rawCommand: string): string
  // Stage 2 Draw commands (all reversible via Undo/Redo)
  drawLine(start: Point2D, end: Point2D, layer?: string): string
  drawPolyline(points: Point2D[], closed?: boolean, layer?: string): string
  drawCircle(center: Point2D, radius: number, layer?: string): string
  drawArc(center: Point2D, radius: number, startAngleRad: number, endAngleRad: number, layer?: string): string
  drawRectangle(p1: Point2D, p2: Point2D, layer?: string): string
  drawText(position: Point2D, text: string, height: number, layer?: string): string
  drawMText(position: Point2D, text: string, height: number, width?: number, layer?: string): string
  // Stage 2 Modify commands (all reversible via Undo/Redo)
  moveEntities(ids: string[], dx: number, dy: number): number
  copyEntities(ids: string[], dx: number, dy: number): number
  rotateEntities(ids: string[], center: Point2D, angleDeg: number): number
  mirrorEntities(ids: string[], p1: Point2D, p2: Point2D): number
  scaleEntities(ids: string[], base: Point2D, factor: number): number
  offsetEntity(id: string, sidePoint: Point2D, distance: number): string | null
  trimLineAt(id: string, pickPoint: Point2D): boolean
  extendLineAt(id: string, pickPoint: Point2D): boolean
  deleteEntities(ids: string[]): number
  // Undo / Redo & Dirty state
  undo(): string | null
  redo(): string | null
  getHistoryState(): UndoRedoState
  markDocumentSaved(): void
  exportActiveDxf(): DxfExportResult
  getDwgReaderStatus(): DwgReaderStatus
  getDwgWriterStatus(): DwgWriterStatus
  screenToWorld(clientX: number, clientY: number): Point2D | null
}
