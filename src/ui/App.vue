<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { createCadEngineAdapter } from '../modules/cad-engine'
import {
  attachDraggableToolbarController,
  type FloatingToolbarDock,
  type FloatingToolbarState
} from '../modules/cad-engine/toolbar-dock'
import { suggestCommands, type CommandCatalogEntry } from '../modules/command-catalog'
import { DocumentManagementService } from '../modules/document-management'
import { DrawingRecoveryService, type PersistedSessionTab } from '../modules/drawing-recovery'
import {
  buildCommandPreview,
  getAngleDegFromPoints,
  getInitialPrompt,
  mirrorPreviewShape,
  resolveEditorCommandAlias,
  rotatePreviewShape,
  translatePreviewShape,
  type CommandSession
} from '../modules/editor-commands'
import { ErrorHandlingService } from '../modules/error-handling'
import { ExportService } from '../modules/export'
import { pickLocalCadFilesViaFsApi, readFileObject, supportsFileSystemAccessApi } from '../modules/file-management'
import { FontManagementService } from '../modules/font-management'
import {
  COMMON_HATCH_PATTERNS,
  LINE_WEIGHT_OPTIONS,
  STANDARD_LINETYPE_NAMES,
  STANDARD_TEXT_STYLE_NAMES,
  applyOrthoConstraint,
  arcFromThreePoints,
  distance2D,
  formatCoord,
  formatLineWeightLabel,
  normalizeBox2D,
  parseCoordinateInput
} from '../modules/geometry-operations'
import { LayerService } from '../modules/layers'
import { MeasurementService } from '../modules/measurement'
import { OfflineManagementService, type OfflineStatus } from '../modules/offline-management'
import { OSNAP_MODE_DEFINITIONS, OsnapService } from '../modules/osnap'
import { RenderingStateService } from '../modules/rendering'
import { SelectionService } from '../modules/selection'
import { ENGINEERING_SAMPLE_DXF, ENGINEERING_SAMPLE_NAME } from '../samples/engineering-sample-dxf'
import type {
  BlockSummaryInfo,
  CadEngineAdapter,
  CadWarning,
  DocumentTabItem,
  DrawingInfo,
  EditorCommandId,
  EntityEditableFields,
  EntityPropertyPatch,
  LayerInfo,
  LayerPropertyPatch,
  LayoutTabInfo,
  LoadProgressEvent,
  OsnapModeKey,
  OsnapPointResult,
  OsnapSettings,
  Point2D,
  PreviewLineStyle,
  PreviewShape,
  RecentFileEntry,
  SelectedEntityInfo,
  UndoRedoState,
  ViewInteractionMode
} from '../shared/types'

// Independent Stage 2 services (zero @mlightcad/* imports inside UI)
const docSvc = new DocumentManagementService()
const layerSvc = new LayerService()
const selectionSvc = new SelectionService()
const renderSvc = new RenderingStateService()
const measureSvc = new MeasurementService()
const osnapSvc = new OsnapService()
const errorSvc = new ErrorHandlingService()
const fontSvc = new FontManagementService()
const offlineSvc = new OfflineManagementService()
const recoverySvc = new DrawingRecoveryService()
const exportSvc = new ExportService()

let engine: CadEngineAdapter | null = null
let toolbarDockCtl: ReturnType<typeof attachDraggableToolbarController> | null = null
let disposeOffline: (() => void) | null = null
let persistTimer: number | null = null
let isRestoringSession = false

function buildSessionTabsPayload(): { tabs: PersistedSessionTab[]; activeFileName: string | null } {
  const activeTab = tabs.value.find((t) => t.isActive) ?? null
  const activeLayout = activeInfo.value?.activeLayout ?? 'Model'
  const payload: PersistedSessionTab[] = tabs.value.map((t) => ({
    fileName: t.fileName,
    format: t.format,
    sizeBytes: 0,
    activeLayout: t.isActive ? activeLayout : 'Model',
    isDirty: t.isDirty,
    savedAt: Date.now()
  }))
  return { tabs: payload, activeFileName: activeTab?.fileName ?? null }
}

async function persistSessionNow() {
  if (isRestoringSession) return
  const { tabs: payload, activeFileName } = buildSessionTabsPayload()
  await recoverySvc.saveSession(payload, activeFileName)
}

function flushActiveEditsSnapshot() {
  if (isRestoringSession || !engine || !activeInfo.value) return
  try {
    const info = activeInfo.value
    const exported = engine.exportActiveDxf()
    const buf = new TextEncoder().encode(exported.content).buffer
    // Save latest working state under a clean .dxf name (never disguise DXF bytes as .dwg).
    const recoveryName = info.fileName.replace(/\.dwg$/i, '-recovered.dxf')
    void recoverySvc.saveSnapshot(info.fileName, 'dxf', buf).then(() => {
      if (recoveryName !== info.fileName) {
        void recoverySvc.saveSnapshot(recoveryName, 'dxf', buf)
      }
      void persistSessionNow()
    })
  } catch {
    void persistSessionNow()
  }
}

function schedulePersistActiveEdits() {
  if (isRestoringSession || !engine || !activeInfo.value) return
  if (persistTimer !== null) {
    window.clearTimeout(persistTimer)
  }
  persistTimer = window.setTimeout(() => {
    persistTimer = null
    flushActiveEditsSnapshot()
  }, 400)
}

function onVisibilityOrPageHide() {
  if (persistTimer !== null) {
    window.clearTimeout(persistTimer)
    persistTimer = null
    flushActiveEditsSnapshot()
  } else if (activeInfo.value) {
    void persistSessionNow()
  }
}

async function restorePreviousSession() {
  if (!engine) return
  const session = await recoverySvc.loadSession()
  if (!session || session.tabs.length === 0) return

  isRestoringSession = true
  loading.value = true
  try {
    let restoredCount = 0
    let activeTabId: string | null = null
    let activeLayoutToRestore = 'Model'

    for (const tab of session.tabs) {
      const snap = await recoverySvc.getSnapshot(tab.fileName)
      if (!snap || snap.buffer.byteLength === 0) continue
      try {
        // Never feed DXF snapshot bytes through the DWG reader.
        const openName =
          snap.format === 'dxf' && /\.dwg$/i.test(tab.fileName)
            ? tab.fileName.replace(/\.dwg$/i, '-recovered.dxf')
            : tab.fileName
        const info = await engine.openFile(openName, snap.buffer.slice(0))
        restoredCount++
        if (tab.fileName === session.activeFileName) {
          activeTabId = info.documentId
          activeLayoutToRestore = tab.activeLayout || 'Model'
        }
      } catch (err) {
        console.warn(`[CAD Lite] Could not restore "${tab.fileName}":`, err)
      }
    }

    if (activeTabId) {
      await engine.activateDocument(activeTabId)
      if (activeLayoutToRestore && activeLayoutToRestore.toLowerCase() !== 'model') {
        engine.switchLayout(activeLayoutToRestore)
      }
    }

    syncEngineSnapshots()
    if (restoredCount > 0) {
      cmdOutput.value = `Restored ${restoredCount} open drawing(s) from your previous session.`
    }
  } finally {
    loading.value = false
    progress.value = null
    isRestoringSession = false
  }
}

const shellRef = ref<HTMLElement | null>(null)
const viewportRef = ref<HTMLElement | null>(null)
const canvasHostRef = ref<HTMLElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const cmdInputRef = ref<HTMLInputElement | null>(null)

const ready = ref(false)
const loading = ref(false)
const progress = ref<LoadProgressEvent | null>(null)
const isDraggingFile = ref(false)
const showLeftPanel = ref(true)
const leftTab = ref<'layers' | 'blocks'>('layers')
const showRightPanel = ref(true)
const rightTab = ref<'properties' | 'info'>('properties')
const activeMenu = ref<string | null>(null)
const showAboutModal = ref(false)

const tabs = ref<DocumentTabItem[]>([])
const activeInfo = ref<DrawingInfo | null>(null)
const layouts = ref<LayoutTabInfo[]>([])
const blocks = ref<BlockSummaryInfo[]>([])
const editingBlockName = ref<string | null>(null)
const layers = ref<LayerInfo[]>([])
const availableLineTypes = ref<string[]>([...STANDARD_LINETYPE_NAMES])
const availableTextStyles = ref<string[]>([...STANDARD_TEXT_STYLE_NAMES])
const layerFilter = ref('')
const expandedLayerName = ref<string | null>(null)
const showAllLayersBar = ref(false)
const allLayersColor = ref<string>('keep')
const allLayersLineType = ref<string>('keep')
const allLayersLineWeight = ref<string>('keep')
const filletRadius = ref<number>(0)
const hatchPattern = ref<string>('ANSI31')
const hatchScale = ref<number>(10)
const hatchColorSelect = ref<string>('bylayer')
const hatchBoundaryMode = ref<'entity' | 'points'>('entity')
const selection = ref<SelectedEntityInfo[]>([])
const warnings = ref<CadWarning[]>([])
const recentFiles = ref<RecentFileEntry[]>([])
const toast = ref<{ severity: 'info' | 'warning' | 'error'; text: string } | null>(null)
const historyState = ref<UndoRedoState>({
  canUndo: false,
  canRedo: false,
  undoLabel: null,
  redoLabel: null
})

// Editable properties form model (only relevant fields rendered per entity type)
const propDraft = ref<EntityEditableFields | null>(null)
const propColorSelect = ref<string>('bylayer')

// View & snap state
const interactionMode = ref<ViewInteractionMode>('select')
const gridVisible = ref(true)
const crosshairVisible = ref(true)
const bgTheme = ref<'black' | 'white'>('black')
const osnapSettings = ref<OsnapSettings>(osnapSvc.getSettings())
const osnapEnabled = computed(() => osnapSettings.value.enabled)
const showOsnapMenu = ref(false)
const activeSnap = ref<OsnapPointResult | null>(null)
const measureAnchorScreen = ref<Point2D | null>(null)
const orthoEnabled = ref(false)
const shiftKeyDown = ref(false)
const effectiveOrtho = computed(() => orthoEnabled.value || shiftKeyDown.value)
const cursorWorld = ref<Point2D>({ x: 0, y: 0 })
const cursorScreen = ref<Point2D>({ x: -100, y: -100 })
const isPointerInCanvas = ref(false)

// Active interactive Draw/Modify command state machine
const activeCmd = ref<CommandSession | null>(null)
const zoomDragStart = ref<Point2D | null>(null)
const zoomDragCurrent = ref<Point2D | null>(null)
const midPanLastScreen = ref<Point2D | null>(null)

// Live preview style (dotted by default) & Hold-Drag Move/Copy state
const previewStyle = ref<PreviewLineStyle>('dotted')
const floatingToolbarState = ref<FloatingToolbarState>({
  dock: 'right',
  x: 100,
  y: 60,
  visible: true
})
const dragCopyMode = ref(false)
const dragState = ref<{
  ids: string[]
  baseWorld: Point2D
  ghostShapes: PreviewShape[]
} | null>(null)
const stretchDragState = ref<{
  ids: string[]
  grabWorld: Point2D
} | null>(null)
const cmdGhostShapes = ref<PreviewShape[]>([])
const viewTick = ref(0)

const previewDashAttr = computed(() => {
  switch (previewStyle.value) {
    case 'dotted':
      return '3 4'
    case 'dashed':
      return '8 5'
    default:
      return undefined
  }
})

const previewStyleLabel = computed(() => {
  switch (previewStyle.value) {
    case 'dotted':
      return 'Dotted'
    case 'dashed':
      return 'Dashed'
    case 'solid':
      return 'Solid'
    case 'off':
      return 'Off'
  }
})

function cyclePreviewStyle() {
  const order: PreviewLineStyle[] = ['dotted', 'dashed', 'solid', 'off']
  const idx = order.indexOf(previewStyle.value)
  previewStyle.value = order[(idx + 1) % order.length]
  cmdOutput.value = `Creation preview style: ${previewStyleLabel.value}.`
}

function setPreviewStyle(style: PreviewLineStyle) {
  closeMenu()
  previewStyle.value = style
  cmdOutput.value = `Creation preview style: ${previewStyleLabel.value}.`
}

// Command line & AutoCAD-style autocomplete suggestions
const cmdInput = ref('')
const cmdOutput = ref(
  'CAD Lite ready. Start typing any command or shortcut (L, PL, C, REC, XL, M, CO, RO, TR, EX, PU, BE)…'
)
const cmdSuggestIdx = ref(0)
const showCmdSuggestions = ref(false)

const cmdSuggestions = computed<CommandCatalogEntry[]>(() => {
  // Show suggestions only when not waiting for free-form TEXT/MTEXT content.
  if (
    activeCmd.value &&
    (activeCmd.value.id === 'TEXT' ||
      activeCmd.value.id === 'MTEXT' ||
      activeCmd.value.id === 'MLEADER') &&
    activeCmd.value.step === 1
  ) {
    return []
  }
  return suggestCommands(cmdInput.value, 8)
})

watch(cmdInput, (val) => {
  cmdSuggestIdx.value = 0
  showCmdSuggestions.value = val.trim().length > 0 && !/^[@+-]?\d/.test(val.trim())
})

function pickCmdSuggestion(entry: CommandCatalogEntry) {
  cmdInput.value = entry.command
  showCmdSuggestions.value = false
  onSubmitCommand()
}

function onCmdKeyDown(e: KeyboardEvent) {
  const list = cmdSuggestions.value
  if (showCmdSuggestions.value && list.length > 0) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      cmdSuggestIdx.value = (cmdSuggestIdx.value + 1) % list.length
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      cmdSuggestIdx.value = (cmdSuggestIdx.value - 1 + list.length) % list.length
      return
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      cmdInput.value = list[cmdSuggestIdx.value]?.command ?? list[0].command
      return
    }
    if (e.key === 'Enter' && !activeCmd.value) {
      e.preventDefault()
      const chosen = list[cmdSuggestIdx.value] ?? list[0]
      pickCmdSuggestion(chosen)
      return
    }
  }
}

// Offline status
const offlineStatus = ref<OfflineStatus>({
  isOnline: navigator.onLine,
  serviceWorkerActive: false,
  offlineReady: false
})

const hasUnsavedTabs = computed(() => tabs.value.some((t) => t.isDirty))
const activeTabDirty = computed(() => tabs.value.find((t) => t.isActive)?.isDirty ?? false)

const activeSnapDef = computed(() =>
  activeSnap.value ? osnapSvc.getModeDefinition(activeSnap.value.mode) : null
)

const filteredLayers = computed(() => {
  const q = layerFilter.value.trim().toLowerCase()
  if (!q) return layers.value
  return layers.value.filter((l) => l.name.toLowerCase().includes(q))
})

const visibleLayerCount = computed(() => layers.value.filter((l) => !l.isOff).length)

const commandPromptLabel = computed(() =>
  activeCmd.value ? activeCmd.value.prompt : 'Command:'
)

const zoomBoxStyle = computed(() => {
  if (!zoomDragStart.value || !zoomDragCurrent.value) return null
  const left = Math.min(zoomDragStart.value.x, zoomDragCurrent.value.x)
  const top = Math.min(zoomDragStart.value.y, zoomDragCurrent.value.y)
  const width = Math.abs(zoomDragCurrent.value.x - zoomDragStart.value.x)
  const height = Math.abs(zoomDragCurrent.value.y - zoomDragStart.value.y)
  return { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` }
})

const previewSvgShapes = computed(() => {
  void viewTick.value
  if (!engine || previewStyle.value === 'off') return []

  const worldShapes: PreviewShape[] = []
  const rawHover = cursorWorld.value

  // 1) Hold-Drag Move / Copy live ghost shapes
  if (dragState.value) {
    const base = dragState.value.baseWorld
    const hover = effectiveOrtho.value ? applyOrthoConstraint(base, rawHover) : rawHover
    const dx = hover.x - base.x
    const dy = hover.y - base.y
    worldShapes.push({ kind: 'line', points: [base, hover], color: dragCopyMode.value ? '#38bdf8' : '#22c55e' })
    for (const s of dragState.value.ghostShapes) {
      worldShapes.push({
        ...translatePreviewShape(s, dx, dy),
        color: dragCopyMode.value ? '#38bdf8' : '#22c55e'
      })
    }
  } else if (stretchDragState.value) {
    // 1b) Simplified direct click-and-drag STRETCH preview
    const grab = stretchDragState.value.grabWorld
    const hover = effectiveOrtho.value ? applyOrthoConstraint(grab, rawHover) : rawHover
    const dx = hover.x - grab.x
    const dy = hover.y - grab.y
    worldShapes.push({ kind: 'line', points: [grab, hover], dashed: true, color: '#22c55e' })
    worldShapes.push(...engine.getDirectStretchPreviewShapes(stretchDragState.value.ids, grab, dx, dy))
  } else if (activeCmd.value) {
    // 2) Draw/Modify command rubber-band + live transformed entity ghosts
    const base = activeCmd.value.points[activeCmd.value.points.length - 1] ?? null
    const hover = effectiveOrtho.value && base ? applyOrthoConstraint(base, rawHover) : rawHover
    worldShapes.push(...buildCommandPreview(activeCmd.value, hover))

    if (activeCmd.value.points.length === 1 && cmdGhostShapes.value.length > 0) {
      const p0 = activeCmd.value.points[0]
      if (activeCmd.value.id === 'MOVE' || activeCmd.value.id === 'COPY') {
        const dx = hover.x - p0.x
        const dy = hover.y - p0.y
        const c = activeCmd.value.id === 'COPY' ? '#38bdf8' : '#22c55e'
        for (const s of cmdGhostShapes.value) {
          worldShapes.push({ ...translatePreviewShape(s, dx, dy), color: c })
        }
      } else if (activeCmd.value.id === 'ROTATE') {
        const rad = (getAngleDegFromPoints(p0, hover) * Math.PI) / 180
        for (const s of cmdGhostShapes.value) {
          worldShapes.push({ ...rotatePreviewShape(s, p0, rad), color: '#22c55e' })
        }
      } else if (activeCmd.value.id === 'MIRROR') {
        for (const s of cmdGhostShapes.value) {
          worldShapes.push({ ...mirrorPreviewShape(s, p0, hover), color: '#f59e0b' })
        }
      }
    }
  }

  const out: Array<{
    kind: string
    x1?: number
    y1?: number
    x2?: number
    y2?: number
    pts?: string
    cx?: number
    cy?: number
    r?: number
    x?: number
    y?: number
    w?: number
    h?: number
    color: string
    dashed?: boolean
  }> = []

  const contrastColor = (raw: string) => {
    if (bgTheme.value !== 'white') return raw
    if (raw === '#38bdf8') return '#0284c7'
    if (raw === '#facc15') return '#b45309'
    return raw
  }

  for (const s of worldShapes) {
    const color = contrastColor(s.color ?? '#38bdf8')
    const dashed = s.dashed !== false
    if (s.kind === 'line' && s.points && s.points.length === 2) {
      const a = engine.worldToScreen(s.points[0])
      const b = engine.worldToScreen(s.points[1])
      if (a && b) out.push({ kind: 'line', x1: a.x, y1: a.y, x2: b.x, y2: b.y, color, dashed })
    } else if (s.kind === 'polyline' && s.points && s.points.length >= 2) {
      const ptsWorld = s.closed ? [...s.points, s.points[0]] : s.points
      const screenPts = ptsWorld
        .map((p) => engine?.worldToScreen(p))
        .filter((p): p is Point2D => Boolean(p))
      if (screenPts.length >= 2) {
        out.push({
          kind: 'polyline',
          pts: screenPts.map((p) => `${p.x},${p.y}`).join(' '),
          color,
          dashed
        })
      }
    } else if (s.kind === 'circle' && s.center && s.radius) {
      const c = engine.worldToScreen(s.center)
      const edge = engine.worldToScreen({ x: s.center.x + s.radius, y: s.center.y })
      if (c && edge) {
        out.push({
          kind: 'circle',
          cx: c.x,
          cy: c.y,
          r: Math.hypot(edge.x - c.x, edge.y - c.y),
          color,
          dashed
        })
      }
    } else if (
      s.kind === 'arc' &&
      s.center &&
      s.radius &&
      s.startAngleRad !== undefined &&
      s.endAngleRad !== undefined
    ) {
      const segs = 28
      let span = s.endAngleRad - s.startAngleRad
      if (span <= 0) span += Math.PI * 2
      const screenPts: Point2D[] = []
      for (let i = 0; i <= segs; i++) {
        const a = s.startAngleRad + (span * i) / segs
        const sp = engine.worldToScreen({
          x: s.center.x + s.radius * Math.cos(a),
          y: s.center.y + s.radius * Math.sin(a)
        })
        if (sp) screenPts.push(sp)
      }
      if (screenPts.length >= 2) {
        out.push({
          kind: 'polyline',
          pts: screenPts.map((p) => `${p.x},${p.y}`).join(' '),
          color,
          dashed
        })
      }
    } else if (s.kind === 'rect' && s.points && s.points.length === 2) {
      const a = engine.worldToScreen(s.points[0])
      const b = engine.worldToScreen(s.points[1])
      if (a && b) {
        out.push({
          kind: 'rect',
          x: Math.min(a.x, b.x),
          y: Math.min(a.y, b.y),
          w: Math.abs(b.x - a.x),
          h: Math.abs(b.y - a.y),
          color,
          dashed
        })
      }
    }
  }
  return out
})

const dwgWriterReason = computed(
  () => engine?.getDwgWriterStatus().reason ?? 'Native DWG saving is not available in Version 1.'
)

const menuNames = ['File', 'Edit', 'View', 'Draw', 'Modify', 'Annotate', 'Layers', 'Measure', 'Settings', 'Help']

const drawTools: Array<{ id: EditorCommandId; label: string }> = [
  { id: 'LINE', label: 'Line' },
  { id: 'POLYLINE', label: 'Polyline' },
  { id: 'CIRCLE', label: 'Circle' },
  { id: 'ARC', label: 'Arc' },
  { id: 'RECTANGLE', label: 'Rect' },
  { id: 'XLINE_H', label: 'XLine H' },
  { id: 'XLINE_V', label: 'XLine V' },
  { id: 'ARROW', label: 'Arrow' },
  { id: 'HATCH', label: 'Hatch' },
  { id: 'TEXT', label: 'Text' },
  { id: 'MTEXT', label: 'MText' }
]

const modifyTools: Array<{ id: EditorCommandId; label: string }> = [
  { id: 'MOVE', label: 'Move' },
  { id: 'COPY', label: 'Copy' },
  { id: 'ROTATE', label: 'Rotate' },
  { id: 'MIRROR', label: 'Mirror' },
  { id: 'SCALE', label: 'Scale' },
  { id: 'OFFSET', label: 'Offset' },
  { id: 'TRIM', label: 'Trim' },
  { id: 'EXTEND', label: 'Extend' },
  { id: 'FILLET', label: 'Fillet' },
  { id: 'STRETCH', label: 'Stretch' },
  { id: 'MATCHPROP', label: 'Match Prop' },
  { id: 'DELETE', label: 'Delete' }
]

const dimensionTools: Array<{ id: EditorCommandId; label: string; title: string }> = [
  { id: 'MLEADER', label: 'Leader', title: 'MultiLeader Callout Annotation (MLD / LE)' },
  { id: 'DIMLINEAR', label: 'Lin', title: 'Linear Dimension (DLI)' },
  { id: 'DIMALIGNED', label: 'Ali', title: 'Aligned Dimension (DAL)' },
  { id: 'DIMANGULAR', label: 'Ang', title: 'Angular Dimension (DAN)' },
  { id: 'DIMRADIUS', label: 'Rad', title: 'Radius Dimension (DRA)' },
  { id: 'DIMDIAMETER', label: 'Dia', title: 'Diameter Dimension (DDI)' }
]

const layerColorPresets = [
  { label: 'Red (1)', value: 1 },
  { label: 'Yellow (2)', value: 2 },
  { label: 'Green (3)', value: 3 },
  { label: 'Cyan (4)', value: 4 },
  { label: 'Blue (5)', value: 5 },
  { label: 'Magenta (6)', value: 6 },
  { label: 'White (7)', value: 7 },
  { label: 'Grey (8)', value: 8 },
  { label: 'Light Grey (9)', value: 9 },
  { label: 'Orange (30)', value: 30 },
  { label: 'Amber (40)', value: 40 },
  { label: 'Sky Blue (140)', value: 140 }
]

const colorPresets = [
  { label: 'ByLayer', value: 'bylayer' },
  { label: 'Red (1)', value: '1' },
  { label: 'Yellow (2)', value: '2' },
  { label: 'Green (3)', value: '3' },
  { label: 'Cyan (4)', value: '4' },
  { label: 'Blue (5)', value: '5' },
  { label: 'Magenta (6)', value: '6' },
  { label: 'White (7)', value: '7' },
  { label: 'Grey (8)', value: '8' }
]

watch(
  selection,
  (items) => {
    if (items.length === 1 && engine) {
      const fields = engine.getEditableFields(items[0].objectId)
      propDraft.value = fields ? { ...fields } : null
      propColorSelect.value =
        fields && fields.colorIndex !== null ? String(fields.colorIndex) : 'bylayer'
    } else {
      propDraft.value = null
    }
  },
  { deep: false }
)

function showToast(text: string, severity: 'info' | 'warning' | 'error' = 'info') {
  toast.value = { text, severity }
}

const selectedBlockName = computed(() => {
  if (selection.value.length !== 1) return null
  const sel = selection.value[0]
  if (sel.type !== 'INSERT') return null
  const prop = sel.properties.find((p) => p.label === 'Block Name')
  return prop && prop.value && prop.value !== '—' ? prop.value : null
})

function syncEngineSnapshots() {
  if (!engine) return
  const nextLayers = engine.getLayers()
  layerSvc.setLayers(nextLayers)
  layers.value = nextLayers
  availableLineTypes.value = engine.getAvailableLineTypes()
  availableTextStyles.value = engine.getAvailableTextStyles()

  const nextSelection = engine.getSelection()
  selectionSvc.setSelection(nextSelection)
  selection.value = nextSelection

  const nextTabs = engine.getOpenTabs()
  docSvc.setTabs(nextTabs)
  tabs.value = nextTabs

  const info = engine.getActiveDrawingInfo()
  docSvc.setActiveInfo(info)
  activeInfo.value = info
  layouts.value = engine.getLayouts()
  blocks.value = engine.getBlocks()
  editingBlockName.value = engine.getEditingBlockName()
  bgTheme.value = engine.getBackgroundTheme()

  historyState.value = engine.getHistoryState()
}

function handlePurgeUnused() {
  closeMenu()
  if (!engine || !activeInfo.value) {
    showToast('Open a drawing first.', 'warning')
    return
  }
  const ok = window.confirm(
    'Purge all unused layers and unused block definitions from this drawing?'
  )
  if (!ok) return
  const res = engine.purgeUnused()
  syncEngineSnapshots()
  if (res.totalPurged === 0) {
    cmdOutput.value = 'PURGE: No unused layers or blocks found.'
    showToast('Drawing is already clean — nothing to purge.', 'info')
  } else {
    const msg = `PURGE complete: removed ${res.purgedBlocks.length} block(s) and ${res.purgedLayers.length} layer(s).`
    cmdOutput.value = msg
    showToast(msg, 'info')
  }
}

function handleOpenBlockEditor(blockName: string) {
  closeMenu()
  if (!engine || !activeInfo.value) return
  cancelActiveCommand()
  const ok = engine.openBlockEditor(blockName)
  if (ok) {
    syncEngineSnapshots()
    cmdOutput.value = `Block Editor opened for "${blockName}". Edit geometry and click Close Block Editor to update all references.`
    showToast(`Editing block "${blockName}"`, 'info')
  } else {
    cmdOutput.value = `Block "${blockName}" not found or cannot be edited.`
    showToast(`Could not open block "${blockName}".`, 'warning')
  }
}

function handleCloseBlockEditor() {
  closeMenu()
  if (!engine) return
  cancelActiveCommand()
  const prev = editingBlockName.value
  const ok = engine.closeBlockEditor()
  if (ok) {
    syncEngineSnapshots()
    cmdOutput.value = `Closed Block Editor for "${prev ?? ''}" and refreshed all block references.`
    showToast('Block Editor closed — references updated.', 'info')
  }
}

function handleToggleBackground() {
  closeMenu()
  if (!engine) return
  bgTheme.value = engine.toggleBackgroundTheme()
  cmdOutput.value = `Drawing background switched to ${bgTheme.value === 'black' ? 'Black' : 'White'}.`
}

function handleSwitchLayout(layoutName: string) {
  closeMenu()
  if (!engine || !activeInfo.value) return
  cancelActiveCommand()
  const ok = engine.switchLayout(layoutName)
  if (ok) {
    syncEngineSnapshots()
    bgTheme.value = engine.getBackgroundTheme()
    cmdOutput.value = `Switched to layout "${layoutName}".`
    void persistSessionNow()
  } else {
    cmdOutput.value = `Layout "${layoutName}" not found in this drawing.`
  }
}

function onBeforeUnload(e: BeforeUnloadEvent) {
  if (hasUnsavedTabs.value) {
    e.preventDefault()
    e.returnValue = ''
  }
}

onMounted(async () => {
  disposeOffline = offlineSvc.initialize()
  offlineSvc.subscribe((st) => {
    offlineStatus.value = st
  })

  void fontSvc.loadLocalCatalog()
  recentFiles.value = await recoverySvc.listRecentFiles()

  window.addEventListener('keydown', onGlobalKeyDown)
  window.addEventListener('keyup', onGlobalKeyUp)
  window.addEventListener('blur', onWindowBlur)
  window.addEventListener('click', onGlobalClick)
  window.addEventListener('beforeunload', onBeforeUnload)
  window.addEventListener('pagehide', onVisibilityOrPageHide)

  if (!canvasHostRef.value) return
  try {
    engine = createCadEngineAdapter()
    await engine.initialize(canvasHostRef.value, {
      onCursorMove(pt) {
        if (!activeSnap.value) cursorWorld.value = pt
      },
      onSelectionChange(items) {
        selectionSvc.setSelection(items)
        selection.value = items
        if (items.length > 0 && !activeCmd.value) {
          rightTab.value = 'properties'
        }
      },
      onProgress(p) {
        progress.value = p
      },
      onWarning(w) {
        warnings.value = [w, ...warnings.value].slice(0, 100)
      },
      onDocumentsChange(nextTabs) {
        docSvc.setTabs(nextTabs)
        tabs.value = nextTabs
      },
      onHistoryChange(state) {
        historyState.value = state
        if (state.canUndo || state.canRedo) {
          schedulePersistActiveEdits()
        }
      }
    })
    engine.setOsnapSettings(osnapSettings.value)
    if (canvasHostRef.value) {
      toolbarDockCtl = attachDraggableToolbarController(canvasHostRef.value, (st) => {
        floatingToolbarState.value = st
      })
      floatingToolbarState.value = toolbarDockCtl.getState()
    }
    ready.value = true
    await restorePreviousSession()
  } catch (err) {
    const msg = errorSvc.captureError(err, 'Viewer initialization failed')
    showToast(msg, 'error')
  }
})

onBeforeUnmount(() => {
  if (persistTimer !== null) {
    window.clearTimeout(persistTimer)
    persistTimer = null
  }
  window.removeEventListener('keydown', onGlobalKeyDown)
  window.removeEventListener('keyup', onGlobalKeyUp)
  window.removeEventListener('blur', onWindowBlur)
  window.removeEventListener('click', onGlobalClick)
  window.removeEventListener('beforeunload', onBeforeUnload)
  window.removeEventListener('pagehide', onVisibilityOrPageHide)
  disposeOffline?.()
  toolbarDockCtl?.dispose()
  toolbarDockCtl = null
  engine?.dispose()
  engine = null
})

function onGlobalClick(e: MouseEvent) {
  const target = e.target as HTMLElement | null
  if (!target?.closest('.menu-item')) {
    activeMenu.value = null
  }
  if (!target?.closest('.osnap-popover-wrap')) {
    showOsnapMenu.value = false
  }
}

function isTypingInInput(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

function notifyViewportResize() {
  window.requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
  window.setTimeout(() => window.dispatchEvent(new Event('resize')), 60)
}

function toggleLeftPanel() {
  showLeftPanel.value = !showLeftPanel.value
  notifyViewportResize()
}

function toggleRightPanel() {
  showRightPanel.value = !showRightPanel.value
  notifyViewportResize()
}

function onGlobalKeyUp(e: KeyboardEvent) {
  if (e.key === 'Shift') {
    shiftKeyDown.value = false
  }
}

function onWindowBlur() {
  shiftKeyDown.value = false
}

function onGlobalKeyDown(e: KeyboardEvent) {
  if (e.key === 'Shift') {
    shiftKeyDown.value = true
  }
  if (e.key === 'F3') {
    e.preventDefault()
    toggleOsnap()
    return
  }
  if (e.key === 'F8') {
    e.preventDefault()
    toggleOrtho()
    return
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
    e.preventDefault()
    void openFilesDialog()
    return
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    void handleSaveAsDxf()
    return
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    if (!isTypingInInput(e.target)) {
      e.preventDefault()
      handleUndo()
    }
    return
  }
  if (
    (e.ctrlKey || e.metaKey) &&
    (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))
  ) {
    if (!isTypingInInput(e.target)) {
      e.preventDefault()
      handleRedo()
    }
    return
  }
  if (e.key === 'Delete' && !isTypingInInput(e.target) && selection.value.length > 0 && !activeCmd.value) {
    e.preventDefault()
    startCommand('DELETE')
    return
  }
  if ((e.ctrlKey || e.metaKey) && e.key === '1') {
    e.preventDefault()
    toggleRightPanel()
    return
  }
  if ((e.ctrlKey || e.metaKey) && e.key === '2') {
    e.preventDefault()
    toggleLeftPanel()
    return
  }
  if (e.key === 'Escape') {
    const hadSelection = selection.value.length > 0
    showCmdSuggestions.value = false
    cancelActiveCommand()
    if (engine) {
      engine.clearSelection()
    }
    selection.value = []
    propDraft.value = null
    if (hadSelection) {
      cmdOutput.value = 'Selection cleared.'
    }
    return
  }

  // AutoCAD-style dynamic command input: start typing letters anywhere on the canvas!
  if (
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !showAboutModal.value &&
    !isTypingInInput(e.target) &&
    /^[a-zA-Z?]$/.test(e.key)
  ) {
    e.preventDefault()
    cmdInput.value += e.key
    cmdInputRef.value?.focus()
  }
}

function toggleMenu(name: string) {
  activeMenu.value = activeMenu.value === name ? null : name
}

function closeMenu() {
  activeMenu.value = null
}

function cancelActiveCommand() {
  activeMenu.value = null
  showOsnapMenu.value = false
  zoomDragStart.value = null
  zoomDragCurrent.value = null
  dragState.value = null
  stretchDragState.value = null
  cmdGhostShapes.value = []
  activeSnap.value = null
  measureAnchorScreen.value = null
  measureSvc.reset()
  if (activeCmd.value) {
    cmdOutput.value = `Command ${activeCmd.value.id} cancelled.`
    activeCmd.value = null
  }
  setMode('select')
}

function startHoldDrag(copy: boolean) {
  closeMenu()
  if (!engine || !activeInfo.value) {
    showToast('Open or create a drawing first.', 'warning')
    return
  }
  activeCmd.value = null
  cmdGhostShapes.value = []
  dragState.value = null
  dragCopyMode.value = copy
  interactionMode.value = 'drag-move'
  engine.setInteractionMode('drag-move')
  cmdOutput.value = copy
    ? 'HOLD COPY: Press & hold on an item, drag it around the screen, and release to place a copy (ESC to exit).'
    : 'HOLD MOVE: Press & hold on an item, drag it around the screen, and release to move it (ESC to exit).'
}

async function handleNewDrawing() {
  closeMenu()
  if (!engine) return
  loading.value = true
  try {
    const info = await engine.newBlankDrawing(`drawing-${tabs.value.length + 1}.dxf`)
    syncEngineSnapshots()
    try {
      const exported = engine.exportActiveDxf()
      const buf = new TextEncoder().encode(exported.content).buffer
      await recoverySvc.saveSnapshot(info.fileName, 'dxf', buf)
    } catch {
      // non-fatal
    }
    await persistSessionNow()
    cmdOutput.value = `Created blank drawing "${info.fileName}" (mm). Ready to draw!`
    showToast(`Created ${info.fileName}`, 'info')
  } catch (err) {
    showToast(errorSvc.captureError(err, 'Failed to create blank drawing'), 'error')
  } finally {
    loading.value = false
  }
}

async function openFilesDialog() {
  closeMenu()
  if (!engine || loading.value) return
  try {
    if (supportsFileSystemAccessApi()) {
      const picked = await pickLocalCadFilesViaFsApi()
      if (picked && picked.length > 0) {
        for (const f of picked) {
          await openBuffer(f.fileName, f.buffer, f.sizeBytes, f.format)
        }
        return
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return
  }
  fileInputRef.value?.click()
}

async function onFallbackFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const files = input.files
  if (!files || !files.length) return
  for (const file of Array.from(files)) {
    try {
      const opened = await readFileObject(file)
      await openBuffer(opened.fileName, opened.buffer, opened.sizeBytes, opened.format)
    } catch (err) {
      showToast(errorSvc.captureError(err, `Failed to read ${file.name}`), 'error')
    }
  }
  input.value = ''
}

async function onDropFiles(event: DragEvent) {
  isDraggingFile.value = false
  const files = event.dataTransfer?.files
  if (!files || !files.length) return
  for (const file of Array.from(files)) {
    try {
      const opened = await readFileObject(file)
      await openBuffer(opened.fileName, opened.buffer, opened.sizeBytes, opened.format)
    } catch (err) {
      showToast(errorSvc.captureError(err, `Failed to drop ${file.name}`), 'error')
    }
  }
}

async function loadSampleDrawing() {
  closeMenu()
  const buffer = new TextEncoder().encode(ENGINEERING_SAMPLE_DXF).buffer
  await openBuffer(ENGINEERING_SAMPLE_NAME, buffer, buffer.byteLength, 'dxf')
}

async function reopenRecentFile(rf: RecentFileEntry) {
  if (!engine || loading.value) return
  try {
    const snaps = await recoverySvc.listSnapshots()
    const match = snaps.find((s) => s.fileName === rf.fileName)
    if (!match) {
      showToast(
        `"${rf.fileName}" is not cached locally in IndexedDB (files >25 MB are not cached). Click Open to re-select it.`,
        'info'
      )
      return
    }
    await openBuffer(match.fileName, match.buffer.slice(0), match.sizeBytes, match.format)
  } catch (err) {
    showToast(errorSvc.captureError(err, `Failed to reopen ${rf.fileName}`), 'error')
  }
}

async function openBuffer(
  fileName: string,
  buffer: ArrayBuffer,
  sizeBytes: number,
  format: 'dxf' | 'dwg'
) {
  if (!engine) return
  loading.value = true
  toast.value = null
  // Clone BEFORE openFile(): MLightCAD's AcDbWorkerManager transfers the ArrayBuffer
  // to the Web Worker (postMessage(msg, [input])), detaching the original buffer.
  const snapshotCopy = buffer.slice(0)
  try {
    const info = await engine.openFile(fileName, buffer)
    syncEngineSnapshots()
    rightTab.value = info.unsupportedEntities.length > 0 ? 'info' : 'properties'
    cmdOutput.value = `Opened ${info.fileName} (${info.entityCount} entities, ${info.layerCount} layers, ${info.loadTimeMs} ms).`

    recentFiles.value = await recoverySvc.recordRecentFile(fileName, format, sizeBytes)
    const savedSnap = await recoverySvc.saveSnapshot(fileName, format, snapshotCopy)
    await persistSessionNow()

    if (!savedSnap) {
      showToast(
        `Loaded ${fileName}, but it could not be cached locally for page-refresh restore (check browser storage or >50 MB limit).`,
        'warning'
      )
    } else if (info.unsupportedEntities.length > 0) {
      const list = info.unsupportedEntities.map((u) => `${u.type} (${u.count})`).join(', ')
      showToast(`Unsupported/proxy entities detected: ${list}. See Drawing Info tab.`, 'warning')
    } else {
      showToast(`Loaded ${fileName} in ${info.loadTimeMs} ms.`, 'info')
    }
  } catch (err) {
    const msg = errorSvc.captureError(err, `Failed to open ${fileName}`)
    cmdOutput.value = msg
    showToast(msg, 'error')
  } finally {
    loading.value = false
    progress.value = null
  }
}

async function handleActivateTab(tabId: string) {
  if (!engine) return
  cancelActiveCommand()
  await engine.activateDocument(tabId)
  syncEngineSnapshots()
  void persistSessionNow()
}

async function handleCloseTab(tabId: string) {
  if (!engine) return
  const tab = tabs.value.find((t) => t.id === tabId)
  if (tab?.isDirty) {
    const ok = window.confirm(
      `"${tab.fileName}" has unsaved changes. Close without saving a DXF export?`
    )
    if (!ok) return
  }
  cancelActiveCommand()
  await engine.closeDocument(tabId)
  syncEngineSnapshots()
  void persistSessionNow()
}

function handleToggleLayer(layer: LayerInfo) {
  if (!engine) return
  const nextVisible = layer.isOff
  const ok = engine.setLayerVisibility(layer.name, nextVisible)
  if (ok) {
    layerSvc.setLocalVisibility(layer.name, nextVisible)
    layers.value = layerSvc.getLayers()
    cmdOutput.value = `Layer "${layer.name}" turned ${nextVisible ? 'ON' : 'OFF'}.`
  }
}

function handleUpdateLayerStyle(layerName: string, patch: LayerPropertyPatch) {
  if (!engine) return
  const ok = engine.updateLayerProperties(layerName, patch)
  if (ok) {
    syncEngineSnapshots()
    schedulePersistActiveEdits()
    const parts: string[] = []
    if (patch.colorIndex !== undefined) parts.push(`Color ${patch.colorIndex}`)
    if (patch.lineType !== undefined) parts.push(patch.lineType)
    if (patch.lineWeight !== undefined) parts.push(formatLineWeightLabel(patch.lineWeight))
    cmdOutput.value = `Layer "${layerName}" updated (${parts.join(', ')}).`
  }
}

function handleApplyAllLayersStyle() {
  if (!engine) return
  const patch: LayerPropertyPatch = {}
  if (allLayersColor.value !== 'keep') {
    patch.colorIndex = Number(allLayersColor.value)
  }
  if (allLayersLineType.value !== 'keep') {
    patch.lineType = allLayersLineType.value
  }
  if (allLayersLineWeight.value !== 'keep') {
    patch.lineWeight = Number(allLayersLineWeight.value)
  }
  if (patch.colorIndex === undefined && patch.lineType === undefined && patch.lineWeight === undefined) {
    showToast('Choose a Color, Line Type, or Line Weight to apply to all layers.', 'warning')
    return
  }
  const count = engine.updateAllLayersProperties(patch)
  if (count > 0) {
    syncEngineSnapshots()
    schedulePersistActiveEdits()
    cmdOutput.value = `Updated style on ${count} layer(s).`
    showToast(`Applied layer style to ${count} layer(s).`, 'info')
  }
}

function handleUndo() {
  closeMenu()
  if (!engine) return
  const label = engine.undo()
  if (label) {
    syncEngineSnapshots()
    cmdOutput.value = `Undid: ${label}`
  }
}

function handleRedo() {
  closeMenu()
  if (!engine) return
  const label = engine.redo()
  if (label) {
    syncEngineSnapshots()
    cmdOutput.value = `Redid: ${label}`
  }
}

function handleApplyProperties() {
  if (!engine || !propDraft.value) return
  const d = propDraft.value
  const patch: EntityPropertyPatch = {
    layer: d.layer,
    colorIndex: propColorSelect.value === 'bylayer' ? null : Number(propColorSelect.value),
    lineType: d.lineType,
    lineWeight: Number(d.lineWeight)
  }
  if (d.type === 'LINE') {
    patch.startX = Number(d.startX)
    patch.startY = Number(d.startY)
    patch.endX = Number(d.endX)
    patch.endY = Number(d.endY)
  } else if (d.type === 'CIRCLE') {
    patch.centerX = Number(d.centerX)
    patch.centerY = Number(d.centerY)
    patch.radius = Number(d.radius)
  } else if (d.type === 'ARC') {
    patch.centerX = Number(d.centerX)
    patch.centerY = Number(d.centerY)
    patch.radius = Number(d.radius)
    patch.startAngleDeg = Number(d.startAngleDeg)
    patch.endAngleDeg = Number(d.endAngleDeg)
  } else if (d.type === 'TEXT' || d.type === 'MTEXT') {
    patch.textContent = d.textContent ?? ''
    patch.textHeight = Number(d.textHeight)
    patch.textStyle = d.textStyle
    patch.posX = Number(d.posX)
    patch.posY = Number(d.posY)
  } else if (d.type === 'MULTILEADER' || d.type === 'MLEADER') {
    patch.arrowSize = Number(d.arrowSize)
    if (!d.isArrowOnly) {
      patch.textContent = d.textContent ?? ''
      patch.textHeight = Number(d.textHeight)
      patch.textStyle = d.textStyle
      if (d.doglegLength !== undefined) patch.doglegLength = Number(d.doglegLength)
    }
  } else if (d.type === 'LEADER') {
    patch.arrowSize = Number(d.arrowSize)
    patch.dimScale = Number(d.dimScale)
    patch.dimTextHeight = Number(d.dimTextHeight)
  } else if (d.type === 'HATCH') {
    patch.hatchPattern = d.hatchPattern || 'ANSI31'
    patch.hatchScale = Number(d.hatchScale)
    patch.hatchAngleDeg = Number(d.hatchAngleDeg)
  } else if (d.arrowSize !== undefined || d.dimTextHeight !== undefined || d.dimScale !== undefined) {
    patch.arrowSize = Number(d.arrowSize)
    patch.dimTextHeight = Number(d.dimTextHeight)
    patch.dimScale = Number(d.dimScale)
    patch.dimTextOverride = d.dimTextOverride ?? ''
  }

  const ok = engine.applyPropertyEdit(d.objectId, patch)
  if (ok) {
    syncEngineSnapshots()
    cmdOutput.value = `Updated ${d.type} properties (reversible with Undo).`
    showToast(`Updated ${d.type} properties.`, 'info')
  }
}

function handleScaleArrowsAndLeaders(factor: number, scope?: 'selected' | 'all') {
  closeMenu()
  if (!engine || !activeInfo.value) {
    showToast('Open or create a drawing first.', 'warning')
    return
  }
  const hasSelectedArrowLeader = selection.value.some((s) =>
    /LEADER|DIMENSION/i.test(s.type)
  )
  const effectiveScope: 'selected' | 'all' =
    scope ?? (hasSelectedArrowLeader ? 'selected' : 'all')
  const count = engine.scaleArrowsAndLeaders(effectiveScope, factor)
  const pct = Math.round((factor - 1) * 100)
  const sign = pct >= 0 ? `+${pct}%` : `${pct}%`
  if (count === 0) {
    const targetMsg = effectiveScope === 'selected' ? 'selected items' : 'current drawing'
    cmdOutput.value = `No arrows, leaders, or dimensions found in ${targetMsg}.`
    showToast(`No arrows, leaders, or dimensions found in ${targetMsg}.`, 'warning')
    return
  }
  syncEngineSnapshots()
  const label = effectiveScope === 'selected' ? 'selected' : 'all'
  cmdOutput.value = `Resized ${count} ${label} arrow/leader/dimension(s) by ${sign} (Ctrl+Z to undo).`
  showToast(`Resized ${count} arrow/leader(s) by ${sign}.`, 'info')
}

function nudgePropField(
  field: 'arrowSize' | 'doglegLength' | 'textHeight' | 'dimScale' | 'dimTextHeight',
  factor: number
) {
  const d = propDraft.value
  if (!d) return
  const current = Number(d[field])
  const base = Number.isFinite(current) && current > 0 ? current : 1
  d[field] = Math.max(0.01, Number((base * factor).toFixed(4)))
  handleApplyProperties()
}

function startCommand(id: EditorCommandId) {
  closeMenu()
  if (!engine || !activeInfo.value) {
    showToast('Open or create a drawing first.', 'warning')
    return
  }

  const selectedIds = selection.value.map((s) => s.objectId)

  // Immediate DELETE if objects are already selected
  if (id === 'DELETE') {
    if (selectedIds.length === 0) {
      cmdOutput.value = 'DELETE: Select one or more objects first.'
      showToast('Select objects before pressing Delete.', 'warning')
      return
    }
    const count = engine.deleteEntities(selectedIds)
    syncEngineSnapshots()
    cmdOutput.value = `Deleted ${count} object(s). Use Ctrl+Z to undo.`
    activeCmd.value = null
    return
  }

  if (['MOVE', 'COPY', 'MIRROR', 'SCALE'].includes(id) && selectedIds.length === 0) {
    cmdOutput.value = getInitialPrompt(id, 0)
    showToast(`${id}: select objects first, then click ${id}.`, 'warning')
    return
  }

  activeCmd.value = {
    id,
    step: id === 'ROTATE' && selectedIds.length === 0 ? -1 : 0,
    points: [],
    selectedIds,
    numericParam: id === 'FILLET' ? filletRadius.value : undefined,
    textParam: id === 'DIMLINEAR' ? 'auto' : undefined,
    prompt:
      id === 'FILLET'
        ? `FILLET (R = ${filletRadius.value}): Select first LINE (or type R / radius value):`
        : getInitialPrompt(id, selectedIds.length)
  }
  cmdGhostShapes.value = ['MOVE', 'COPY', 'ROTATE', 'MIRROR'].includes(id) && selectedIds.length > 0
    ? engine.getEntityPreviewShapes(selectedIds)
    : []
  interactionMode.value = 'command'
  engine.setInteractionMode('command')
  cmdOutput.value = activeCmd.value.prompt
  cmdInputRef.value?.focus()
}

function handleCommandPoint(rawPoint: Point2D) {
  const session = activeCmd.value
  if (!session || !engine) return

  const lastPt = session.points[session.points.length - 1] ?? null
  const pt =
    effectiveOrtho.value &&
    lastPt &&
    ['LINE', 'POLYLINE', 'ARROW', 'MOVE', 'COPY', 'MIRROR'].includes(session.id)
      ? applyOrthoConstraint(lastPt, rawPoint)
      : rawPoint

  switch (session.id) {
    case 'LINE': {
      session.points.push(pt)
      if (session.points.length === 1) {
        session.prompt = 'LINE: Specify next point (hold Shift for straight H/V, or x,y / @dx,dy):'
      } else {
        const a = session.points[session.points.length - 2]
        engine.drawLine(a, pt)
        syncEngineSnapshots()
        session.prompt = 'LINE: Specify next point (hold Shift for H/V, Enter/ESC to finish):'
      }
      cmdOutput.value = session.prompt
      break
    }

    case 'POLYLINE': {
      session.points.push(pt)
      session.prompt =
        session.points.length >= 2
          ? `POLYLINE (${session.points.length} pts): Next point, C to close, or Enter to finish:`
          : 'POLYLINE: Specify next vertex:'
      cmdOutput.value = session.prompt
      break
    }

    case 'CIRCLE': {
      session.points.push(pt)
      if (session.points.length === 1) {
        session.prompt = 'CIRCLE: Specify radius (click point or type radius):'
        cmdOutput.value = session.prompt
      } else {
        const r = distance2D(session.points[0], pt)
        if (r <= 1e-4) {
          cmdOutput.value = 'CIRCLE: Radius must be greater than 0.'
          session.points.pop()
          return
        }
        engine.drawCircle(session.points[0], r)
        syncEngineSnapshots()
        cmdOutput.value = `CIRCLE created (r = ${formatCoord(r)}).`
        finishActiveCommand()
      }
      break
    }

    case 'ARC': {
      session.points.push(pt)
      if (session.points.length === 1) {
        session.prompt = 'ARC: Specify second point on arc:'
        cmdOutput.value = session.prompt
      } else if (session.points.length === 2) {
        session.prompt = 'ARC: Specify end point on arc:'
        cmdOutput.value = session.prompt
      } else {
        const arc = arcFromThreePoints(session.points[0], session.points[1], session.points[2])
        if (!arc) {
          cmdOutput.value = 'ARC: Points are collinear — try again.'
          session.points.pop()
          return
        }
        engine.drawArc(arc.center, arc.radius, arc.startAngle, arc.endAngle)
        syncEngineSnapshots()
        cmdOutput.value = `ARC created (r = ${formatCoord(arc.radius)}).`
        finishActiveCommand()
      }
      break
    }

    case 'RECTANGLE': {
      session.points.push(pt)
      if (session.points.length === 1) {
        session.prompt = 'RECTANGLE: Specify opposite corner:'
        cmdOutput.value = session.prompt
      } else {
        engine.drawRectangle(session.points[0], pt)
        syncEngineSnapshots()
        cmdOutput.value = 'RECTANGLE created.'
        finishActiveCommand()
      }
      break
    }

    case 'XLINE_H': {
      engine.drawXline(pt, 'H')
      syncEngineSnapshots()
      cmdOutput.value = `Horizontal XLINE created at Y = ${formatCoord(pt.y)}. Click next point or ESC.`
      break
    }

    case 'XLINE_V': {
      engine.drawXline(pt, 'V')
      syncEngineSnapshots()
      cmdOutput.value = `Vertical XLINE created at X = ${formatCoord(pt.x)}. Click next point or ESC.`
      break
    }

    case 'ARROW': {
      session.points.push(pt)
      if (session.points.length === 1) {
        session.prompt = 'ARROW: Click arrowhead tip point (hold Shift for straight H/V):'
        cmdOutput.value = session.prompt
      } else {
        engine.drawArrow(session.points[0], pt)
        syncEngineSnapshots()
        cmdOutput.value = 'ARROW created. Select it to change Arrow Size in Properties.'
        finishActiveCommand()
      }
      break
    }

    case 'HATCH': {
      session.points.push(pt)
      session.prompt =
        session.points.length >= 3
          ? `HATCH (${session.points.length} pts): Click next corner, or Enter / C to fill:`
          : `HATCH (${session.points.length} pt): Click next boundary point (need at least 3):`
      cmdOutput.value = session.prompt
      break
    }

    case 'TEXT':
    case 'MTEXT': {
      session.points = [pt]
      session.step = 1
      session.prompt = `${session.id}: Type text content in command line and press Enter:`
      cmdOutput.value = session.prompt
      cmdInputRef.value?.focus()
      break
    }

    case 'MOVE':
    case 'COPY': {
      session.points.push(pt)
      if (session.points.length === 1) {
        session.prompt = `${session.id}: Specify destination point (click or @dx,dy):`
        cmdOutput.value = session.prompt
      } else {
        const dx = pt.x - session.points[0].x
        const dy = pt.y - session.points[0].y
        const n =
          session.id === 'MOVE'
            ? engine.moveEntities(session.selectedIds, dx, dy)
            : engine.copyEntities(session.selectedIds, dx, dy)
        syncEngineSnapshots()
        cmdOutput.value = `${session.id}: ${n} object(s) updated by (${formatCoord(dx)}, ${formatCoord(dy)}).`
        finishActiveCommand()
      }
      break
    }

    case 'ROTATE': {
      session.points.push(pt)
      if (session.points.length === 1) {
        session.prompt = 'ROTATE: Click angle direction or type rotation angle in degrees:'
        cmdOutput.value = session.prompt
      } else {
        const angle = getAngleDegFromPoints(session.points[0], pt)
        const n = engine.rotateEntities(session.selectedIds, session.points[0], angle)
        syncEngineSnapshots()
        cmdOutput.value = `ROTATE: ${n} object(s) rotated ${formatCoord(angle, 1)}°.`
        finishActiveCommand()
      }
      break
    }

    case 'MIRROR': {
      session.points.push(pt)
      if (session.points.length === 1) {
        session.prompt = 'MIRROR: Specify second point of mirror line:'
        cmdOutput.value = session.prompt
      } else {
        const n = engine.mirrorEntities(session.selectedIds, session.points[0], pt)
        syncEngineSnapshots()
        cmdOutput.value = `MIRROR: created ${n} mirrored copy(ies).`
        finishActiveCommand()
      }
      break
    }

    case 'SCALE': {
      session.points.push(pt)
      if (session.points.length === 1) {
        session.prompt = 'SCALE: Type scale factor (e.g. 2 or 0.5) and press Enter:'
        cmdOutput.value = session.prompt
        cmdInputRef.value?.focus()
      }
      break
    }

    case 'STRETCH': {
      // Handled directly via click-and-drag in onViewportPointerDown / onViewportPointerUp.
      break
    }

    case 'MLEADER': {
      session.points.push(pt)
      if (session.points.length === 1) {
        session.prompt = 'MLEADER: Click landing / shoulder location:'
        cmdOutput.value = session.prompt
      } else {
        session.step = 1
        session.prompt = 'MLEADER: Type annotation callout text and press Enter:'
        cmdOutput.value = session.prompt
        cmdInputRef.value?.focus()
      }
      break
    }

    case 'DIMLINEAR': {
      session.points.push(pt)
      if (session.points.length === 1) {
        session.prompt = 'DIMLINEAR: Specify second extension line origin:'
        cmdOutput.value = session.prompt
      } else if (session.points.length === 2) {
        session.prompt = 'DIMLINEAR: Click dimension line location (or type H / V):'
        cmdOutput.value = session.prompt
      } else {
        const mode = session.textParam === 'H' ? 'H' : session.textParam === 'V' ? 'V' : 'auto'
        engine.drawLinearDimension(session.points[0], session.points[1], pt, mode)
        syncEngineSnapshots()
        cmdOutput.value = 'DIMLINEAR created.'
        finishActiveCommand()
      }
      break
    }

    case 'DIMALIGNED': {
      session.points.push(pt)
      if (session.points.length === 1) {
        session.prompt = 'DIMALIGNED: Specify second extension line origin:'
        cmdOutput.value = session.prompt
      } else if (session.points.length === 2) {
        session.prompt = 'DIMALIGNED: Click dimension line location:'
        cmdOutput.value = session.prompt
      } else {
        engine.drawAlignedDimension(session.points[0], session.points[1], pt)
        syncEngineSnapshots()
        cmdOutput.value = 'DIMALIGNED created.'
        finishActiveCommand()
      }
      break
    }

    case 'DIMANGULAR': {
      session.points.push(pt)
      if (session.points.length === 1) {
        session.prompt = 'DIMANGULAR: Specify first angle ray point:'
        cmdOutput.value = session.prompt
      } else if (session.points.length === 2) {
        session.prompt = 'DIMANGULAR: Specify second angle ray point:'
        cmdOutput.value = session.prompt
      } else if (session.points.length === 3) {
        session.prompt = 'DIMANGULAR: Click dimension arc location:'
        cmdOutput.value = session.prompt
      } else {
        engine.drawAngularDimension(session.points[0], session.points[1], session.points[2], pt)
        syncEngineSnapshots()
        cmdOutput.value = 'DIMANGULAR created.'
        finishActiveCommand()
      }
      break
    }

    default:
      break
  }
}

function finishActiveCommand() {
  activeCmd.value = null
  stretchDragState.value = null
  cmdGhostShapes.value = []
  interactionMode.value = 'select'
  engine?.setInteractionMode('select')
}

function setMode(mode: ViewInteractionMode) {
  closeMenu()
  if (mode !== 'command') {
    activeCmd.value = null
  }
  interactionMode.value = mode
  renderSvc.mode = mode
  if (mode !== 'measure') {
    measureSvc.reset()
    measureAnchorScreen.value = null
  }
  engine?.setInteractionMode(mode)
  if (mode === 'zoom-window') {
    cmdOutput.value = 'Zoom Window: drag a rectangle across the drawing area.'
  } else if (mode === 'measure') {
    cmdOutput.value = 'Measure: click two points in the drawing to calculate distance.'
  } else if (mode === 'pan') {
    cmdOutput.value = 'Pan mode active (middle-mouse drag also pans anytime).'
  } else if (mode === 'select') {
    cmdOutput.value = 'Select mode active (left-to-right = window, right-to-left = crossing).'
  }
}

function applyOsnapSettings(next: OsnapSettings) {
  osnapSettings.value = next
  renderSvc.osnapEnabled = next.enabled
  engine?.setOsnapSettings(next)
  if (!next.enabled) activeSnap.value = null
}

function toggleOsnap() {
  const next = osnapSvc.toggleEnabled()
  applyOsnapSettings(next)
  cmdOutput.value = next.enabled
    ? `OSNAP ON (${next.modes.length} mode${next.modes.length === 1 ? '' : 's'} active, F3 to toggle).`
    : 'OSNAP OFF (F3 to toggle).'
}

function toggleOsnapMode(mode: OsnapModeKey) {
  applyOsnapSettings(osnapSvc.toggleMode(mode))
}

function setAllOsnapModes(selectAll: boolean) {
  applyOsnapSettings(selectAll ? osnapSvc.selectAllModes() : osnapSvc.clearAllModes())
}

function onOsnapApertureChange(e: Event) {
  const val = Number((e.target as HTMLInputElement).value)
  if (Number.isFinite(val)) applyOsnapSettings(osnapSvc.setAperturePx(val))
}

function handleZoomIn() {
  closeMenu()
  engine?.zoomIn()
}

function handleZoomOut() {
  closeMenu()
  engine?.zoomOut()
}

function handleZoomExtents() {
  closeMenu()
  engine?.zoomExtents()
  cmdOutput.value = 'Zoomed to drawing extents.'
}

function handleResetView() {
  closeMenu()
  activeCmd.value = null
  engine?.resetView()
  interactionMode.value = 'select'
  cmdOutput.value = 'View reset.'
}

async function handleFullscreen() {
  closeMenu()
  if (!shellRef.value) return
  try {
    await renderSvc.toggleFullscreen(shellRef.value)
  } catch (err) {
    showToast(errorSvc.captureError(err, 'Fullscreen unavailable'), 'warning')
  }
}

function toggleGrid() {
  closeMenu()
  gridVisible.value = !gridVisible.value
  renderSvc.gridVisible = gridVisible.value
  engine?.setGridVisible(gridVisible.value)
}

function toggleCrosshair() {
  closeMenu()
  crosshairVisible.value = !crosshairVisible.value
  renderSvc.crosshairVisible = crosshairVisible.value
  engine?.setCrosshairVisible(crosshairVisible.value)
}

function toggleOrtho() {
  orthoEnabled.value = !orthoEnabled.value
  renderSvc.orthoEnabled = orthoEnabled.value
  cmdOutput.value = `ORTHO ${orthoEnabled.value ? 'ON' : 'OFF'} (F8 to toggle).`
}

function setFloatingToolbarDock(dock: FloatingToolbarDock) {
  closeMenu()
  toolbarDockCtl?.applyState({ dock, visible: true })
  cmdOutput.value = `Floating toolbar docked to ${dock.toUpperCase()}.`
}

function toggleFloatingToolbarVisible() {
  closeMenu()
  const nextVisible = !floatingToolbarState.value.visible
  toolbarDockCtl?.applyState({ visible: nextVisible })
  cmdOutput.value = `Floating toolbar ${nextVisible ? 'shown' : 'hidden'}.`
}

async function handleSaveAsDxf() {
  closeMenu()
  if (!engine || !activeInfo.value) return
  try {
    const { savedName, result } = await exportSvc.saveAsDxf(engine)
    engine.markDocumentSaved()
    syncEngineSnapshots()
    for (const w of result.warnings) {
      warnings.value = [w, ...warnings.value].slice(0, 100)
    }
    const dropNote =
      result.droppedUnsupportedEntities.length > 0
        ? ` Warning: ${result.droppedUnsupportedEntities.map((u) => `${u.type} (${u.count})`).join(', ')} may be omitted (KI-010).`
        : ''
    cmdOutput.value = `Saved ${savedName} (${result.byteLength.toLocaleString()} bytes).${dropNote}`
    showToast(
      result.droppedUnsupportedEntities.length > 0
        ? `Exported ${savedName} with warnings — check unsupported entities (KI-010).`
        : `Exported ${savedName} (${result.byteLength.toLocaleString()} bytes).`,
      result.droppedUnsupportedEntities.length > 0 ? 'warning' : 'info'
    )
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return
    showToast(errorSvc.captureError(err, 'DXF export failed'), 'error')
  }
}

function onOverlayWheel(e: WheelEvent) {
  if (!engine || !activeInfo.value) return
  if (e.deltaY === 0) return
  const factor = e.deltaY < 0 ? 0.85 : 1.18
  engine.zoomAtPoint(e.clientX, e.clientY, factor)
  viewTick.value++
  // Keep measure anchor & snap synced with the zoomed camera
  if (interactionMode.value === 'measure' && measureSvc.hasPendingPoint()) {
    const first = measureSvc.getFirstPoint()
    measureAnchorScreen.value = first ? engine.worldToScreen(first) : null
  }
  if (osnapSettings.value.enabled) {
    const lastPt =
      stretchDragState.value?.grabWorld ??
      dragState.value?.baseWorld ??
      activeCmd.value?.points[activeCmd.value.points.length - 1] ??
      measureSvc.getFirstPoint() ??
      undefined
    activeSnap.value = engine.resolveOsnap(e.clientX, e.clientY, lastPt)
  }
}

function onViewportPointerMove(e: PointerEvent) {
  shiftKeyDown.value = e.shiftKey
  const el = viewportRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top }

  // Middle-mouse drag pans smoothly even mid-command
  if (midPanLastScreen.value && engine) {
    const dx = pt.x - midPanLastScreen.value.x
    const dy = pt.y - midPanLastScreen.value.y
    midPanLastScreen.value = pt
    engine.panByScreenDelta(dx, dy)
    viewTick.value++
    cursorScreen.value = pt
    if (interactionMode.value === 'measure' && measureSvc.hasPendingPoint()) {
      const first = measureSvc.getFirstPoint()
      measureAnchorScreen.value = first ? engine.worldToScreen(first) : null
    }
    return
  }

  cursorScreen.value = pt
  isPointerInCanvas.value = true

  if (zoomDragStart.value && interactionMode.value === 'zoom-window') {
    zoomDragCurrent.value = pt
    activeSnap.value = null
    return
  }

  if (activeInfo.value && osnapSettings.value.enabled && interactionMode.value !== 'pan') {
    const lastPt =
      stretchDragState.value?.grabWorld ??
      dragState.value?.baseWorld ??
      activeCmd.value?.points[activeCmd.value.points.length - 1] ??
      measureSvc.getFirstPoint() ??
      undefined
    const snap = engine?.resolveOsnap(e.clientX, e.clientY, lastPt) ?? null
    activeSnap.value = snap
    if (snap) {
      cursorWorld.value = { x: snap.x, y: snap.y }
    } else {
      const world = engine?.screenToWorld(e.clientX, e.clientY)
      if (world) cursorWorld.value = world
    }
  } else {
    activeSnap.value = null
    const world = engine?.screenToWorld(e.clientX, e.clientY)
    if (world) cursorWorld.value = world
  }

  if (interactionMode.value === 'measure' && measureSvc.hasPendingPoint()) {
    const first = measureSvc.getFirstPoint()
    measureAnchorScreen.value = first ? engine?.worldToScreen(first) ?? null : null
  } else {
    measureAnchorScreen.value = null
  }
}

function onViewportPointerDown(e: PointerEvent) {
  shiftKeyDown.value = e.shiftKey
  // Middle mouse button starts transparent pan even during active commands
  if (e.button === 1 && engine) {
    e.preventDefault()
    const el = viewportRef.value
    if (!el) return
    const rect = el.getBoundingClientRect()
    midPanLastScreen.value = { x: e.clientX - rect.left, y: e.clientY - rect.top }
    activeSnap.value = null
    ;(e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId)
    return
  }
  if (e.button !== 0 || !engine) return
  const el = viewportRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const localPt = { x: e.clientX - rect.left, y: e.clientY - rect.top }

  if (interactionMode.value === 'zoom-window') {
    zoomDragStart.value = localPt
    zoomDragCurrent.value = localPt
    return
  }

  const lastPt =
    activeCmd.value?.points[activeCmd.value.points.length - 1] ??
    measureSvc.getFirstPoint() ??
    undefined
  const snap = osnapSettings.value.enabled
    ? engine.resolveOsnap(e.clientX, e.clientY, lastPt)
    : null
  const world = snap ? { x: snap.x, y: snap.y } : engine.screenToWorld(e.clientX, e.clientY)
  if (!world) return

  if (interactionMode.value === 'drag-move') {
    const pickedId = engine.pickEntityAt(e.clientX, e.clientY)
    const selectedIds = selection.value.map((s) => s.objectId)
    const ids =
      pickedId && selectedIds.includes(pickedId)
        ? selectedIds
        : pickedId
          ? [pickedId]
          : selectedIds
    if (ids.length === 0) {
      cmdOutput.value = dragCopyMode.value
        ? 'HOLD COPY: Click and hold directly on an object to drag a copy.'
        : 'HOLD MOVE: Click and hold directly on an object to drag it.'
      return
    }
    cursorWorld.value = world
    dragState.value = {
      ids,
      baseWorld: world,
      ghostShapes: engine.getEntityPreviewShapes(ids)
    }
    ;(e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId)
    cmdOutput.value = dragCopyMode.value
      ? `Dragging copy of ${ids.length} object(s) — release to place.`
      : `Dragging ${ids.length} object(s) — release to drop.`
    return
  }

  if (interactionMode.value === 'measure') {
    const units = activeInfo.value?.units ?? 'mm'
    const res = measureSvc.pickPoint(world, units)
    const snapNote = snap ? ` [${osnapSvc.getModeDefinition(snap.mode).shortCode}]` : ''
    if (!res) {
      measureAnchorScreen.value = engine.worldToScreen(world)
      cmdOutput.value = `Measure: first point (${formatCoord(world.x)}, ${formatCoord(world.y)})${snapNote}. Click second point.`
    } else {
      measureAnchorScreen.value = null
      const formatted = `${measureSvc.formatMeasurement(res)}${snapNote}`
      cmdOutput.value = formatted
      showToast(formatted, 'info')
    }
    return
  }

  if (interactionMode.value === 'command' && activeCmd.value) {
    const s = activeCmd.value

    if (s.id === 'STRETCH') {
      const selectedIds = selection.value.map((item) => item.objectId)
      let ids = selectedIds
      if (ids.length === 0) {
        const pickedId = engine.pickEntityAt(e.clientX, e.clientY)
        if (!pickedId) {
          cmdOutput.value = 'STRETCH: Click & drag directly on an object/edge, or select items first.'
          return
        }
        ids = [pickedId]
      }
      cursorWorld.value = world
      stretchDragState.value = { ids, grabWorld: world }
      ;(e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId)
      cmdOutput.value = `Dragging to stretch ${ids.length} object(s) — hold Shift for H/V, release to apply.`
      return
    }

    if (s.id === 'OFFSET') {
      if (!s.numericParam || s.numericParam <= 0) {
        cmdOutput.value = 'OFFSET: Enter a positive distance first in the command line.'
        return
      }
      if (s.selectedIds.length === 0) {
        const pickedId = engine.pickEntityAt(e.clientX, e.clientY)
        if (!pickedId) {
          cmdOutput.value = 'OFFSET: No entity hit — click directly on a LINE, CIRCLE, or ARC.'
          return
        }
        s.selectedIds = [pickedId]
        s.prompt = 'OFFSET: Click the side to offset toward:'
        cmdOutput.value = s.prompt
        return
      }
      const createdId = engine.offsetEntity(s.selectedIds[0], world, s.numericParam)
      if (createdId) {
        syncEngineSnapshots()
        cmdOutput.value = `OFFSET created (d = ${s.numericParam}). Pick another object or ESC.`
      } else {
        cmdOutput.value = 'OFFSET supports LINE, CIRCLE, and ARC entities.'
      }
      s.selectedIds = []
      return
    }

    if (s.id === 'ROTATE' && s.step === -1) {
      const pickedId = engine.pickEntityAt(e.clientX, e.clientY)
      if (!pickedId) {
        cmdOutput.value = 'ROTATE: No object hit — click directly on an entity to rotate.'
        return
      }
      s.selectedIds = [pickedId]
      s.step = 0
      cmdGhostShapes.value = engine.getEntityPreviewShapes(s.selectedIds)
      s.prompt = 'ROTATE (1 selected): Specify base point:'
      cmdOutput.value = s.prompt
      return
    }

    if (s.id === 'HATCH' && hatchBoundaryMode.value === 'entity') {
      const pickedId = engine.pickEntityAt(e.clientX, e.clientY)
      if (!pickedId) {
        cmdOutput.value = 'HATCH: Click directly on a closed Rectangle, Polyline, or Circle.'
        return
      }
      const created = engine.drawHatchFromEntity(pickedId, {
        patternName: hatchPattern.value,
        scale: hatchScale.value,
        colorIndex: hatchColorSelect.value === 'bylayer' ? null : Number(hatchColorSelect.value)
      })
      if (created) {
        syncEngineSnapshots()
        cmdOutput.value = `HATCH (${hatchPattern.value}, scale ${hatchScale.value}) created. Pick another boundary or ESC.`
      } else {
        cmdOutput.value = 'HATCH: Entity must be a Circle or closed Polyline/Rectangle. Switch to "Points" mode to pick corners.'
        showToast('Select a Rectangle, Polyline, or Circle — or use Points mode.', 'warning')
      }
      return
    }

    if (s.id === 'MATCHPROP') {
      const pickedId = engine.pickEntityAt(e.clientX, e.clientY)
      if (!pickedId) {
        cmdOutput.value = 'MATCHPROP: No object hit — click directly on an entity.'
        return
      }
      if (s.selectedIds.length === 0) {
        s.selectedIds = [pickedId]
        s.prompt = 'MATCHPROP: Click destination object(s) to copy properties to (ESC to finish):'
        cmdOutput.value = s.prompt
        return
      }
      const ok = engine.matchEntityProperties(s.selectedIds[0], pickedId)
      if (ok) {
        syncEngineSnapshots()
        cmdOutput.value = 'MATCHPROP applied! Click another destination object or ESC to finish.'
      } else {
        cmdOutput.value = 'MATCHPROP: Pick a different destination object.'
      }
      return
    }

    if (s.id === 'FILLET') {
      const pickedId = engine.pickEntityAt(e.clientX, e.clientY)
      if (!pickedId) {
        cmdOutput.value = 'FILLET: No LINE hit — click directly on a LINE segment.'
        return
      }
      const r = s.numericParam ?? filletRadius.value
      if (s.selectedIds.length === 0) {
        s.selectedIds = [pickedId]
        s.points = [world]
        s.prompt = `FILLET (R = ${r}): Select second LINE:`
        cmdOutput.value = s.prompt
        return
      }
      const res = engine.filletLines(s.selectedIds[0], s.points[0], pickedId, world, r)
      if (res.ok) {
        syncEngineSnapshots()
        cmdOutput.value = r > 0 ? `FILLET applied (R = ${r}). Select next pair or ESC.` : 'FILLET applied (sharp corner). Select next pair or ESC.'
      } else {
        cmdOutput.value = `FILLET: ${res.reason ?? 'Could not fillet selected lines.'}`
        showToast(res.reason ?? 'Could not fillet selected lines.', 'warning')
      }
      s.selectedIds = []
      s.points = []
      s.prompt = `FILLET (R = ${r}): Select first LINE (or type R / radius value):`
      return
    }

    if (s.id === 'DIMRADIUS' || s.id === 'DIMDIAMETER') {
      const pickedId = engine.pickEntityAt(e.clientX, e.clientY)
      if (!pickedId) {
        cmdOutput.value = `${s.id}: Click directly on a CIRCLE or ARC.`
        return
      }
      const created =
        s.id === 'DIMRADIUS'
          ? engine.drawRadialDimension(pickedId, world)
          : engine.drawDiametricDimension(pickedId, world)
      if (created) {
        syncEngineSnapshots()
        cmdOutput.value = `${s.id} created. Click another CIRCLE/ARC or ESC.`
      } else {
        cmdOutput.value = `${s.id}: Picked entity is not a CIRCLE or ARC.`
        showToast(`${s.id} only supports CIRCLE and ARC entities.`, 'warning')
      }
      return
    }

    if (s.id === 'TRIM') {
      const pickedId = engine.pickEntityAt(e.clientX, e.clientY)
      if (!pickedId) {
        cmdOutput.value = 'TRIM: Click directly on a LINE segment.'
        return
      }
      const ok = engine.trimLineAt(pickedId, world)
      if (ok) {
        syncEngineSnapshots()
        cmdOutput.value = 'LINE trimmed. Click another segment or ESC to finish.'
      } else {
        cmdOutput.value = 'TRIM: No intersecting cutting edge found for that LINE.'
      }
      return
    }

    if (s.id === 'EXTEND') {
      const pickedId = engine.pickEntityAt(e.clientX, e.clientY)
      if (!pickedId) {
        cmdOutput.value = 'EXTEND: Click directly near the end of a LINE.'
        return
      }
      const ok = engine.extendLineAt(pickedId, world)
      if (ok) {
        syncEngineSnapshots()
        cmdOutput.value = 'LINE extended. Click another LINE end or ESC to finish.'
      } else {
        cmdOutput.value = 'EXTEND: No boundary edge found along that direction.'
      }
      return
    }

    handleCommandPoint(world)
  }
}

function onViewportPointerUp(e: PointerEvent) {
  if (midPanLastScreen.value && e.button === 1) {
    midPanLastScreen.value = null
    ;(e.currentTarget as HTMLElement | null)?.releasePointerCapture?.(e.pointerId)
    return
  }
  if (stretchDragState.value && engine && e.button === 0) {
    const activeStretch = stretchDragState.value
    stretchDragState.value = null
    ;(e.currentTarget as HTMLElement | null)?.releasePointerCapture?.(e.pointerId)
    const grab = activeStretch.grabWorld
    const snap = osnapSettings.value.enabled
      ? engine.resolveOsnap(e.clientX, e.clientY, grab)
      : null
    const rawTarget = snap ? { x: snap.x, y: snap.y } : engine.screenToWorld(e.clientX, e.clientY)
    if (rawTarget) {
      shiftKeyDown.value = e.shiftKey
      const target = effectiveOrtho.value ? applyOrthoConstraint(grab, rawTarget) : rawTarget
      const dx = target.x - grab.x
      const dy = target.y - grab.y
      if (Math.hypot(dx, dy) > 1e-4) {
        const count = engine.directStretchEntities(activeStretch.ids, grab, dx, dy)
        syncEngineSnapshots()
        cmdOutput.value =
          count > 0
            ? `STRETCH: stretched ${count} object(s) by (${formatCoord(dx)}, ${formatCoord(dy)}). Drag again or press ESC.`
            : 'STRETCH: No stretchable geometry modified.'
      }
    }
    return
  }
  if (dragState.value && engine && e.button === 0) {
    const activeDrag = dragState.value
    dragState.value = null
    ;(e.currentTarget as HTMLElement | null)?.releasePointerCapture?.(e.pointerId)
    const lastPt = activeDrag.baseWorld
    const snap = osnapSettings.value.enabled
      ? engine.resolveOsnap(e.clientX, e.clientY, lastPt)
      : null
    const rawTarget = snap ? { x: snap.x, y: snap.y } : engine.screenToWorld(e.clientX, e.clientY)
    if (rawTarget) {
      shiftKeyDown.value = e.shiftKey
      const target = effectiveOrtho.value ? applyOrthoConstraint(lastPt, rawTarget) : rawTarget
      const dx = target.x - lastPt.x
      const dy = target.y - lastPt.y
      if (Math.hypot(dx, dy) > 1e-4) {
        const count = dragCopyMode.value
          ? engine.copyEntities(activeDrag.ids, dx, dy)
          : engine.moveEntities(activeDrag.ids, dx, dy)
        syncEngineSnapshots()
        cmdOutput.value = dragCopyMode.value
          ? `HOLD COPY: placed ${count} copy(ies) by (${formatCoord(dx)}, ${formatCoord(dy)}). Drag again or ESC.`
          : `HOLD MOVE: moved ${count} object(s) by (${formatCoord(dx)}, ${formatCoord(dy)}). Drag again or ESC.`
      }
    }
    return
  }
  if (interactionMode.value !== 'zoom-window' || !zoomDragStart.value || !engine) return
  const el = viewportRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const p1Screen = zoomDragStart.value
  const p2Screen = { x: e.clientX - rect.left, y: e.clientY - rect.top }
  zoomDragStart.value = null
  zoomDragCurrent.value = null

  if (Math.hypot(p2Screen.x - p1Screen.x, p2Screen.y - p1Screen.y) < 8) return
  const w1 = engine.screenToWorld(rect.left + p1Screen.x, rect.top + p1Screen.y)
  const w2 = engine.screenToWorld(rect.left + p2Screen.x, rect.top + p2Screen.y)
  if (w1 && w2) {
    engine.zoomWindow(normalizeBox2D(w1, w2))
    setMode('select')
    cmdOutput.value = 'Zoomed to selected window.'
  }
}

function onSubmitCommand() {
  const raw = cmdInput.value.trim()
  cmdInput.value = ''
  if (!engine) return

  // Empty Enter finishes active multi-point draw commands cleanly
  if (!raw && activeCmd.value) {
    const s = activeCmd.value
    if (s.id === 'POLYLINE' && s.points.length >= 2) {
      engine.drawPolyline(s.points, false)
      syncEngineSnapshots()
      cmdOutput.value = `POLYLINE created (${s.points.length} vertices).`
    } else if (s.id === 'HATCH' && s.points.length >= 3) {
      engine.drawHatchFromPoints(s.points, {
        patternName: hatchPattern.value,
        scale: hatchScale.value,
        colorIndex: hatchColorSelect.value === 'bylayer' ? null : Number(hatchColorSelect.value)
      })
      syncEngineSnapshots()
      cmdOutput.value = `HATCH (${hatchPattern.value}, scale ${hatchScale.value}) created from ${s.points.length} points.`
    } else if (s.id === 'MLEADER' && s.step === 2 && s.points.length >= 2) {
      engine.drawMLeader(s.points[0], s.points[1], s.textParam ?? 'NOTE')
      syncEngineSnapshots()
      cmdOutput.value = 'MLEADER annotation created (auto text & arrow size).'
    }
    finishActiveCommand()
    return
  }
  if (!raw) return

  // Handle text/numeric/coordinate inputs when a command is active
  if (activeCmd.value) {
    const s = activeCmd.value
    const upper = raw.toUpperCase()

    if (upper === 'ESC' || upper === 'CANCEL') {
      cancelActiveCommand()
      return
    }

    if (s.id === 'HATCH' && upper === 'C' && s.points.length >= 3) {
      engine.drawHatchFromPoints(s.points, {
        patternName: hatchPattern.value,
        scale: hatchScale.value,
        colorIndex: hatchColorSelect.value === 'bylayer' ? null : Number(hatchColorSelect.value)
      })
      syncEngineSnapshots()
      cmdOutput.value = `HATCH (${hatchPattern.value}, scale ${hatchScale.value}) created.`
      finishActiveCommand()
      return
    }

    if (s.id === 'POLYLINE' && upper === 'C' && s.points.length >= 3) {
      engine.drawPolyline(s.points, true)
      syncEngineSnapshots()
      cmdOutput.value = `Closed POLYLINE created (${s.points.length} vertices).`
      finishActiveCommand()
      return
    }

    if (s.id === 'MLEADER' && s.step === 1) {
      s.textParam = raw
      s.step = 2
      s.prompt = 'MLEADER: Enter text height (or press Enter for auto-scaled size):'
      cmdOutput.value = s.prompt
      return
    }
    if (s.id === 'MLEADER' && s.step === 2) {
      const h = Number(raw)
      engine.drawMLeader(
        s.points[0],
        s.points[1],
        s.textParam ?? 'NOTE',
        Number.isFinite(h) && h > 0 ? h : undefined
      )
      syncEngineSnapshots()
      cmdOutput.value = 'MLEADER annotation created.'
      finishActiveCommand()
      return
    }

    if ((s.id === 'TEXT' || s.id === 'MTEXT') && s.step === 1) {
      s.textParam = raw
      s.step = 2
      s.prompt = `${s.id}: Enter text height (default 120):`
      cmdOutput.value = s.prompt
      return
    }
    if ((s.id === 'TEXT' || s.id === 'MTEXT') && s.step === 2) {
      const h = Number(raw)
      const height = Number.isFinite(h) && h > 0 ? h : 120
      if (s.id === 'TEXT') {
        engine.drawText(s.points[0], s.textParam ?? '', height)
      } else {
        engine.drawMText(s.points[0], s.textParam ?? '', height)
      }
      syncEngineSnapshots()
      cmdOutput.value = `${s.id} created (h = ${height}).`
      finishActiveCommand()
      return
    }

    if (s.id === 'FILLET') {
      if (upper === 'R' || upper === 'RADIUS') {
        s.step = 1
        s.prompt = `FILLET: Enter new fillet radius (current ${s.numericParam ?? filletRadius.value}):`
        cmdOutput.value = s.prompt
        return
      }
      const r = Number(raw)
      if (Number.isFinite(r) && r >= 0) {
        filletRadius.value = r
        s.numericParam = r
        s.step = 0
        s.selectedIds = []
        s.points = []
        s.prompt = `FILLET (R = ${r}): Select first LINE:`
        cmdOutput.value = s.prompt
        return
      }
      if (s.step === 1) {
        cmdOutput.value = 'FILLET: Enter 0 or a positive numeric radius (e.g. 50).'
        return
      }
    }

    if (s.id === 'DIMLINEAR' && (upper === 'H' || upper === 'V' || upper === 'HORIZ' || upper === 'VERT')) {
      s.textParam = upper.startsWith('H') ? 'H' : 'V'
      cmdOutput.value = `DIMLINEAR forced to ${s.textParam === 'H' ? 'Horizontal' : 'Vertical'}. Click dimension line location:`
      return
    }

    if (s.id === 'OFFSET' && !s.numericParam) {
      const d = Number(raw)
      if (!Number.isFinite(d) || d <= 0) {
        cmdOutput.value = 'OFFSET: Please enter a positive numeric distance (e.g. 200).'
        return
      }
      s.numericParam = d
      s.prompt = `OFFSET (d=${d}): Click a LINE, CIRCLE, or ARC to offset:`
      cmdOutput.value = s.prompt
      return
    }

    if (s.id === 'CIRCLE' && s.points.length === 1) {
      const r = Number(raw)
      if (Number.isFinite(r) && r > 0) {
        engine.drawCircle(s.points[0], r)
        syncEngineSnapshots()
        cmdOutput.value = `CIRCLE created (r = ${formatCoord(r)}).`
        finishActiveCommand()
        return
      }
    }

    if (s.id === 'ROTATE' && s.points.length === 1) {
      const ang = Number(raw)
      if (Number.isFinite(ang)) {
        const n = engine.rotateEntities(s.selectedIds, s.points[0], ang)
        syncEngineSnapshots()
        cmdOutput.value = `ROTATE: ${n} object(s) rotated ${ang}°.`
        finishActiveCommand()
        return
      }
    }

    if (s.id === 'SCALE' && s.points.length === 1) {
      const f = Number(raw)
      if (Number.isFinite(f) && f > 0) {
        const n = engine.scaleEntities(s.selectedIds, s.points[0], f)
        syncEngineSnapshots()
        cmdOutput.value = `SCALE: ${n} object(s) scaled by ${f}×.`
        finishActiveCommand()
        return
      }
      cmdOutput.value = 'SCALE: Factor must be a positive number.'
      return
    }

    const basePt = s.points[s.points.length - 1] ?? null
    const parsedPt = parseCoordinateInput(raw, basePt)
    if (parsedPt) {
      handleCommandPoint(parsedPt)
      return
    }

    cmdOutput.value = `Invalid input "${raw}". Use click, x,y, @dx,dy, @dist<angle, or ESC.`
    return
  }

  // Top-level command dispatch
  const upper = raw.toUpperCase()
  if (upper === 'UNDO' || upper === 'U') {
    handleUndo()
    return
  }
  if (upper === 'REDO') {
    handleRedo()
    return
  }
  if (upper === 'GRID') {
    toggleGrid()
    return
  }
  if (upper === 'ORTHO') {
    toggleOrtho()
    return
  }
  if (upper === 'OSNAP' || upper === 'OS') {
    toggleOsnap()
    return
  }
  if (upper === 'OSNAP ON') {
    applyOsnapSettings(osnapSvc.setEnabled(true))
    cmdOutput.value = 'OSNAP ON.'
    return
  }
  if (upper === 'OSNAP OFF') {
    applyOsnapSettings(osnapSvc.setEnabled(false))
    cmdOutput.value = 'OSNAP OFF.'
    return
  }
  if (upper === 'MODEL') {
    handleSwitchLayout('Model')
    return
  }
  if (upper === 'BG' || upper === 'SWITCHBG') {
    handleToggleBackground()
    return
  }
  if (upper === 'PURGE' || upper === 'PU') {
    handlePurgeUnused()
    return
  }
  if (upper === 'NEW' || upper === 'N') {
    void handleNewDrawing()
    return
  }
  if (upper === 'OPEN' || upper === 'OP') {
    void openFilesDialog()
    return
  }
  if (upper === 'SAVE' || upper === 'SAVEAS' || upper === 'DXF') {
    void handleSaveAsDxf()
    return
  }
  if (upper === 'ZW' || upper === 'ZOOM WINDOW') {
    setMode('zoom-window')
    return
  }
  if (upper === 'RESET' || upper === 'RV') {
    handleResetView()
    return
  }
  if (upper === 'HOLDMOVE' || upper === 'HM') {
    startHoldDrag(false)
    return
  }
  if (upper === 'HOLDCOPY' || upper === 'HC') {
    startHoldDrag(true)
    return
  }
  if (upper === 'LAYERS' || upper === 'LA') {
    leftTab.value = 'layers'
    toggleLeftPanel()
    return
  }
  if (upper === 'BLOCKS' || upper === 'BL') {
    leftTab.value = 'blocks'
    showLeftPanel.value = true
    return
  }
  if (upper === 'PROPERTIES' || upper === 'PR' || upper === 'PROPS') {
    rightTab.value = 'properties'
    toggleRightPanel()
    return
  }
  if (upper === 'BCLOSE' || upper === 'BC') {
    handleCloseBlockEditor()
    return
  }
  if (upper.startsWith('BEDIT ') || upper.startsWith('BE ')) {
    handleOpenBlockEditor(raw.replace(/^(BEDIT|BE)\s+/i, '').trim())
    return
  }
  if (upper === 'BEDIT' || upper === 'BE') {
    leftTab.value = 'blocks'
    showLeftPanel.value = true
    cmdOutput.value = 'Select a block in the Blocks panel and click Edit (or type BEDIT <name>).'
    return
  }
  if (upper === 'MS') {
    handleSwitchLayout('Model')
    return
  }
  if (upper === 'Z') {
    handleZoomExtents()
    return
  }
  if (upper === 'R') {
    handleRedo()
    return
  }
  if (upper === 'G') {
    toggleGrid()
    return
  }
  if (upper === 'CL') {
    engine.clearSelection()
    cmdOutput.value = 'Selection cleared.'
    return
  }
  if (upper === 'XL' || upper === 'XLINE') {
    startCommand('XLINE_H')
    cmdOutput.value = 'XLINE: Horizontal active (type XL V for vertical, or click XLine V).'
    return
  }
  if (upper.startsWith('LAYOUT ')) {
    handleSwitchLayout(raw.slice(7).trim())
    return
  }

  const editorCmd = resolveEditorCommandAlias(raw)
  if (editorCmd) {
    startCommand(editorCmd)
    return
  }

  const reply = engine.executeCommand(raw)
  cmdOutput.value = reply
  if (upper === 'PAN') interactionMode.value = 'pan'
  if (upper === 'SELECT' || upper === 'SEL') interactionMode.value = 'select'
  if (['DIST', 'MEASURE', 'DI'].includes(upper)) interactionMode.value = 'measure'
}
</script>

<template>
  <div ref="shellRef" class="cad-shell">
    <!-- Top Menu Bar -->
    <header class="menubar">
      <nav class="menu-list" aria-label="Main Menu">
        <span class="menu-brand">CAD Lite</span>
        <div v-for="menu in menuNames" :key="menu" class="menu-item">
          <button
            class="menu-trigger"
            :class="{ open: activeMenu === menu }"
            @click.stop="toggleMenu(menu)"
          >
            {{ menu }}
          </button>

          <div v-if="activeMenu === menu" class="menu-dropdown">
            <template v-if="menu === 'File'">
              <button class="menu-action" :disabled="!ready || loading" @click="handleNewDrawing">
                New Blank DXF (mm)
              </button>
              <button class="menu-action" :disabled="!ready || loading" @click="openFilesDialog">
                Open DWG / DXF… <span class="menu-hint">Ctrl+O</span>
              </button>
              <button class="menu-action" :disabled="!ready || loading" @click="loadSampleDrawing">
                Open Engineering Sample DXF
              </button>
              <div class="menu-sep"></div>
              <button class="menu-action" :disabled="!activeInfo" @click="handleSaveAsDxf">
                Save As DXF… <span class="menu-hint">Ctrl+S</span>
              </button>
              <button class="menu-action" disabled :title="dwgWriterReason">
                Save As DWG <span class="menu-hint">Unavailable V1</span>
              </button>
              <div class="menu-sep"></div>
              <button class="menu-action" :disabled="!activeInfo" @click="handlePurgeUnused">
                Purge Unused Layers &amp; Blocks… <span class="menu-hint">PURGE</span>
              </button>
            </template>

            <template v-else-if="menu === 'Edit'">
              <button class="menu-action" :disabled="!historyState.canUndo" @click="handleUndo">
                Undo <span class="menu-hint">Ctrl+Z</span>
              </button>
              <button class="menu-action" :disabled="!historyState.canRedo" @click="handleRedo">
                Redo <span class="menu-hint">Ctrl+Y</span>
              </button>
              <div class="menu-sep"></div>
              <button class="menu-action" :disabled="selection.length === 0" @click="startCommand('DELETE')">
                Delete Selected <span class="menu-hint">Del</span>
              </button>
              <button class="menu-action" :disabled="!activeInfo" @click="engine?.clearSelection(); closeMenu()">
                Clear Selection
              </button>
            </template>

            <template v-else-if="menu === 'View'">
              <button class="menu-action" :disabled="!activeInfo" @click="handleZoomIn">Zoom In</button>
              <button class="menu-action" :disabled="!activeInfo" @click="handleZoomOut">Zoom Out</button>
              <button class="menu-action" :disabled="!activeInfo" @click="handleZoomExtents">Zoom Extents</button>
              <button class="menu-action" :disabled="!activeInfo" @click="setMode('zoom-window')">Zoom Window</button>
              <button class="menu-action" :disabled="!activeInfo" @click="handleResetView">Reset View</button>
              <div class="menu-sep"></div>
              <button class="menu-action" @click="toggleGrid">
                Grid Overlay <span class="menu-hint">{{ gridVisible ? 'ON' : 'OFF' }}</span>
              </button>
              <button class="menu-action" @click="toggleCrosshair">
                Crosshair Cursor <span class="menu-hint">{{ crosshairVisible ? 'ON' : 'OFF' }}</span>
              </button>
              <button class="menu-action" :disabled="!activeInfo" @click="handleToggleBackground">
                Background: {{ bgTheme === 'black' ? 'Black' : 'White' }}
                <span class="menu-hint">Switch to {{ bgTheme === 'black' ? 'White' : 'Black' }}</span>
              </button>
              <button class="menu-action" @click="showLeftPanel = !showLeftPanel; closeMenu()">
                Layers Panel <span class="menu-hint">{{ showLeftPanel ? 'Hide' : 'Show' }}</span>
              </button>
              <button class="menu-action" @click="showRightPanel = !showRightPanel; closeMenu()">
                Properties Panel <span class="menu-hint">{{ showRightPanel ? 'Hide' : 'Show' }}</span>
              </button>
              <div class="menu-sep"></div>
              <button class="menu-action" @click="handleFullscreen">Toggle Fullscreen</button>
              <template v-if="layouts.length > 0">
                <div class="menu-sep"></div>
                <button
                  v-for="l in layouts"
                  :key="l.blockTableRecordId"
                  class="menu-action"
                  @click="handleSwitchLayout(l.name)"
                >
                  Layout: {{ l.name }} <span class="menu-hint">{{ l.isActive ? '✓' : '' }}</span>
                </button>
              </template>
            </template>

            <template v-else-if="menu === 'Draw'">
              <button
                v-for="t in drawTools"
                :key="t.id"
                class="menu-action"
                :disabled="!activeInfo"
                @click="startCommand(t.id)"
              >
                {{ t.id }}
              </button>
            </template>

            <template v-else-if="menu === 'Modify'">
              <button
                v-for="t in modifyTools"
                :key="t.id"
                class="menu-action"
                :disabled="!activeInfo"
                @click="startCommand(t.id)"
              >
                {{ t.id }}
              </button>
            </template>

            <template v-else-if="menu === 'Annotate'">
              <button class="menu-action" :disabled="!activeInfo" @click="startCommand('TEXT')">TEXT</button>
              <button class="menu-action" :disabled="!activeInfo" @click="startCommand('MTEXT')">MTEXT</button>
              <button class="menu-action" :disabled="!activeInfo" @click="startCommand('ARROW')">
                Arrow <span class="menu-hint">AR</span>
              </button>
              <button class="menu-action" :disabled="!activeInfo" @click="startCommand('MLEADER')">
                MultiLeader Callout <span class="menu-hint">MLD / LE</span>
              </button>
              <button class="menu-action" :disabled="!activeInfo" @click="handleScaleArrowsAndLeaders(0.8)">
                Decrease Arrow &amp; Leader Size <span class="menu-hint">−20%</span>
              </button>
              <button class="menu-action" :disabled="!activeInfo" @click="handleScaleArrowsAndLeaders(1.25)">
                Increase Arrow &amp; Leader Size <span class="menu-hint">+25%</span>
              </button>
              <div class="menu-sep"></div>
              <button class="menu-action" :disabled="!activeInfo" @click="startCommand('DIMLINEAR')">
                Linear Dimension <span class="menu-hint">DLI</span>
              </button>
              <button class="menu-action" :disabled="!activeInfo" @click="startCommand('DIMALIGNED')">
                Aligned Dimension <span class="menu-hint">DAL</span>
              </button>
              <button class="menu-action" :disabled="!activeInfo" @click="startCommand('DIMANGULAR')">
                Angular Dimension <span class="menu-hint">DAN</span>
              </button>
              <button class="menu-action" :disabled="!activeInfo" @click="startCommand('DIMRADIUS')">
                Radius Dimension <span class="menu-hint">DRA</span>
              </button>
              <button class="menu-action" :disabled="!activeInfo" @click="startCommand('DIMDIAMETER')">
                Diameter Dimension <span class="menu-hint">DDI</span>
              </button>
            </template>

            <template v-else-if="menu === 'Layers'">
              <button class="menu-action" @click="leftTab = 'layers'; showLeftPanel = true; closeMenu()">Show Layer Manager</button>
              <button class="menu-action" :disabled="!activeInfo" @click="leftTab = 'layers'; showLeftPanel = true; showAllLayersBar = true; closeMenu()">
                Change Style for All Layers…
              </button>
              <button class="menu-action" @click="leftTab = 'blocks'; showLeftPanel = true; closeMenu()">Show Blocks Manager</button>
              <div class="menu-sep"></div>
              <button class="menu-action" :disabled="!activeInfo" @click="handlePurgeUnused">
                Purge Unused Layers &amp; Blocks…
              </button>
            </template>

            <template v-else-if="menu === 'Measure'">
              <button class="menu-action" :disabled="!activeInfo" @click="setMode('measure')">
                Distance (2 Points)
              </button>
            </template>

            <template v-else-if="menu === 'Settings'">
              <button class="menu-action" @click="toggleOsnap(); closeMenu()">
                Object Snap (OSNAP) <span class="menu-hint">{{ osnapEnabled ? 'ON' : 'OFF' }} · F3</span>
              </button>
              <button class="menu-action" @click="showOsnapMenu = true; closeMenu()">
                Configure OSNAP Modes…
              </button>
              <button class="menu-action" @click="toggleOrtho(); closeMenu()">
                ORTHO <span class="menu-hint">{{ orthoEnabled ? 'ON' : 'OFF' }} · F8</span>
              </button>
              <div class="menu-sep"></div>
              <button class="menu-action" @click="setPreviewStyle('dotted')">
                Preview: Dotted <span class="menu-hint">{{ previewStyle === 'dotted' ? '✓' : '' }}</span>
              </button>
              <button class="menu-action" @click="setPreviewStyle('dashed')">
                Preview: Dashed <span class="menu-hint">{{ previewStyle === 'dashed' ? '✓' : '' }}</span>
              </button>
              <button class="menu-action" @click="setPreviewStyle('solid')">
                Preview: Solid <span class="menu-hint">{{ previewStyle === 'solid' ? '✓' : '' }}</span>
              </button>
              <button class="menu-action" @click="setPreviewStyle('off')">
                Preview: Off <span class="menu-hint">{{ previewStyle === 'off' ? '✓' : '' }}</span>
              </button>
              <div class="menu-sep"></div>
              <button class="menu-action" @click="setFloatingToolbarDock('left')">
                Viewer Toolbar: Left (Vertical) <span class="menu-hint">{{ floatingToolbarState.dock === 'left' ? '✓' : '' }}</span>
              </button>
              <button class="menu-action" @click="setFloatingToolbarDock('right')">
                Viewer Toolbar: Right (Vertical) <span class="menu-hint">{{ floatingToolbarState.dock === 'right' ? '✓' : '' }}</span>
              </button>
              <button class="menu-action" @click="setFloatingToolbarDock('top')">
                Viewer Toolbar: Top (Horizontal) <span class="menu-hint">{{ floatingToolbarState.dock === 'top' ? '✓' : '' }}</span>
              </button>
              <button class="menu-action" @click="setFloatingToolbarDock('bottom')">
                Viewer Toolbar: Bottom (Horizontal) <span class="menu-hint">{{ floatingToolbarState.dock === 'bottom' ? '✓' : '' }}</span>
              </button>
              <button class="menu-action" @click="toggleFloatingToolbarVisible">
                Viewer Toolbar: {{ floatingToolbarState.visible ? 'Hide' : 'Show' }}
              </button>
              <div class="menu-sep"></div>
              <button class="menu-action" disabled>
                Fonts: Local /cad-data/ <span class="menu-hint">Offline</span>
              </button>
            </template>

            <template v-else-if="menu === 'Help'">
              <button class="menu-action" @click="showAboutModal = true; closeMenu()">
                About CAD Lite &amp; Licensing…
              </button>
            </template>
          </div>
        </div>
      </nav>

      <div class="menu-meta">
        <span>Stage 2 · 2D CAD Editor</span>
        <span>GPL-3.0</span>
      </div>
    </header>

    <!-- Main Toolbar -->
    <div class="toolbar">
      <button class="tb-btn" :disabled="!ready || loading" @click="handleNewDrawing">New</button>
      <button class="tb-btn primary" :disabled="!ready || loading" @click="openFilesDialog">Open</button>
      <button class="tb-btn" :disabled="!ready || loading" @click="loadSampleDrawing">Sample DXF</button>
      <button
        class="tb-btn"
        :disabled="!activeInfo"
        title="Export clean DXF copy (never overwrites original; never renames to .dwg)"
        @click="handleSaveAsDxf"
      >
        Save As DXF{{ activeTabDirty ? '*' : '' }}
      </button>

      <div class="tb-sep"></div>

      <button
        class="tb-btn"
        :disabled="!historyState.canUndo"
        :title="historyState.undoLabel ? `Undo: ${historyState.undoLabel}` : 'Nothing to undo'"
        @click="handleUndo"
      >
        Undo
      </button>
      <button
        class="tb-btn"
        :disabled="!historyState.canRedo"
        :title="historyState.redoLabel ? `Redo: ${historyState.redoLabel}` : 'Nothing to redo'"
        @click="handleRedo"
      >
        Redo
      </button>

      <div class="tb-sep"></div>

      <button class="tb-btn" :class="{ active: interactionMode === 'select' }" @click="setMode('select')">
        Select
      </button>
      <button class="tb-btn" :disabled="!activeInfo" @click="handleZoomIn">Zoom In</button>
      <button class="tb-btn" :disabled="!activeInfo" @click="handleZoomOut">Zoom Out</button>
      <button class="tb-btn" :disabled="!activeInfo" @click="handleZoomExtents">Zoom Extents</button>
      <button
        class="tb-btn"
        :class="{ active: interactionMode === 'zoom-window' }"
        :disabled="!activeInfo"
        @click="setMode('zoom-window')"
      >
        Zoom Window
      </button>
      <button class="tb-btn" :class="{ active: interactionMode === 'pan' }" @click="setMode('pan')">
        Pan
      </button>
      <button
        class="tb-btn"
        :class="{ active: interactionMode === 'measure' }"
        :disabled="!activeInfo"
        @click="setMode('measure')"
      >
        Measure
      </button>
      <button class="tb-btn" :disabled="!activeInfo" @click="handleResetView">Reset View</button>
      <button
        class="tb-btn"
        :disabled="!activeInfo"
        :title="`Switch drawing background to ${bgTheme === 'black' ? 'White' : 'Black'}`"
        @click="handleToggleBackground"
      >
        BG: {{ bgTheme === 'black' ? 'Black' : 'White' }}
      </button>
      <button class="tb-btn" @click="handleFullscreen">Fullscreen</button>

      <div class="tb-sep"></div>

      <button
        class="tb-btn"
        :class="{ active: showLeftPanel }"
        title="Show/Hide Layers & Blocks panel (Ctrl+2)"
        @click="toggleLeftPanel"
      >
        {{ showLeftPanel ? '« Layers' : 'Layers »' }}
      </button>
      <button
        class="tb-btn"
        :class="{ active: showRightPanel }"
        title="Show/Hide Properties & Drawing Info panel (Ctrl+1)"
        @click="toggleRightPanel"
      >
        {{ showRightPanel ? 'Props »' : '« Props' }}
      </button>

      <input
        ref="fileInputRef"
        class="sr-only"
        type="file"
        accept=".dwg,.dxf"
        multiple
        @change="onFallbackFileChange"
      />
    </div>

    <!-- Stage 2 Draw & Modify Strip -->
    <div class="edit-strip">
      <span class="strip-label">Draw</span>
      <button
        v-for="t in drawTools"
        :key="t.id"
        class="tb-btn"
        :class="{ active: activeCmd?.id === t.id }"
        :disabled="!activeInfo"
        @click="startCommand(t.id)"
      >
        {{ t.label }}
      </button>

      <div class="tb-sep"></div>
      <span class="strip-label">Modify</span>
      <button
        v-for="t in modifyTools"
        :key="t.id"
        class="tb-btn"
        :class="{ active: activeCmd?.id === t.id }"
        :disabled="!activeInfo"
        @click="startCommand(t.id)"
      >
        {{ t.label }}
      </button>
      <div class="tb-sep"></div>
      <span class="strip-label">Dim</span>
      <button
        v-for="t in dimensionTools"
        :key="t.id"
        class="tb-btn"
        :class="{ active: activeCmd?.id === t.id }"
        :disabled="!activeInfo"
        :title="t.title"
        @click="startCommand(t.id)"
      >
        {{ t.label }}
      </button>
      <button
        class="tb-btn"
        :disabled="!activeInfo"
        title="Decrease size of selected arrows/leaders/dimensions (or all in drawing) by 20%"
        @click="handleScaleArrowsAndLeaders(0.8)"
      >
        Arr−
      </button>
      <button
        class="tb-btn"
        :disabled="!activeInfo"
        title="Increase size of selected arrows/leaders/dimensions (or all in drawing) by 25%"
        @click="handleScaleArrowsAndLeaders(1.25)"
      >
        Arr+
      </button>
      <div class="tb-sep"></div>
      <button
        class="tb-btn"
        :class="{ active: interactionMode === 'drag-move' && !dragCopyMode }"
        :disabled="!activeInfo"
        title="Click, hold & drag an item around the screen to move it"
        @click="startHoldDrag(false)"
      >
        Hold Move
      </button>
      <button
        class="tb-btn"
        :class="{ active: interactionMode === 'drag-move' && dragCopyMode }"
        :disabled="!activeInfo"
        title="Click, hold & drag an item around the screen to drop a copy"
        @click="startHoldDrag(true)"
      >
        Hold Copy
      </button>
    </div>

    <!-- Multiple Drawing Tabs -->
    <div class="tabs-bar">
      <template v-if="tabs.length">
        <div
          v-for="tab in tabs"
          :key="tab.id"
          class="doc-tab"
          :class="{ active: tab.isActive }"
          @click="handleActivateTab(tab.id)"
        >
          <span class="tab-fmt">{{ tab.format }}</span>
          <span class="tab-name" :title="tab.fileName">
            {{ tab.fileName }}<span v-if="tab.isDirty" class="dirty-dot"> *</span>
          </span>
          <button class="tab-close" title="Close drawing" @click.stop="handleCloseTab(tab.id)">×</button>
        </div>
      </template>
      <span v-else class="empty-tabs">No drawings open — click New, Open, Sample DXF, or drag &amp; drop a .dwg / .dxf file</span>
    </div>

    <!-- Main Workspace -->
    <div class="workspace" :class="{ 'no-left': !showLeftPanel, 'no-right': !showRightPanel }">
      <!-- Left Panel: Layers & Blocks -->
      <aside v-show="showLeftPanel" class="side-panel left">
        <div class="panel-tabs">
          <button
            class="panel-tab"
            :class="{ active: leftTab === 'layers' }"
            @click="leftTab = 'layers'"
          >
            Layers ({{ visibleLayerCount }}/{{ layers.length }})
          </button>
          <button
            class="panel-tab"
            :class="{ active: leftTab === 'blocks' }"
            @click="leftTab = 'blocks'"
          >
            Blocks ({{ blocks.length }})
          </button>
        </div>

        <div v-if="leftTab === 'layers'" class="panel-body">
          <div style="display: flex; gap: 4px; margin-bottom: 6px">
            <input
              v-model="layerFilter"
              class="filter-input"
              style="margin-bottom: 0; flex: 1"
              type="text"
              placeholder="Filter layers…"
            />
            <button
              class="tb-btn"
              :class="{ active: showAllLayersBar }"
              :disabled="!activeInfo || !layers.length"
              title="Change Line Color, Line Type & Line Weight for all layers"
              @click="showAllLayersBar = !showAllLayersBar"
            >
              All
            </button>
            <button
              class="tb-btn"
              :disabled="!activeInfo"
              title="Purge unused layers and blocks (PURGE)"
              @click="handlePurgeUnused"
            >
              Purge
            </button>
          </div>

          <div v-if="showAllLayersBar && layers.length" class="layer-bulk-box">
            <div class="layer-bulk-title">Apply Style to All Layers ({{ layers.length }})</div>
            <label class="layer-style-row">
              <span>Color</span>
              <select v-model="allLayersColor" class="layer-select">
                <option value="keep">— Keep —</option>
                <option v-for="c in layerColorPresets" :key="c.value" :value="String(c.value)">
                  {{ c.label }}
                </option>
              </select>
            </label>
            <label class="layer-style-row">
              <span>Type</span>
              <select v-model="allLayersLineType" class="layer-select">
                <option value="keep">— Keep —</option>
                <option v-for="lt in availableLineTypes" :key="lt" :value="lt">{{ lt }}</option>
              </select>
            </label>
            <label class="layer-style-row">
              <span>Weight</span>
              <select v-model="allLayersLineWeight" class="layer-select">
                <option value="keep">— Keep —</option>
                <option v-for="lw in LINE_WEIGHT_OPTIONS" :key="lw.value" :value="String(lw.value)">
                  {{ lw.label }}
                </option>
              </select>
            </label>
            <button class="tb-btn primary" style="width: 100%; margin-top: 4px" @click="handleApplyAllLayersStyle">
              Apply to All Layers
            </button>
          </div>

          <template v-if="filteredLayers.length">
            <div v-for="layer in filteredLayers" :key="layer.name" class="layer-item">
              <div class="layer-row" :class="{ off: layer.isOff }">
                <button
                  class="layer-eye"
                  :title="layer.isOff ? 'Show layer' : 'Hide layer'"
                  @click="handleToggleLayer(layer)"
                >
                  {{ layer.isOff ? '○' : '●' }}
                </button>
                <button
                  type="button"
                  class="layer-swatch-btn"
                  :title="`Edit color, line type & line weight for ${layer.name}`"
                  @click="expandedLayerName = expandedLayerName === layer.name ? null : layer.name"
                >
                  <span class="layer-swatch" :style="{ backgroundColor: layer.hexColor }"></span>
                </button>
                <button
                  type="button"
                  class="layer-name-btn"
                  :title="`${layer.name} — ${layer.lineType}, ${formatLineWeightLabel(layer.lineWeight)} (click to edit)`"
                  @click="expandedLayerName = expandedLayerName === layer.name ? null : layer.name"
                >
                  <span class="layer-name">{{ layer.name }}</span>
                  <span class="layer-meta">{{ layer.lineType }} · {{ formatLineWeightLabel(layer.lineWeight) }}</span>
                </button>
                <span class="layer-flags">
                  {{ layer.isLocked ? 'LCK' : '' }}
                  {{ layer.isFrozen ? 'FRZ' : '' }}
                </span>
              </div>
              <div v-if="expandedLayerName === layer.name" class="layer-editor">
                <label class="layer-style-row">
                  <span>Color</span>
                  <select
                    class="layer-select"
                    :value="String(layer.colorIndex)"
                    @change="handleUpdateLayerStyle(layer.name, { colorIndex: Number(($event.target as HTMLSelectElement).value) })"
                  >
                    <option
                      v-if="!layerColorPresets.some((c) => c.value === layer.colorIndex)"
                      :value="String(layer.colorIndex)"
                    >
                      ACI {{ layer.colorIndex }}
                    </option>
                    <option v-for="c in layerColorPresets" :key="c.value" :value="String(c.value)">
                      {{ c.label }}
                    </option>
                  </select>
                </label>
                <label class="layer-style-row">
                  <span>Type</span>
                  <select
                    class="layer-select"
                    :value="layer.lineType"
                    @change="handleUpdateLayerStyle(layer.name, { lineType: ($event.target as HTMLSelectElement).value })"
                  >
                    <option
                      v-if="!availableLineTypes.some((lt) => lt.toUpperCase() === layer.lineType.toUpperCase())"
                      :value="layer.lineType"
                    >
                      {{ layer.lineType }}
                    </option>
                    <option v-for="lt in availableLineTypes" :key="lt" :value="lt">{{ lt }}</option>
                  </select>
                </label>
                <label class="layer-style-row">
                  <span>Weight</span>
                  <select
                    class="layer-select"
                    :value="String(layer.lineWeight)"
                    @change="handleUpdateLayerStyle(layer.name, { lineWeight: Number(($event.target as HTMLSelectElement).value) })"
                  >
                    <option v-for="lw in LINE_WEIGHT_OPTIONS" :key="lw.value" :value="String(lw.value)">
                      {{ lw.label }}
                    </option>
                  </select>
                </label>
              </div>
            </div>
          </template>
          <div v-else class="muted" style="padding: 8px 4px">
            {{ activeInfo ? 'No matching layers.' : 'Open a drawing to inspect layers.' }}
          </div>
        </div>

        <div v-else class="panel-body">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px">
            <span class="muted">User Blocks</span>
            <button
              class="tb-btn"
              :disabled="!activeInfo"
              title="Purge unused blocks and layers (PURGE)"
              @click="handlePurgeUnused"
            >
              Purge
            </button>
          </div>
          <template v-if="blocks.length">
            <div v-for="blk in blocks" :key="blk.name" class="block-row">
              <div class="block-meta">
                <div class="layer-name" :title="blk.name">{{ blk.name }}</div>
                <div class="block-sub">
                  {{ blk.entityCount }} obj · {{ blk.referenceCount }} ref(s)
                </div>
              </div>
              <button
                class="tb-btn"
                :class="{ active: editingBlockName === blk.name }"
                @click="handleOpenBlockEditor(blk.name)"
              >
                {{ editingBlockName === blk.name ? 'Editing' : 'Edit' }}
              </button>
            </div>
          </template>
          <div v-else class="muted" style="padding: 8px 4px">
            {{ activeInfo ? 'No user blocks in this drawing.' : 'Open a drawing to inspect blocks.' }}
          </div>
        </div>
      </aside>

      <!-- Main Drawing Area -->
      <main
        ref="viewportRef"
        class="viewport"
        :class="{
          crosshair: crosshairVisible && interactionMode !== 'pan',
          pan: interactionMode === 'pan',
          'bg-white': bgTheme === 'white'
        }"
        @dragover.prevent="isDraggingFile = true"
        @dragleave.self="isDraggingFile = false"
        @drop.prevent="onDropFiles"
        @pointermove="onViewportPointerMove"
        @pointerdown="onViewportPointerDown"
        @pointerup="onViewportPointerUp"
        @pointerleave="isPointerInCanvas = false; activeSnap = null"
      >
        <div ref="canvasHostRef" class="canvas-host"></div>

        <button
          type="button"
          class="panel-edge-toggle left"
          :title="showLeftPanel ? 'Hide Layers & Blocks panel (Ctrl+2)' : 'Show Layers & Blocks panel (Ctrl+2)'"
          @click="toggleLeftPanel"
        >
          {{ showLeftPanel ? '‹' : '›' }}
        </button>
        <button
          type="button"
          class="panel-edge-toggle right"
          :title="showRightPanel ? 'Hide Properties & Drawing Info panel (Ctrl+1)' : 'Show Properties & Drawing Info panel (Ctrl+1)'"
          @click="toggleRightPanel"
        >
          {{ showRightPanel ? '›' : '‹' }}
        </button>

        <div v-if="gridVisible" class="grid-overlay"></div>

        <template v-if="crosshairVisible && isPointerInCanvas && interactionMode !== 'pan'">
          <div class="crosshair-x" :style="{ top: `${Math.round(cursorScreen.y)}px` }"></div>
          <div class="crosshair-y" :style="{ left: `${Math.round(cursorScreen.x)}px` }"></div>
          <div
            v-if="
              interactionMode === 'select' ||
              (interactionMode === 'drag-move' && !dragState) ||
              (activeCmd?.id === 'STRETCH' && !stretchDragState) ||
              activeCmd?.id === 'OFFSET' ||
              activeCmd?.id === 'TRIM' ||
              activeCmd?.id === 'EXTEND' ||
              activeCmd?.id === 'FILLET' ||
              activeCmd?.id === 'MATCHPROP' ||
              (activeCmd?.id === 'HATCH' && hatchBoundaryMode === 'entity') ||
              activeCmd?.id === 'DIMRADIUS' ||
              activeCmd?.id === 'DIMDIAMETER' ||
              (activeCmd?.id === 'ROTATE' && activeCmd.step === -1)
            "
            class="pickbox-square"
            :style="{ left: `${cursorScreen.x}px`, top: `${cursorScreen.y}px` }"
          ></div>
        </template>

        <div
          v-if="
            interactionMode === 'zoom-window' ||
            interactionMode === 'measure' ||
            interactionMode === 'command' ||
            interactionMode === 'drag-move'
          "
          class="mode-capture-overlay"
          @wheel.prevent.stop="onOverlayWheel"
          @pointerdown.stop="onViewportPointerDown"
          @pointermove.stop="onViewportPointerMove"
          @pointerup.stop="onViewportPointerUp"
          @pointercancel="midPanLastScreen = null; dragState = null; stretchDragState = null"
        ></div>

        <div v-if="zoomBoxStyle" class="zoom-box" :style="zoomBoxStyle"></div>

        <!-- Live OSNAP Markers, Command Previews & Measure Rubber-Band -->
        <svg
          v-if="
            (activeSnap && activeSnapDef) ||
            measureAnchorScreen ||
            previewSvgShapes.length ||
            activeCmd?.id === 'XLINE_H' ||
            activeCmd?.id === 'XLINE_V'
          "
          class="osnap-overlay"
          aria-hidden="true"
        >
          <line
            v-if="activeCmd?.id === 'XLINE_H' && previewStyle !== 'off'"
            x1="0"
            :y1="activeSnap ? activeSnap.screenY : cursorScreen.y"
            x2="100%"
            :y2="activeSnap ? activeSnap.screenY : cursorScreen.y"
            stroke="#38bdf8"
            stroke-width="1.8"
            stroke-linecap="round"
            :stroke-dasharray="previewDashAttr"
          />
          <line
            v-if="activeCmd?.id === 'XLINE_V' && previewStyle !== 'off'"
            :x1="activeSnap ? activeSnap.screenX : cursorScreen.x"
            y1="0"
            :x2="activeSnap ? activeSnap.screenX : cursorScreen.x"
            y2="100%"
            stroke="#38bdf8"
            stroke-width="1.8"
            stroke-linecap="round"
            :stroke-dasharray="previewDashAttr"
          />
          <line
            v-if="measureAnchorScreen"
            :x1="measureAnchorScreen.x"
            :y1="measureAnchorScreen.y"
            :x2="activeSnap ? activeSnap.screenX : cursorScreen.x"
            :y2="activeSnap ? activeSnap.screenY : cursorScreen.y"
            stroke="#38bdf8"
            stroke-width="1.5"
            stroke-dasharray="5 4"
          />

          <template v-for="(shape, idx) in previewSvgShapes" :key="idx">
            <line
              v-if="shape.kind === 'line'"
              :x1="shape.x1"
              :y1="shape.y1"
              :x2="shape.x2"
              :y2="shape.y2"
              :stroke="shape.color"
              stroke-width="2.2"
              stroke-linecap="round"
              :stroke-dasharray="shape.dashed ? previewDashAttr : undefined"
            />
            <polyline
              v-else-if="shape.kind === 'polyline'"
              :points="shape.pts"
              fill="none"
              :stroke="shape.color"
              stroke-width="2.2"
              stroke-linecap="round"
              stroke-linejoin="round"
              :stroke-dasharray="shape.dashed ? previewDashAttr : undefined"
            />
            <circle
              v-else-if="shape.kind === 'circle'"
              :cx="shape.cx"
              :cy="shape.cy"
              :r="shape.r"
              fill="none"
              :stroke="shape.color"
              stroke-width="2.2"
              stroke-linecap="round"
              :stroke-dasharray="shape.dashed ? previewDashAttr : undefined"
            />
            <rect
              v-else-if="shape.kind === 'rect'"
              :x="shape.x"
              :y="shape.y"
              :width="shape.w"
              :height="shape.h"
              fill="none"
              :stroke="shape.color"
              stroke-width="2.2"
              stroke-linecap="round"
              :stroke-dasharray="shape.dashed ? previewDashAttr : undefined"
            />
          </template>

          <g
            v-if="activeSnap && activeSnapDef"
            :transform="`translate(${activeSnap.screenX}, ${activeSnap.screenY})`"
            :stroke="activeSnapDef.color"
            fill="none"
            stroke-width="2"
          >
            <rect v-if="activeSnap.mode === 'endpoint'" x="-6" y="-6" width="12" height="12" />
            <polygon v-else-if="activeSnap.mode === 'midpoint'" points="0,-7 7,6 -7,6" />
            <circle v-else-if="activeSnap.mode === 'center'" cx="0" cy="0" r="6" />
            <polygon v-else-if="activeSnap.mode === 'quadrant'" points="0,-7 7,0 0,7 -7,0" />
            <g v-else-if="activeSnap.mode === 'intersection'">
              <line x1="-6" y1="-6" x2="6" y2="6" />
              <line x1="6" y1="-6" x2="-6" y2="6" />
            </g>
            <g v-else-if="activeSnap.mode === 'insertion'">
              <rect x="-6" y="-6" width="6" height="6" />
              <rect x="0" y="0" width="6" height="6" />
            </g>
            <g v-else-if="activeSnap.mode === 'node'">
              <circle cx="0" cy="0" r="5" />
              <line x1="-7" y1="-7" x2="7" y2="7" />
              <line x1="7" y1="-7" x2="-7" y2="7" />
            </g>
            <g v-else-if="activeSnap.mode === 'perpendicular'">
              <polyline points="-6,-6 -6,6 6,6" />
              <polyline points="-6,1 -1,1 -1,6" />
            </g>
            <g v-else-if="activeSnap.mode === 'tangent'">
              <circle cx="0" cy="1" r="5" />
              <line x1="-6" y1="-5" x2="6" y2="-5" />
            </g>
            <polygon v-else points="-6,-6 6,-6 -6,6 6,6" />
          </g>
        </svg>

        <div
          v-if="activeSnap && activeSnapDef"
          class="osnap-tag"
          :style="{
            left: `${activeSnap.screenX}px`,
            top: `${activeSnap.screenY}px`,
            color: activeSnapDef.color
          }"
        >
          {{ activeSnapDef.label }}
        </div>

        <!-- Coordinate System Triad -->
        <svg class="ucs-triad" viewBox="0 0 60 60" aria-hidden="true">
          <line x1="10" y1="50" x2="50" y2="50" stroke="#ef4444" stroke-width="2" />
          <line x1="10" y1="50" x2="10" y2="10" stroke="#22c55e" stroke-width="2" />
          <rect x="6" y="46" width="8" height="8" fill="none" stroke="#93a3b8" stroke-width="1.5" />
          <text x="48" y="45" fill="#ef4444" font-size="10" font-weight="bold">X</text>
          <text x="14" y="14" fill="#22c55e" font-size="10" font-weight="bold">Y</text>
        </svg>

        <div v-if="!activeInfo && !loading" class="empty-state">
          <strong>CAD Lite — Stage 2 Offline 2D Editor</strong>
          <span>Click <b>New</b>, <b>Open</b>, <b>Sample DXF</b>, or drag &amp; drop a local .DWG/.DXF file.</span>
          <span style="font-size: 11px">All processing stays 100% local in your browser.</span>
        </div>

        <div v-if="isDraggingFile" class="drop-overlay">Drop .DWG or .DXF file to open locally</div>

        <div v-if="loading && progress" class="progress-banner">
          <div>{{ progress.message }} ({{ progress.percentage }}%)</div>
          <div class="progress-bar">
            <div class="progress-fill" :style="{ width: `${progress.percentage}%` }"></div>
          </div>
        </div>

        <div v-if="activeCmd?.id === 'HATCH'" class="hatch-options-bar">
          <span class="hatch-title">HATCH</span>
          <label>
            Pattern
            <select v-model="hatchPattern" class="layer-select">
              <option v-for="p in COMMON_HATCH_PATTERNS" :key="p.name" :value="p.name">
                {{ p.label }}
              </option>
            </select>
          </label>
          <label>
            Scale
            <input v-model.number="hatchScale" class="hatch-num" type="number" step="any" min="0.01" />
          </label>
          <label>
            Color
            <select v-model="hatchColorSelect" class="layer-select">
              <option v-for="c in colorPresets" :key="c.value" :value="c.value">{{ c.label }}</option>
            </select>
          </label>
          <button
            type="button"
            class="tb-btn"
            :class="{ active: hatchBoundaryMode === 'entity' }"
            @click="hatchBoundaryMode = 'entity'; activeCmd.points = []"
          >
            Object
          </button>
          <button
            type="button"
            class="tb-btn"
            :class="{ active: hatchBoundaryMode === 'points' }"
            @click="hatchBoundaryMode = 'points'; activeCmd.points = []"
          >
            Points
          </button>
          <button type="button" class="tb-btn" @click="cancelActiveCommand">Done</button>
        </div>

        <div v-if="editingBlockName" class="block-editor-banner">
          <span>Block Editor: {{ editingBlockName }}</span>
          <button class="tb-btn primary" @click="handleCloseBlockEditor">
            Close Block Editor
          </button>
        </div>

        <div v-if="toast" class="toast-banner" :class="toast.severity" @click="toast = null">
          {{ toast.text }}
        </div>
      </main>

      <!-- Right Panel: Properties & Drawing Info -->
      <aside v-show="showRightPanel" class="side-panel right">
        <div class="panel-tabs">
          <button
            class="panel-tab"
            :class="{ active: rightTab === 'properties' }"
            @click="rightTab = 'properties'"
          >
            Properties
          </button>
          <button
            class="panel-tab"
            :class="{ active: rightTab === 'info' }"
            @click="rightTab = 'info'"
          >
            Drawing Info
          </button>
        </div>

        <div class="panel-body">
          <!-- Properties Tab (Editable) -->
          <template v-if="rightTab === 'properties'">
            <div v-if="selection.length === 0" class="muted">
              Select one or more entities to inspect or edit properties.<br /><br />
              • Click: single select<br />
              • Left→Right drag: window select<br />
              • Right→Left drag: crossing select
            </div>

            <template v-else-if="selection.length === 1 && propDraft">
              <div class="section-title">Edit {{ propDraft.type }}</div>
              <button
                v-if="selectedBlockName"
                type="button"
                class="tb-btn primary"
                style="width: 100%; justify-content: center; margin-bottom: 6px"
                @click="handleOpenBlockEditor(selectedBlockName)"
              >
                Edit Block "{{ selectedBlockName }}"
              </button>
              <form class="prop-edit-grid" @submit.prevent="handleApplyProperties">
                <label>Layer</label>
                <select v-model="propDraft.layer">
                  <option v-for="l in layers" :key="l.name" :value="l.name">{{ l.name }}</option>
                </select>

                <label>Colour</label>
                <select v-model="propColorSelect">
                  <option v-for="c in colorPresets" :key="c.value" :value="c.value">{{ c.label }}</option>
                </select>

                <label>Line Type</label>
                <input v-model="propDraft.lineType" type="text" />

                <label>Lineweight</label>
                <input v-model.number="propDraft.lineWeight" type="number" step="1" />

                <!-- LINE -->
                <template v-if="propDraft.type === 'LINE'">
                  <label>Start X</label>
                  <input v-model.number="propDraft.startX" type="number" step="any" />
                  <label>Start Y</label>
                  <input v-model.number="propDraft.startY" type="number" step="any" />
                  <label>End X</label>
                  <input v-model.number="propDraft.endX" type="number" step="any" />
                  <label>End Y</label>
                  <input v-model.number="propDraft.endY" type="number" step="any" />
                </template>

                <!-- CIRCLE -->
                <template v-else-if="propDraft.type === 'CIRCLE'">
                  <label>Center X</label>
                  <input v-model.number="propDraft.centerX" type="number" step="any" />
                  <label>Center Y</label>
                  <input v-model.number="propDraft.centerY" type="number" step="any" />
                  <label>Radius</label>
                  <input v-model.number="propDraft.radius" type="number" step="any" min="0.001" />
                </template>

                <!-- ARC -->
                <template v-else-if="propDraft.type === 'ARC'">
                  <label>Center X</label>
                  <input v-model.number="propDraft.centerX" type="number" step="any" />
                  <label>Center Y</label>
                  <input v-model.number="propDraft.centerY" type="number" step="any" />
                  <label>Radius</label>
                  <input v-model.number="propDraft.radius" type="number" step="any" min="0.001" />
                  <label>Start Angle °</label>
                  <input v-model.number="propDraft.startAngleDeg" type="number" step="any" />
                  <label>End Angle °</label>
                  <input v-model.number="propDraft.endAngleDeg" type="number" step="any" />
                </template>

                <!-- TEXT / MTEXT -->
                <template v-else-if="propDraft.type === 'TEXT' || propDraft.type === 'MTEXT'">
                  <label>Content</label>
                  <textarea v-model="propDraft.textContent"></textarea>
                  <label>Text Style</label>
                  <select v-model="propDraft.textStyle">
                    <option
                      v-if="
                        propDraft.textStyle &&
                        !availableTextStyles.some(
                          (ts) => ts.toUpperCase() === propDraft?.textStyle?.toUpperCase()
                        )
                      "
                      :value="propDraft.textStyle"
                    >
                      {{ propDraft.textStyle }}
                    </option>
                    <option v-for="ts in availableTextStyles" :key="ts" :value="ts">{{ ts }}</option>
                  </select>
                  <label>Text Height</label>
                  <input v-model.number="propDraft.textHeight" type="number" step="any" min="0.01" />
                  <label>Pos X</label>
                  <input v-model.number="propDraft.posX" type="number" step="any" />
                  <label>Pos Y</label>
                  <input v-model.number="propDraft.posY" type="number" step="any" />
                </template>

                <!-- MULTILEADER / STANDALONE ARROW -->
                <template v-else-if="propDraft.type === 'MULTILEADER' || propDraft.type === 'MLEADER'">
                  <label>Arrow Size</label>
                  <div class="size-stepper">
                    <button type="button" class="step-btn" title="Decrease arrow size (−20%)" @click="nudgePropField('arrowSize', 0.8)">−</button>
                    <input v-model.number="propDraft.arrowSize" type="number" step="any" min="0.01" />
                    <button type="button" class="step-btn" title="Increase arrow size (+25%)" @click="nudgePropField('arrowSize', 1.25)">+</button>
                  </div>
                  <template v-if="!propDraft.isArrowOnly">
                    <label>Leader Len</label>
                    <div class="size-stepper">
                      <button type="button" class="step-btn" title="Shorten landing line (−20%)" @click="nudgePropField('doglegLength', 0.8)">−</button>
                      <input v-model.number="propDraft.doglegLength" type="number" step="any" min="0" />
                      <button type="button" class="step-btn" title="Lengthen landing line (+25%)" @click="nudgePropField('doglegLength', 1.25)">+</button>
                    </div>
                    <label>Content</label>
                    <textarea v-model="propDraft.textContent"></textarea>
                    <label>Text Style</label>
                    <select v-model="propDraft.textStyle">
                      <option
                        v-if="
                          propDraft.textStyle &&
                          !availableTextStyles.some(
                            (ts) => ts.toUpperCase() === propDraft?.textStyle?.toUpperCase()
                          )
                        "
                        :value="propDraft.textStyle"
                      >
                        {{ propDraft.textStyle }}
                      </option>
                      <option v-for="ts in availableTextStyles" :key="ts" :value="ts">{{ ts }}</option>
                    </select>
                    <label>Text Height</label>
                    <div class="size-stepper">
                      <button type="button" class="step-btn" title="Decrease text height (−20%)" @click="nudgePropField('textHeight', 0.8)">−</button>
                      <input v-model.number="propDraft.textHeight" type="number" step="any" min="0.01" />
                      <button type="button" class="step-btn" title="Increase text height (+25%)" @click="nudgePropField('textHeight', 1.25)">+</button>
                    </div>
                  </template>
                </template>

                <!-- CLASSIC LEADER -->
                <template v-else-if="propDraft.type === 'LEADER'">
                  <label>Arrow Size</label>
                  <div class="size-stepper">
                    <button type="button" class="step-btn" title="Decrease arrow size (−20%)" @click="nudgePropField('arrowSize', 0.8)">−</button>
                    <input v-model.number="propDraft.arrowSize" type="number" step="any" min="0.01" />
                    <button type="button" class="step-btn" title="Increase arrow size (+25%)" @click="nudgePropField('arrowSize', 1.25)">+</button>
                  </div>
                  <label>Leader Scale</label>
                  <div class="size-stepper">
                    <button type="button" class="step-btn" title="Decrease leader scale (−20%)" @click="nudgePropField('dimScale', 0.8)">−</button>
                    <input v-model.number="propDraft.dimScale" type="number" step="any" min="0.01" />
                    <button type="button" class="step-btn" title="Increase leader scale (+25%)" @click="nudgePropField('dimScale', 1.25)">+</button>
                  </div>
                  <label>Text Height</label>
                  <div class="size-stepper">
                    <button type="button" class="step-btn" title="Decrease text height (−20%)" @click="nudgePropField('dimTextHeight', 0.8)">−</button>
                    <input v-model.number="propDraft.dimTextHeight" type="number" step="any" min="0.01" />
                    <button type="button" class="step-btn" title="Increase text height (+25%)" @click="nudgePropField('dimTextHeight', 1.25)">+</button>
                  </div>
                </template>

                <!-- HATCH -->
                <template v-else-if="propDraft.type === 'HATCH'">
                  <label>Pattern</label>
                  <select v-model="propDraft.hatchPattern">
                    <option
                      v-if="
                        propDraft.hatchPattern &&
                        !COMMON_HATCH_PATTERNS.some(
                          (p) => p.name === propDraft?.hatchPattern?.toUpperCase()
                        )
                      "
                      :value="propDraft.hatchPattern"
                    >
                      {{ propDraft.hatchPattern }}
                    </option>
                    <option v-for="p in COMMON_HATCH_PATTERNS" :key="p.name" :value="p.name">
                      {{ p.label }}
                    </option>
                  </select>
                  <label>Scale</label>
                  <input v-model.number="propDraft.hatchScale" type="number" step="any" min="0.01" />
                  <label>Angle °</label>
                  <input v-model.number="propDraft.hatchAngleDeg" type="number" step="any" />
                </template>

                <!-- DIMENSION -->
                <template
                  v-else-if="
                    propDraft.arrowSize !== undefined ||
                    propDraft.dimTextHeight !== undefined ||
                    propDraft.dimScale !== undefined
                  "
                >
                  <label>Arrow Size</label>
                  <div class="size-stepper">
                    <button type="button" class="step-btn" title="Decrease arrow size (−20%)" @click="nudgePropField('arrowSize', 0.8)">−</button>
                    <input v-model.number="propDraft.arrowSize" type="number" step="any" min="0.01" />
                    <button type="button" class="step-btn" title="Increase arrow size (+25%)" @click="nudgePropField('arrowSize', 1.25)">+</button>
                  </div>
                  <label>Dim Scale</label>
                  <div class="size-stepper">
                    <button type="button" class="step-btn" title="Decrease dim scale (−20%)" @click="nudgePropField('dimScale', 0.8)">−</button>
                    <input v-model.number="propDraft.dimScale" type="number" step="any" min="0.01" />
                    <button type="button" class="step-btn" title="Increase dim scale (+25%)" @click="nudgePropField('dimScale', 1.25)">+</button>
                  </div>
                  <label>Text Height</label>
                  <div class="size-stepper">
                    <button type="button" class="step-btn" title="Decrease text height (−20%)" @click="nudgePropField('dimTextHeight', 0.8)">−</button>
                    <input v-model.number="propDraft.dimTextHeight" type="number" step="any" min="0.01" />
                    <button type="button" class="step-btn" title="Increase text height (+25%)" @click="nudgePropField('dimTextHeight', 1.25)">+</button>
                  </div>
                  <label>Text Override</label>
                  <input v-model="propDraft.dimTextOverride" type="text" placeholder="(auto)" />
                </template>

                <span></span>
                <button class="tb-btn primary" type="submit" style="justify-content: center">
                  Apply Changes
                </button>
              </form>

              <div class="section-title">Read-Only Details</div>
              <table class="prop-table">
                <tbody>
                  <tr v-for="prop in selection[0].properties" :key="`${prop.group}-${prop.label}`">
                    <td class="k">{{ prop.label }}</td>
                    <td class="v">{{ prop.value }}</td>
                  </tr>
                </tbody>
              </table>
            </template>

            <template v-else>
              <div class="section-title">{{ selection.length }} Entities Selected</div>
              <div class="pill-list" style="margin-bottom: 8px">
                <span v-for="item in selection.slice(0, 12)" :key="item.objectId" class="pill">
                  {{ item.type }} ({{ item.layer }})
                </span>
              </div>
              <div class="section-title">Arrows &amp; Leaders Size</div>
              <div class="quick-resize-bar">
                <button
                  type="button"
                  class="tb-btn"
                  title="Reduce selected arrows, leaders & dimensions by 20%"
                  @click="handleScaleArrowsAndLeaders(0.8, 'selected')"
                >
                  −20% Selected
                </button>
                <button
                  type="button"
                  class="tb-btn"
                  title="Increase selected arrows, leaders & dimensions by 25%"
                  @click="handleScaleArrowsAndLeaders(1.25, 'selected')"
                >
                  +25% Selected
                </button>
              </div>
              <div class="muted">Use Modify tools (Move, Copy, Rotate, Mirror, Scale, Delete) on the active selection.</div>
            </template>
          </template>

          <!-- Drawing Info Tab -->
          <template v-else>
            <template v-if="activeInfo">
              <div class="section-title">Drawing Metadata</div>
              <table class="prop-table">
                <tbody>
                  <tr><td class="k">Filename</td><td class="v">{{ activeInfo.fileName }}</td></tr>
                  <tr><td class="k">Format</td><td class="v">{{ activeInfo.format.toUpperCase() }}</td></tr>
                  <tr><td class="k">Entities</td><td class="v">{{ activeInfo.entityCount }}</td></tr>
                  <tr><td class="k">Units</td><td class="v">{{ activeInfo.units }}</td></tr>
                  <tr><td class="k">Layers</td><td class="v">{{ activeInfo.layerCount }}</td></tr>
                  <tr><td class="k">Blocks</td><td class="v">{{ activeInfo.blockCount }}</td></tr>
                  <tr><td class="k">Unsaved</td><td class="v">{{ activeTabDirty ? 'Yes (*)' : 'No' }}</td></tr>
                  <tr><td class="k">Load Time</td><td class="v">{{ activeInfo.loadTimeMs }} ms</td></tr>
                  <tr>
                    <td class="k">Extents</td>
                    <td class="v">
                      <template v-if="activeInfo.extents">
                        ({{ formatCoord(activeInfo.extents.minX, 1) }},
                        {{ formatCoord(activeInfo.extents.minY, 1) }}) →
                        ({{ formatCoord(activeInfo.extents.maxX, 1) }},
                        {{ formatCoord(activeInfo.extents.maxY, 1) }})
                      </template>
                      <template v-else>—</template>
                    </td>
                  </tr>
                </tbody>
              </table>

              <div class="section-title">Entities by Type</div>
              <div class="pill-list">
                <span v-for="(count, type) in activeInfo.entityCountsByType" :key="type" class="pill">
                  {{ type }}: {{ count }}
                </span>
              </div>

              <div class="section-title">Unsupported Entities</div>
              <div v-if="activeInfo.unsupportedEntities.length === 0" class="muted">None detected.</div>
              <div v-else>
                <div v-for="u in activeInfo.unsupportedEntities" :key="u.type" class="notice warning">
                  <strong>{{ u.type }}</strong> ({{ u.count }}) — NOT silently removed in memory;
                  may be omitted by <code>dxfOut()</code> (KI-010).
                </div>
              </div>
            </template>
            <div v-else class="muted">No drawing open.</div>

            <div class="section-title">DWG Writing Status (Path 2)</div>
            <div class="notice info">{{ dwgWriterReason }}</div>

            <template v-if="recentFiles.length">
              <div class="section-title">Recent Files (Local IndexedDB)</div>
              <button
                v-for="rf in recentFiles"
                :key="rf.id"
                class="recent-item clickable"
                title="Reopen from local IndexedDB cache if available"
                @click="reopenRecentFile(rf)"
              >
                <span class="layer-name" :title="rf.fileName">{{ rf.fileName }}</span>
                <span class="muted">{{ rf.format.toUpperCase() }}</span>
              </button>
            </template>

            <template v-if="warnings.length">
              <div class="section-title">Warnings Log ({{ warnings.length }})</div>
              <div v-for="w in warnings.slice(0, 8)" :key="w.id" class="notice" :class="w.severity">
                [{{ w.code }}] {{ w.message }}
              </div>
            </template>
          </template>
        </div>
      </aside>
    </div>

    <!-- Bottom Command Line & Status Bar -->
    <footer class="bottom-dock">
      <!-- AutoCAD-style Model / Layout Tabs -->
      <div v-if="activeInfo && layouts.length" class="layout-tabs-strip" role="tablist" aria-label="Layouts">
        <button
          v-for="l in layouts"
          :key="l.blockTableRecordId"
          type="button"
          role="tab"
          class="layout-tab-btn"
          :class="{ active: l.isActive }"
          :aria-selected="l.isActive"
          @click="handleSwitchLayout(l.name)"
        >
          {{ l.name }}
        </button>
      </div>
      <div class="cmd-output">{{ cmdOutput }}</div>
      <form class="cmd-row" @submit.prevent="onSubmitCommand">
        <!-- AutoCAD-style Command Suggestion Popup -->
        <div
          v-if="showCmdSuggestions && cmdSuggestions.length > 0"
          class="cmd-suggest-popup"
          role="listbox"
          aria-label="Command suggestions"
        >
          <button
            v-for="(entry, idx) in cmdSuggestions"
            :key="entry.command"
            type="button"
            role="option"
            class="cmd-suggest-item"
            :class="{ selected: idx === cmdSuggestIdx }"
            :aria-selected="idx === cmdSuggestIdx"
            @mousedown.prevent="pickCmdSuggestion(entry)"
          >
            <span class="cmd-suggest-name">{{ entry.command }}</span>
            <span class="cmd-suggest-alias">{{ entry.aliases.join(', ') }}</span>
            <span class="cmd-suggest-desc">{{ entry.description }}</span>
          </button>
        </div>

        <span class="cmd-prompt" :class="{ active: Boolean(activeCmd) }">
          {{ commandPromptLabel }}
        </span>
        <input
          ref="cmdInputRef"
          v-model="cmdInput"
          class="cmd-input"
          type="text"
          placeholder="Start typing anywhere (L, PL, C, REC, XL, M, CO, RO, TR, EX, PU, BE) or coords (x,y / @dx,dy)…"
          autocomplete="off"
          @keydown="onCmdKeyDown"
          @blur="showCmdSuggestions = false"
        />
        <button v-if="activeCmd" type="button" class="status-chip clickable" @click="cancelActiveCommand">
          ESC Cancel
        </button>
      </form>
      <div class="status-bar">
        <div class="status-group">
          <span class="status-chip" :class="{ snapped: Boolean(activeSnap) }">
            WCS: {{ formatCoord(cursorWorld.x) }}, {{ formatCoord(cursorWorld.y) }}
            <template v-if="activeSnapDef"> [{{ activeSnapDef.shortCode }}]</template>
          </span>

          <div class="osnap-popover-wrap">
            <button
              class="status-chip clickable"
              :class="{ on: osnapEnabled }"
              title="Toggle Object Snap (F3)"
              @click="toggleOsnap"
            >
              OSNAP
            </button>
            <button
              class="status-chip clickable"
              :class="{ on: showOsnapMenu }"
              title="Configure Object Snap modes"
              @click.stop="showOsnapMenu = !showOsnapMenu"
            >
              ▾
            </button>

            <div v-if="showOsnapMenu" class="osnap-popover" @click.stop>
              <div class="osnap-popover-head">
                <span>Object Snap (F3)</span>
                <button class="status-chip clickable" :class="{ on: osnapEnabled }" @click="toggleOsnap">
                  {{ osnapEnabled ? 'ON' : 'OFF' }}
                </button>
              </div>
              <div class="osnap-grid">
                <label
                  v-for="def in OSNAP_MODE_DEFINITIONS"
                  :key="def.key"
                  class="osnap-option"
                  :title="def.description"
                >
                  <input
                    type="checkbox"
                    :checked="osnapSettings.modes.includes(def.key)"
                    @change="toggleOsnapMode(def.key)"
                  />
                  <span class="osnap-dot" :style="{ backgroundColor: def.color }"></span>
                  <span>{{ def.label }}</span>
                </label>
              </div>
              <div class="osnap-aperture">
                <span>Aperture: {{ osnapSettings.aperturePx }} px</span>
                <input
                  type="range"
                  min="6"
                  max="40"
                  :value="osnapSettings.aperturePx"
                  @input="onOsnapApertureChange"
                />
              </div>
              <div class="osnap-actions">
                <button class="status-chip clickable" @click="setAllOsnapModes(true)">Select All</button>
                <button class="status-chip clickable" @click="setAllOsnapModes(false)">Clear All</button>
              </div>
            </div>
          </div>

          <button
            class="status-chip clickable"
            :class="{ on: effectiveOrtho }"
            title="Toggle Ortho constraint (F8) or hold Shift for temporary straight H/V lines"
            @click="toggleOrtho"
          >
            {{ shiftKeyDown && !orthoEnabled ? 'ORTHO (SHIFT)' : 'ORTHO' }}
          </button>
          <button class="status-chip clickable" :class="{ on: gridVisible }" @click="toggleGrid">
            GRID
          </button>
          <button
            class="status-chip clickable"
            :class="{ on: previewStyle !== 'off' }"
            title="Cycle live creation/drag preview line style (Dotted / Dashed / Solid / Off)"
            @click="cyclePreviewStyle"
          >
            PREVIEW: {{ previewStyleLabel }}
          </button>
        </div>

        <div class="status-group">
          <button
            class="status-chip clickable"
            :disabled="!activeInfo"
            title="Switch drawing background between Black and White"
            @click="handleToggleBackground"
          >
            BG: {{ bgTheme === 'black' ? 'Black' : 'White' }}
          </button>
          <span class="status-chip">Units: {{ activeInfo?.units ?? '—' }}</span>
          <span class="status-chip">{{ activeInfo?.activeLayout ?? 'Model' }}</span>
          <span
            class="status-chip"
            :class="{ 'offline-ok': offlineStatus.offlineReady || !offlineStatus.isOnline }"
          >
            {{ offlineStatus.offlineReady ? 'Offline Ready (SW)' : offlineStatus.isOnline ? 'Local Mode' : 'Offline' }}
          </span>
        </div>
      </div>
    </footer>

    <!-- About Modal -->
    <div v-if="showAboutModal" class="modal-backdrop" @click.self="showAboutModal = false">
      <div class="modal-card">
        <h3>CAD Lite — Stage 2 Basic 2D CAD Editor (v0.2.0)</h3>
        <p>
          Offline browser-based 2D engineering CAD editor built with Vue 3, TypeScript, Vite,
          MLightCAD (<code>@mlightcad/cad-simple-viewer</code>, <code>data-model</code>,
          <code>three-renderer</code>), and GNU LibreDWG WASM (Web Worker isolated).
        </p>
        <p>
          <strong>License:</strong> GPL-3.0-or-later.<br />
          <strong>Formats:</strong> DWG Open + DXF Open/Save (DXF is never renamed to <code>.dwg</code>).<br />
          <strong>Shortcuts:</strong> <code>Ctrl+O</code> Open · <code>Ctrl+S</code> Save As DXF ·
          <code>Ctrl+Z</code> Undo · <code>Ctrl+Y</code> Redo · <code>F3</code> OSNAP ·
          <code>F8</code> ORTHO · <code>ESC</code> Cancel.
        </p>
        <button class="tb-btn primary" @click="showAboutModal = false">Close</button>
      </div>
    </div>
  </div>
</template>
