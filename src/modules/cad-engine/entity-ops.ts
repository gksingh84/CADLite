import { AcCmColor } from '@mlightcad/common'
import {
  AcDb3PointAngularDimension,
  AcDbAlignedDimension,
  AcDbArc,
  AcDbBlockReference,
  AcDbCircle,
  AcDbDataGenerator,
  AcDbDiametricDimension,
  AcDbDimension,
  AcDbDimStyleTableRecord,
  AcDbHatch,
  AcDbHatchPatternType,
  AcDbLeader,
  AcDbLine,
  AcDbLinetypeTableRecord,
  AcDbMLeader,
  AcDbMLeaderContentType,
  AcDbMLeaderLineType,
  AcDbMLeaderPropertyOverrideFlag,
  AcDbMText,
  AcDbPolyline,
  AcDbRadialDimension,
  AcDbRotatedDimension,
  AcDbText,
  AcDbTextStyleTableRecord,
  AcDbXline,
  AcGeMatrix3d,
  AcGePoint2d,
  AcGePoint3d,
  acdbReadDimStyleOverrides,
  acdbWriteDimStyleOverrides,
  type AcDbBlockTableRecord,
  type AcDbDatabase,
  type AcDbEntity
} from '@mlightcad/data-model'
import {
  AcGeLine2d,
  AcGeLoop2d,
  AcGePolyline2d,
  type AcGeLoop2dType
} from '@mlightcad/geometry-engine'
import type {
  BlockSummaryInfo,
  BoundingBox2D,
  EntityEditableFields,
  EntityPropertyPatch,
  HatchOptions,
  Point2D,
  PreviewShape,
  PurgeResult
} from '../../shared/types'
import {
  computeExtendedLine,
  computeFilletLines,
  computeTrimmedLine,
  offsetLinePoints,
  type LineSegment2D
} from '../geometry-operations'
import type { UndoableCommand } from '../undo-redo'

export const BLANK_METRIC_DXF = `  0
SECTION
  2
HEADER
  9
$ACADVER
  1
AC1015
  9
$INSUNITS
 70
4
  9
$EXTMIN
 10
0.0
 20
0.0
 30
0.0
  9
$EXTMAX
 10
5000.0
 20
5000.0
 30
0.0
  0
ENDSEC
  0
SECTION
  2
TABLES
  0
TABLE
  2
LAYER
 70
1
  0
LAYER
  2
0
 70
0
 62
7
  6
CONTINUOUS
  0
ENDTAB
  0
ENDSEC
  0
SECTION
  2
ENTITIES
  0
ENDSEC
  0
EOF
`

export function findEntityById(
  db: AcDbDatabase,
  objectId: string,
  space?: AcDbBlockTableRecord
): AcDbEntity | null {
  const targetSpace = space ?? db.tables.blockTable.modelSpace
  for (const entity of targetSpace.newIterator()) {
    if (entity.objectId === objectId) {
      return entity
    }
  }
  return null
}

export function findEntitiesByIds(
  db: AcDbDatabase,
  ids: string[],
  space?: AcDbBlockTableRecord
): AcDbEntity[] {
  const targetSpace = space ?? db.tables.blockTable.modelSpace
  const idSet = new Set(ids)
  const found: AcDbEntity[] = []
  for (const entity of targetSpace.newIterator()) {
    if (idSet.has(entity.objectId)) {
      found.push(entity)
    }
  }
  return found
}

function notifyModified(db: AcDbDatabase, entity: AcDbEntity): void {
  db.events.entityModified.dispatch({ database: db, entity })
}

export function makeAppendEntityCommand(
  db: AcDbDatabase,
  entity: AcDbEntity,
  label: string,
  space?: AcDbBlockTableRecord
): UndoableCommand {
  const targetSpace = space ?? db.tables.blockTable.modelSpace
  return {
    label,
    execute() {
      targetSpace.appendEntity(entity)
    },
    undo() {
      entity.erase()
    }
  }
}

export function makeEraseEntitiesCommand(
  db: AcDbDatabase,
  entities: AcDbEntity[],
  label = `Delete ${entities.length} object(s)`,
  space?: AcDbBlockTableRecord
): UndoableCommand {
  const targetSpace = space ?? db.tables.blockTable.modelSpace
  return {
    label,
    execute() {
      for (const e of entities) {
        e.erase()
      }
    },
    undo() {
      for (const e of entities) {
        targetSpace.appendEntity(e)
      }
    }
  }
}

export function makeTransformEntitiesCommand(
  db: AcDbDatabase,
  entities: AcDbEntity[],
  matrix: AcGeMatrix3d,
  label: string
): UndoableCommand {
  const forward = matrix.clone()
  const inverse = matrix.clone().invert()
  return {
    label,
    execute() {
      for (const e of entities) {
        e.transformBy(forward)
        notifyModified(db, e)
      }
    },
    undo() {
      for (const e of entities) {
        e.transformBy(inverse)
        notifyModified(db, e)
      }
    }
  }
}

export function makeCopyEntitiesCommand(
  db: AcDbDatabase,
  copies: AcDbEntity[],
  label = `Copy ${copies.length} object(s)`,
  space?: AcDbBlockTableRecord
): UndoableCommand {
  const targetSpace = space ?? db.tables.blockTable.modelSpace
  return {
    label,
    execute() {
      for (const c of copies) {
        targetSpace.appendEntity(c)
      }
    },
    undo() {
      for (const c of copies) {
        c.erase()
      }
    }
  }
}

export function buildTranslateMatrix(dx: number, dy: number): AcGeMatrix3d {
  return new AcGeMatrix3d().makeTranslation(dx, dy, 0)
}

export function buildRotateAboutMatrix(center: Point2D, angleDeg: number): AcGeMatrix3d {
  const rad = (angleDeg * Math.PI) / 180
  const t1 = new AcGeMatrix3d().makeTranslation(-center.x, -center.y, 0)
  const r = new AcGeMatrix3d().makeRotationZ(rad)
  const t2 = new AcGeMatrix3d().makeTranslation(center.x, center.y, 0)
  return t2.multiply(r).multiply(t1)
}

export function buildScaleAboutMatrix(base: Point2D, factor: number): AcGeMatrix3d {
  const t1 = new AcGeMatrix3d().makeTranslation(-base.x, -base.y, 0)
  const s = new AcGeMatrix3d().makeScale(factor, factor, 1)
  const t2 = new AcGeMatrix3d().makeTranslation(base.x, base.y, 0)
  return t2.multiply(s).multiply(t1)
}

export function buildMirrorMatrix(p1: Point2D, p2: Point2D): AcGeMatrix3d | null {
  const dx = p2.x - p1.x
  const dy = p2.y - p1.y
  const len = Math.hypot(dx, dy)
  if (len < 1e-9) return null

  const theta = Math.atan2(dy, dx)
  const t1 = new AcGeMatrix3d().makeTranslation(-p1.x, -p1.y, 0)
  const rNeg = new AcGeMatrix3d().makeRotationZ(-theta)
  const flipY = new AcGeMatrix3d().makeScale(1, -1, 1)
  const rPos = new AcGeMatrix3d().makeRotationZ(theta)
  const t2 = new AcGeMatrix3d().makeTranslation(p1.x, p1.y, 0)
  return t2.multiply(rPos).multiply(flipY).multiply(rNeg).multiply(t1)
}

export function createLineEntity(start: Point2D, end: Point2D, layer = '0'): AcDbLine {
  const line = new AcDbLine(new AcGePoint3d(start.x, start.y, 0), new AcGePoint3d(end.x, end.y, 0))
  line.layer = layer
  return line
}

export function createPolylineEntity(points: Point2D[], closed = false, layer = '0'): AcDbPolyline {
  const pl = new AcDbPolyline()
  points.forEach((pt, idx) => {
    pl.addVertexAt(idx, new AcGePoint2d(pt.x, pt.y))
  })
  pl.closed = closed
  pl.layer = layer
  return pl
}

export function createCircleEntity(center: Point2D, radius: number, layer = '0'): AcDbCircle {
  const circle = new AcDbCircle(new AcGePoint3d(center.x, center.y, 0), Math.max(1e-6, radius))
  circle.layer = layer
  return circle
}

export function createArcEntity(
  center: Point2D,
  radius: number,
  startAngleRad: number,
  endAngleRad: number,
  layer = '0'
): AcDbArc {
  const arc = new AcDbArc(
    new AcGePoint3d(center.x, center.y, 0),
    Math.max(1e-6, radius),
    startAngleRad,
    endAngleRad
  )
  arc.layer = layer
  return arc
}

export function createRectangleEntity(p1: Point2D, p2: Point2D, layer = '0'): AcDbPolyline {
  return createPolylineEntity(
    [
      { x: p1.x, y: p1.y },
      { x: p2.x, y: p1.y },
      { x: p2.x, y: p2.y },
      { x: p1.x, y: p2.y }
    ],
    true,
    layer
  )
}

export function createXlineEntity(
  basePoint: Point2D,
  orientation: 'H' | 'V',
  layer = '0'
): AcDbXline {
  const xl = new AcDbXline()
  xl.basePoint = new AcGePoint3d(basePoint.x, basePoint.y, 0)
  xl.unitDir = orientation === 'H' ? new AcGePoint3d(1, 0, 0) : new AcGePoint3d(0, 1, 0)
  xl.layer = layer
  return xl
}

/**
 * Lists all user-defined (non-anonymous/non-layout) blocks with entity and INSERT reference counts.
 */
export function listUserBlocks(db: AcDbDatabase): BlockSummaryInfo[] {
  const refCounts = new Map<string, number>()
  for (const btr of db.tables.blockTable.newIterator()) {
    for (const entity of btr.newIterator()) {
      if (entity instanceof AcDbBlockReference && entity.blockName) {
        const key = entity.blockName.toLowerCase()
        refCounts.set(key, (refCounts.get(key) ?? 0) + 1)
      }
    }
  }

  const blocks: BlockSummaryInfo[] = []
  for (const btr of db.tables.blockTable.newIterator()) {
    const name = btr.name
    if (!name || name.startsWith('*')) continue
    let entityCount = 0
    for (const _e of btr.newIterator()) entityCount++
    blocks.push({
      name,
      entityCount,
      referenceCount: refCounts.get(name.toLowerCase()) ?? 0
    })
  }
  return blocks.sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Purges unused user blocks (iteratively so nested unreferenced blocks are also cleaned)
 * and unused layers (never removes "0", "Defpoints", or any layer referenced by any entity).
 */
export function purgeUnusedResources(db: AcDbDatabase): PurgeResult {
  const purgedBlocks: string[] = []
  const purgedLayers: string[] = []

  // 1) Iteratively purge unused user blocks (non-* prefixed)
  let removedAny = true
  while (removedAny) {
    removedAny = false
    const referencedBlocks = new Set<string>()
    for (const btr of db.tables.blockTable.newIterator()) {
      for (const entity of btr.newIterator()) {
        if (entity instanceof AcDbBlockReference && entity.blockName) {
          referencedBlocks.add(entity.blockName.toLowerCase())
        }
      }
    }

    const toRemoveBlocks: string[] = []
    for (const btr of db.tables.blockTable.newIterator()) {
      const name = btr.name
      if (!name || name.startsWith('*')) continue
      if (!referencedBlocks.has(name.toLowerCase())) {
        toRemoveBlocks.push(name)
      }
    }

    for (const name of toRemoveBlocks) {
      if (db.tables.blockTable.remove(name)) {
        purgedBlocks.push(name)
        removedAny = true
      }
    }
  }

  // 2) Purge unused layers (after unused blocks are gone so layers used only by them are freed)
  const usedLayers = new Set<string>(['0', 'defpoints'])
  for (const btr of db.tables.blockTable.newIterator()) {
    for (const entity of btr.newIterator()) {
      if (entity.layer) {
        usedLayers.add(entity.layer.toLowerCase())
      }
    }
  }

  const toRemoveLayers: string[] = []
  for (const layer of db.tables.layerTable.newIterator()) {
    const name = layer.name
    if (!name) continue
    if (!usedLayers.has(name.toLowerCase())) {
      toRemoveLayers.push(name)
    }
  }

  for (const name of toRemoveLayers) {
    if (db.tables.layerTable.remove(name)) {
      purgedLayers.push(name)
    }
  }

  return {
    purgedLayers,
    purgedBlocks,
    totalPurged: purgedLayers.length + purgedBlocks.length
  }
}

export function createTextEntity(position: Point2D, text: string, height: number, layer = '0'): AcDbText {
  const t = new AcDbText()
  t.position = new AcGePoint3d(position.x, position.y, 0)
  t.textString = text
  t.height = Math.max(1e-3, height)
  t.layer = layer
  return t
}

export function createMTextEntity(
  position: Point2D,
  text: string,
  height: number,
  width = 1000,
  layer = '0'
): AcDbMText {
  const mt = new AcDbMText()
  mt.location = { x: position.x, y: position.y, z: 0 }
  mt.contents = text
  mt.height = Math.max(1e-3, height)
  mt.width = Math.max(1, width)
  mt.layer = layer
  return mt
}

export function createOffsetEntity(
  source: AcDbEntity,
  sidePoint: Point2D,
  distance: number
): AcDbEntity | null {
  if (distance <= 0 || !Number.isFinite(distance)) return null

  if (source instanceof AcDbLine) {
    const res = offsetLinePoints(
      { x: source.startPoint.x, y: source.startPoint.y },
      { x: source.endPoint.x, y: source.endPoint.y },
      sidePoint,
      distance
    )
    if (!res) return null
    return createLineEntity(res.start, res.end, source.layer)
  }

  if (source instanceof AcDbCircle) {
    const distFromCenter = Math.hypot(sidePoint.x - source.center.x, sidePoint.y - source.center.y)
    const nextR = distFromCenter >= source.radius ? source.radius + distance : source.radius - distance
    if (nextR <= 1e-4) return null
    return createCircleEntity({ x: source.center.x, y: source.center.y }, nextR, source.layer)
  }

  if (source instanceof AcDbArc) {
    const distFromCenter = Math.hypot(sidePoint.x - source.center.x, sidePoint.y - source.center.y)
    const nextR = distFromCenter >= source.radius ? source.radius + distance : source.radius - distance
    if (nextR <= 1e-4) return null
    return createArcEntity(
      { x: source.center.x, y: source.center.y },
      nextR,
      source.startAngle,
      source.endAngle,
      source.layer
    )
  }

  return null
}

function collectLineSegmentsExcluding(db: AcDbDatabase, excludeId: string): LineSegment2D[] {
  const segs: LineSegment2D[] = []
  for (const e of db.tables.blockTable.modelSpace.newIterator()) {
    if (e.objectId === excludeId) continue
    if (e instanceof AcDbLine) {
      segs.push({
        start: { x: e.startPoint.x, y: e.startPoint.y },
        end: { x: e.endPoint.x, y: e.endPoint.y }
      })
    } else if (e instanceof AcDbPolyline) {
      const n = e.numberOfVertices
      for (let i = 0; i < n - 1; i++) {
        const a = e.getPoint2dAt(i)
        const b = e.getPoint2dAt(i + 1)
        segs.push({ start: { x: a.x, y: a.y }, end: { x: b.x, y: b.y } })
      }
      if (e.closed && n > 2) {
        const a = e.getPoint2dAt(n - 1)
        const b = e.getPoint2dAt(0)
        segs.push({ start: { x: a.x, y: a.y }, end: { x: b.x, y: b.y } })
      }
    }
  }
  return segs
}

export function makeTrimLineCommand(
  db: AcDbDatabase,
  line: AcDbLine,
  pickPoint: Point2D
): UndoableCommand | null {
  const beforeStart = { x: line.startPoint.x, y: line.startPoint.y, z: line.startPoint.z }
  const beforeEnd = { x: line.endPoint.x, y: line.endPoint.y, z: line.endPoint.z }
  const cutters = collectLineSegmentsExcluding(db, line.objectId)
  const trimmed = computeTrimmedLine({ start: beforeStart, end: beforeEnd }, pickPoint, cutters)
  if (!trimmed) return null

  const afterStart = { x: trimmed.start.x, y: trimmed.start.y, z: beforeStart.z }
  const afterEnd = { x: trimmed.end.x, y: trimmed.end.y, z: beforeEnd.z }

  return {
    label: 'Trim LINE',
    execute() {
      line.startPoint = afterStart
      line.endPoint = afterEnd
      notifyModified(db, line)
    },
    undo() {
      line.startPoint = beforeStart
      line.endPoint = beforeEnd
      notifyModified(db, line)
    }
  }
}

export function makeExtendLineCommand(
  db: AcDbDatabase,
  line: AcDbLine,
  pickPoint: Point2D
): UndoableCommand | null {
  const beforeStart = { x: line.startPoint.x, y: line.startPoint.y, z: line.startPoint.z }
  const beforeEnd = { x: line.endPoint.x, y: line.endPoint.y, z: line.endPoint.z }
  const boundaries = collectLineSegmentsExcluding(db, line.objectId)
  const extended = computeExtendedLine({ start: beforeStart, end: beforeEnd }, pickPoint, boundaries)
  if (!extended) return null

  const afterStart = { x: extended.start.x, y: extended.start.y, z: beforeStart.z }
  const afterEnd = { x: extended.end.x, y: extended.end.y, z: beforeEnd.z }

  return {
    label: 'Extend LINE',
    execute() {
      line.startPoint = afterStart
      line.endPoint = afterEnd
      notifyModified(db, line)
    },
    undo() {
      line.startPoint = beforeStart
      line.endPoint = beforeEnd
      notifyModified(db, line)
    }
  }
}

export function getEntityEditableFields(entity: AcDbEntity): EntityEditableFields {
  const c = entity.color
  const fields: EntityEditableFields = {
    objectId: entity.objectId,
    type: entity.dxfTypeName || entity.type || 'UNKNOWN',
    layer: entity.layer || '0',
    colorIndex: c?.isByLayer ? null : (c?.colorIndex ?? null),
    lineType: entity.lineType || 'ByLayer',
    lineWeight: Number(entity.lineWeight ?? -1)
  }

  if (entity instanceof AcDbLine) {
    fields.startX = Number(entity.startPoint.x.toFixed(4))
    fields.startY = Number(entity.startPoint.y.toFixed(4))
    fields.endX = Number(entity.endPoint.x.toFixed(4))
    fields.endY = Number(entity.endPoint.y.toFixed(4))
  } else if (entity instanceof AcDbCircle) {
    fields.centerX = Number(entity.center.x.toFixed(4))
    fields.centerY = Number(entity.center.y.toFixed(4))
    fields.radius = Number(entity.radius.toFixed(4))
  } else if (entity instanceof AcDbArc) {
    fields.centerX = Number(entity.center.x.toFixed(4))
    fields.centerY = Number(entity.center.y.toFixed(4))
    fields.radius = Number(entity.radius.toFixed(4))
    fields.startAngleDeg = Number(((entity.startAngle * 180) / Math.PI).toFixed(2))
    fields.endAngleDeg = Number(((entity.endAngle * 180) / Math.PI).toFixed(2))
  } else if (entity instanceof AcDbText) {
    fields.textContent = entity.textString
    fields.textHeight = Number(entity.height.toFixed(4))
    fields.textStyle = entity.styleName || 'Standard'
    fields.posX = Number(entity.position.x.toFixed(4))
    fields.posY = Number(entity.position.y.toFixed(4))
  } else if (entity instanceof AcDbMText) {
    fields.textContent = entity.contents
    fields.textHeight = Number(entity.height.toFixed(4))
    fields.textStyle = entity.styleName || 'Standard'
    fields.posX = Number(entity.location.x.toFixed(4))
    fields.posY = Number(entity.location.y.toFixed(4))
  } else if (entity instanceof AcDbDimension) {
    const eff = getEffectiveDimensionScales(entity)
    fields.arrowSize = Number(eff.arrowSize.toFixed(4))
    fields.dimTextHeight = Number(eff.dimTextHeight.toFixed(4))
    fields.dimScale = Number(eff.dimScale.toFixed(4))
    fields.dimTextOverride = entity.dimensionText ?? ''
  } else if (entity instanceof AcDbLeader) {
    const eff = getEffectiveLeaderScales(entity)
    fields.arrowSize = Number(eff.arrowSize.toFixed(4))
    fields.dimScale = Number(eff.dimScale.toFixed(4))
    fields.dimTextHeight = Number(eff.dimTextHeight.toFixed(4))
  } else if (entity instanceof AcDbMLeader) {
    fields.isArrowOnly = entity.contentType === AcDbMLeaderContentType.NoneContent
    fields.textContent = entity.contents || ''
    fields.textHeight = Number((entity.textHeight || 0).toFixed(4))
    fields.textStyle = entity.textStyleName || 'Standard'
    fields.arrowSize = Number((entity.arrowheadSize ?? (entity.textHeight * 0.85 || 2.5)).toFixed(4))
    if (!fields.isArrowOnly) {
      fields.doglegLength = Number((entity.doglegLength || 0).toFixed(4))
    }
  } else if (entity instanceof AcDbHatch) {
    fields.hatchPattern = entity.isSolidFill ? 'SOLID' : (entity.patternName || 'ANSI31')
    fields.hatchScale = Number((entity.patternScale || 1).toFixed(4))
    fields.hatchAngleDeg = Number((((entity.patternAngle || 0) * 180) / Math.PI).toFixed(2))
  }

  return fields
}

const DIMSTYLE_CODE_DIMSCALE = 40
const DIMSTYLE_CODE_DIMASZ = 41
const DIMSTYLE_CODE_DIMTIH = 73
const DIMSTYLE_CODE_DIMTOH = 74
const DIMSTYLE_CODE_DIMTAD = 77
const DIMSTYLE_CODE_DIMZIN = 78
const DIMSTYLE_CODE_DIMTXT = 140
const DIMSTYLE_CODE_DIMDEC = 271

/**
 * Ensures the requested text style exists in `db.tables.textStyleTable`,
 * mapping standard names (`SIMPLEX`, `ROMANC`, `COMPLEX`, `Times New Roman`, `S3`, etc.)
 * to matching font entries resolved locally via `public/cad-data/fonts.json`.
 */
export function ensureTextStyleExists(db: AcDbDatabase, requestedStyle: string): string {
  const clean = requestedStyle.trim()
  if (!clean) return 'Standard'
  const exact = db.tables.textStyleTable.getAt(clean)
  if (exact) return exact.name

  const upper = clean.toUpperCase()
  for (const rec of db.tables.textStyleTable.newIterator()) {
    if (rec.name.toUpperCase() === upper) return rec.name
  }

  try {
    const rec = new AcDbTextStyleTableRecord({
      name: clean,
      font: clean.toLowerCase()
    })
    db.tables.textStyleTable.add(rec)
    return rec.name
  } catch {
    return 'Standard'
  }
}

/**
 * Applies default CAD Lite dimension formatting to a newly created dimension:
 * - `DIMTAD = 1` (text placed OVER / above the dimension line)
 * - `DIMTIH = 0`, `DIMTOH = 0` (text aligned parallel with the dimension line)
 * - `DIMDEC = 2` (max 2 decimal places)
 * - `DIMZIN = 8` (suppress trailing zeroes, so `1000` has no decimals and `1000.50` -> `1000.5`)
 */
export function applyDefaultDimPrecision(dim: AcDbDimension): void {
  const drop = new Set([
    DIMSTYLE_CODE_DIMDEC,
    DIMSTYLE_CODE_DIMZIN,
    DIMSTYLE_CODE_DIMTAD,
    DIMSTYLE_CODE_DIMTIH,
    DIMSTYLE_CODE_DIMTOH
  ])
  const existing = acdbReadDimStyleOverrides(dim).filter((o) => !drop.has(o.code))
  existing.push(
    { code: DIMSTYLE_CODE_DIMDEC, value: 2 },
    { code: DIMSTYLE_CODE_DIMZIN, value: 8 },
    { code: DIMSTYLE_CODE_DIMTAD, value: 1 },
    { code: DIMSTYLE_CODE_DIMTIH, value: 0 },
    { code: DIMSTYLE_CODE_DIMTOH, value: 0 }
  )
  acdbWriteDimStyleOverrides(dim, existing)
}

function getEffectiveDimensionScales(dim: AcDbDimension): {
  dimScale: number
  arrowSize: number
  dimTextHeight: number
} {
  const overrides = acdbReadDimStyleOverrides(dim)
  const findNum = (code: number): number | undefined => {
    const hit = overrides.find((o) => o.code === code)
    return typeof hit?.value === 'number' && Number.isFinite(hit.value) ? hit.value : undefined
  }
  const style = dim.dimensionStyle
  return {
    dimScale: findNum(DIMSTYLE_CODE_DIMSCALE) ?? style?.dimscale ?? 1,
    arrowSize: findNum(DIMSTYLE_CODE_DIMASZ) ?? style?.dimasz ?? 2.5,
    dimTextHeight: findNum(DIMSTYLE_CODE_DIMTXT) ?? style?.dimtxt ?? 2.5
  }
}

function setDimensionStyleOverrideValues(
  dim: AcDbDimension,
  updates: { dimScale?: number; arrowSize?: number; dimTextHeight?: number }
): void {
  const existing = acdbReadDimStyleOverrides(dim).filter(
    (o) =>
      !(updates.dimScale !== undefined && o.code === DIMSTYLE_CODE_DIMSCALE) &&
      !(updates.arrowSize !== undefined && o.code === DIMSTYLE_CODE_DIMASZ) &&
      !(updates.dimTextHeight !== undefined && o.code === DIMSTYLE_CODE_DIMTXT)
  )
  if (updates.dimScale !== undefined && Number.isFinite(updates.dimScale) && updates.dimScale > 1e-4) {
    existing.push({ code: DIMSTYLE_CODE_DIMSCALE, value: updates.dimScale })
  }
  if (updates.arrowSize !== undefined && Number.isFinite(updates.arrowSize) && updates.arrowSize > 1e-4) {
    existing.push({ code: DIMSTYLE_CODE_DIMASZ, value: updates.arrowSize })
  }
  if (
    updates.dimTextHeight !== undefined &&
    Number.isFinite(updates.dimTextHeight) &&
    updates.dimTextHeight > 1e-4
  ) {
    existing.push({ code: DIMSTYLE_CODE_DIMTXT, value: updates.dimTextHeight })
  }
  acdbWriteDimStyleOverrides(dim, existing)
}

function getEffectiveLeaderScales(leader: AcDbLeader): {
  dimScale: number
  arrowSize: number
  dimTextHeight: number
} {
  const overrides = acdbReadDimStyleOverrides(leader)
  const findNum = (code: number): number | undefined => {
    const hit = overrides.find((o) => o.code === code)
    return typeof hit?.value === 'number' && Number.isFinite(hit.value) ? hit.value : undefined
  }
  const db = (leader as unknown as { database?: AcDbDatabase }).database
  const styleName = leader.dimensionStyle?.trim()
  const style = db && styleName ? db.tables.dimStyleTable.getAt(styleName) : undefined
  return {
    dimScale: findNum(DIMSTYLE_CODE_DIMSCALE) ?? style?.dimscale ?? 1,
    arrowSize: findNum(DIMSTYLE_CODE_DIMASZ) ?? style?.dimasz ?? 2.5,
    dimTextHeight: findNum(DIMSTYLE_CODE_DIMTXT) ?? leader.textHeight ?? style?.dimtxt ?? 2.5
  }
}

function setLeaderStyleOverrideValues(
  leader: AcDbLeader,
  updates: { dimScale?: number; arrowSize?: number; dimTextHeight?: number }
): void {
  const existing = acdbReadDimStyleOverrides(leader).filter(
    (o) =>
      !(updates.dimScale !== undefined && o.code === DIMSTYLE_CODE_DIMSCALE) &&
      !(updates.arrowSize !== undefined && o.code === DIMSTYLE_CODE_DIMASZ) &&
      !(updates.dimTextHeight !== undefined && o.code === DIMSTYLE_CODE_DIMTXT)
  )
  if (updates.dimScale !== undefined && Number.isFinite(updates.dimScale) && updates.dimScale > 1e-4) {
    existing.push({ code: DIMSTYLE_CODE_DIMSCALE, value: updates.dimScale })
  }
  if (updates.arrowSize !== undefined && Number.isFinite(updates.arrowSize) && updates.arrowSize > 1e-4) {
    existing.push({ code: DIMSTYLE_CODE_DIMASZ, value: updates.arrowSize })
  }
  if (
    updates.dimTextHeight !== undefined &&
    Number.isFinite(updates.dimTextHeight) &&
    updates.dimTextHeight > 1e-4
  ) {
    existing.push({ code: DIMSTYLE_CODE_DIMTXT, value: updates.dimTextHeight })
    leader.textHeight = updates.dimTextHeight
  }
  acdbWriteDimStyleOverrides(leader, existing)
  ;(leader as unknown as { onXDataChanged?: () => void }).onXDataChanged?.()
}

function applyMLeaderDoglegLength(entity: AcDbMLeader, newLen: number): void {
  if (!Number.isFinite(newLen) || newLen < 0) return
  const oldLen = entity.doglegLength || 0
  const delta = newLen - oldLen
  entity.doglegLength = newLen
  entity.propertyOverrideFlag =
    (entity.propertyOverrideFlag ?? 0) | AcDbMLeaderPropertyOverrideFlag.DoglegLength
  const leaderCount = entity.numberOfLeaders ?? entity.leaders?.length ?? 0
  for (let i = 0; i < leaderCount; i++) {
    try {
      entity.setDoglegLength(i, newLen)
    } catch {
      // ignore invalid leader index
    }
  }
  if (entity.contentType === AcDbMLeaderContentType.MTextContent && entity.textLocation && Math.abs(delta) > 1e-6) {
    const dir = entity.doglegVector ?? { x: 1, y: 0, z: 0 }
    const norm = Math.hypot(dir.x, dir.y) || 1
    entity.textLocation = {
      x: entity.textLocation.x + (dir.x / norm) * delta,
      y: entity.textLocation.y + (dir.y / norm) * delta,
      z: entity.textLocation.z
    }
  }
}

export function isArrowOrLeaderEntity(entity: AcDbEntity): boolean {
  return (
    entity instanceof AcDbMLeader ||
    entity instanceof AcDbLeader ||
    entity instanceof AcDbDimension
  )
}

export function makePropertyEditCommand(
  db: AcDbDatabase,
  entity: AcDbEntity,
  patch: EntityPropertyPatch
): UndoableCommand {
  const before = getEntityEditableFields(entity)

  const apply = (vals: EntityPropertyPatch) => {
    if (vals.layer !== undefined) entity.layer = vals.layer
    if (vals.colorIndex !== undefined) {
      const col = new AcCmColor()
      if (vals.colorIndex === null) {
        col.colorIndex = 256 // ByLayer
      } else {
        col.colorIndex = vals.colorIndex
      }
      entity.color = col
    }
    if (vals.lineType !== undefined) entity.lineType = vals.lineType
    if (vals.lineWeight !== undefined) entity.lineWeight = vals.lineWeight as typeof entity.lineWeight

    if (entity instanceof AcDbLine) {
      if (vals.startX !== undefined || vals.startY !== undefined) {
        entity.startPoint = {
          x: vals.startX ?? entity.startPoint.x,
          y: vals.startY ?? entity.startPoint.y,
          z: entity.startPoint.z
        }
      }
      if (vals.endX !== undefined || vals.endY !== undefined) {
        entity.endPoint = {
          x: vals.endX ?? entity.endPoint.x,
          y: vals.endY ?? entity.endPoint.y,
          z: entity.endPoint.z
        }
      }
    } else if (entity instanceof AcDbCircle) {
      if (vals.centerX !== undefined || vals.centerY !== undefined) {
        entity.center = {
          x: vals.centerX ?? entity.center.x,
          y: vals.centerY ?? entity.center.y,
          z: entity.center.z
        }
      }
      if (vals.radius !== undefined && vals.radius > 1e-6) {
        entity.radius = vals.radius
      }
    } else if (entity instanceof AcDbArc) {
      if (vals.centerX !== undefined || vals.centerY !== undefined) {
        entity.center = {
          x: vals.centerX ?? entity.center.x,
          y: vals.centerY ?? entity.center.y,
          z: entity.center.z
        }
      }
      if (vals.radius !== undefined && vals.radius > 1e-6) entity.radius = vals.radius
      if (vals.startAngleDeg !== undefined) entity.startAngle = (vals.startAngleDeg * Math.PI) / 180
      if (vals.endAngleDeg !== undefined) entity.endAngle = (vals.endAngleDeg * Math.PI) / 180
    } else if (entity instanceof AcDbText) {
      if (vals.textContent !== undefined) entity.textString = vals.textContent
      if (vals.textHeight !== undefined && vals.textHeight > 1e-3) entity.height = vals.textHeight
      if (vals.textStyle !== undefined && vals.textStyle.trim()) {
        entity.styleName = ensureTextStyleExists(db, vals.textStyle)
      }
      if (vals.posX !== undefined || vals.posY !== undefined) {
        entity.position = new AcGePoint3d(
          vals.posX ?? entity.position.x,
          vals.posY ?? entity.position.y,
          entity.position.z
        )
      }
    } else if (entity instanceof AcDbMText) {
      if (vals.textContent !== undefined) entity.contents = vals.textContent
      if (vals.textHeight !== undefined && vals.textHeight > 1e-3) entity.height = vals.textHeight
      if (vals.textStyle !== undefined && vals.textStyle.trim()) {
        entity.styleName = ensureTextStyleExists(db, vals.textStyle)
      }
      if (vals.posX !== undefined || vals.posY !== undefined) {
        entity.location = {
          x: vals.posX ?? entity.location.x,
          y: vals.posY ?? entity.location.y,
          z: entity.location.z
        }
      }
    } else if (entity instanceof AcDbDimension) {
      const styleChanged =
        vals.arrowSize !== undefined || vals.dimTextHeight !== undefined || vals.dimScale !== undefined
      if (styleChanged) {
        setDimensionStyleOverrideValues(entity, {
          arrowSize: vals.arrowSize,
          dimTextHeight: vals.dimTextHeight,
          dimScale: vals.dimScale
        })
      }
      if (vals.dimTextOverride !== undefined) {
        entity.dimensionText = vals.dimTextOverride.trim() ? vals.dimTextOverride : null
      }
      finalizeDimensionAfterAppend(entity)
    } else if (entity instanceof AcDbLeader) {
      if (
        vals.arrowSize !== undefined ||
        vals.dimTextHeight !== undefined ||
        vals.dimScale !== undefined
      ) {
        setLeaderStyleOverrideValues(entity, {
          arrowSize: vals.arrowSize,
          dimTextHeight: vals.dimTextHeight,
          dimScale: vals.dimScale
        })
      }
    } else if (entity instanceof AcDbMLeader) {
      if (vals.textContent !== undefined) entity.contents = vals.textContent
      if (vals.textHeight !== undefined && vals.textHeight > 1e-3) entity.textHeight = vals.textHeight
      if (vals.textStyle !== undefined && vals.textStyle.trim()) {
        entity.textStyleName = ensureTextStyleExists(db, vals.textStyle)
      }
      if (vals.arrowSize !== undefined && vals.arrowSize > 1e-3) entity.arrowheadSize = vals.arrowSize
      if (vals.doglegLength !== undefined && vals.doglegLength >= 0) {
        applyMLeaderDoglegLength(entity, vals.doglegLength)
      }
    } else if (entity instanceof AcDbHatch) {
      if (vals.hatchPattern !== undefined && vals.hatchPattern.trim()) {
        const pat = vals.hatchPattern.trim().toUpperCase()
        entity.patternType = AcDbHatchPatternType.Predefined
        entity.patternName = pat
        entity.isSolidFill = pat === 'SOLID'
      }
      if (vals.hatchScale !== undefined && Number.isFinite(vals.hatchScale) && vals.hatchScale > 1e-4) {
        entity.patternScale = vals.hatchScale
      }
      if (vals.hatchAngleDeg !== undefined && Number.isFinite(vals.hatchAngleDeg)) {
        entity.patternAngle = (vals.hatchAngleDeg * Math.PI) / 180
      }
    }
    notifyModified(db, entity)
  }

  return {
    label: `Edit ${before.type} properties`,
    execute() {
      apply(patch)
    },
    undo() {
      apply(before)
    }
  }
}

/**
 * Extracts lightweight world-space geometry for live dotted ghost previews
 * during MOVE, COPY, ROTATE, MIRROR, and Drag-Move operations.
 */
export function extractPreviewShapesFromEntity(entity: AcDbEntity): PreviewShape[] {
  if (entity instanceof AcDbLine) {
    return [
      {
        kind: 'line',
        points: [
          { x: entity.startPoint.x, y: entity.startPoint.y },
          { x: entity.endPoint.x, y: entity.endPoint.y }
        ],
        dashed: true
      }
    ]
  }

  if (entity instanceof AcDbPolyline) {
    const pts: Point2D[] = []
    for (let i = 0; i < entity.numberOfVertices; i++) {
      const p = entity.getPoint2dAt(i)
      pts.push({ x: p.x, y: p.y })
    }
    if (pts.length >= 2) {
      return [{ kind: 'polyline', points: pts, closed: entity.closed, dashed: true }]
    }
    return []
  }

  if (entity instanceof AcDbCircle) {
    return [
      {
        kind: 'circle',
        center: { x: entity.center.x, y: entity.center.y },
        radius: entity.radius,
        dashed: true
      }
    ]
  }

  if (entity instanceof AcDbArc) {
    return [
      {
        kind: 'arc',
        center: { x: entity.center.x, y: entity.center.y },
        radius: entity.radius,
        startAngleRad: entity.startAngle,
        endAngleRad: entity.endAngle,
        dashed: true
      }
    ]
  }

  if (entity instanceof AcDbHatch) {
    return extractHatchLoopPolylines(entity.loops).map((pts) => ({
      kind: 'polyline',
      points: pts,
      closed: true,
      dashed: true
    }))
  }

  // Bounding-box ghost fallback for TEXT, MTEXT, INSERT, DIMENSION, HATCH, etc.
  try {
    const box = entity.geometricExtents
    if (box && !box.isEmpty()) {
      return [
        {
          kind: 'polyline',
          closed: true,
          points: [
            { x: box.min.x, y: box.min.y },
            { x: box.max.x, y: box.min.y },
            { x: box.max.x, y: box.max.y },
            { x: box.min.x, y: box.max.y }
          ],
          dashed: true
        }
      ]
    }
  } catch {
    // ignore uncomputable extents
  }
  return []
}

const STANDARD_LINETYPE_DEFS: Record<
  string,
  { description: string; totalPatternLength: number; pattern: Array<{ elementLength: number; elementTypeFlag: number }> }
> = {
  CONTINUOUS: { description: 'Solid line', totalPatternLength: 0, pattern: [] },
  DASHED: {
    description: 'Dashed __ __ __',
    totalPatternLength: 19.05,
    pattern: [
      { elementLength: 12.7, elementTypeFlag: 0 },
      { elementLength: -6.35, elementTypeFlag: 0 }
    ]
  },
  DASHDOT: {
    description: 'Dash dot __ . __ .',
    totalPatternLength: 25.4,
    pattern: [
      { elementLength: 12.7, elementTypeFlag: 0 },
      { elementLength: -6.35, elementTypeFlag: 0 },
      { elementLength: 0, elementTypeFlag: 0 },
      { elementLength: -6.35, elementTypeFlag: 0 }
    ]
  },
  CENTER: {
    description: 'Center ____ _ ____ _',
    totalPatternLength: 50.8,
    pattern: [
      { elementLength: 31.75, elementTypeFlag: 0 },
      { elementLength: -6.35, elementTypeFlag: 0 },
      { elementLength: 6.35, elementTypeFlag: 0 },
      { elementLength: -6.35, elementTypeFlag: 0 }
    ]
  },
  HIDDEN: {
    description: 'Hidden _ _ _ _',
    totalPatternLength: 9.525,
    pattern: [
      { elementLength: 6.35, elementTypeFlag: 0 },
      { elementLength: -3.175, elementTypeFlag: 0 }
    ]
  },
  DOT: {
    description: 'Dot . . . . . .',
    totalPatternLength: 6.35,
    pattern: [
      { elementLength: 0, elementTypeFlag: 0 },
      { elementLength: -6.35, elementTypeFlag: 0 }
    ]
  },
  PHANTOM: {
    description: 'Phantom ______ _ _',
    totalPatternLength: 63.5,
    pattern: [
      { elementLength: 31.75, elementTypeFlag: 0 },
      { elementLength: -6.35, elementTypeFlag: 0 },
      { elementLength: 6.35, elementTypeFlag: 0 },
      { elementLength: -6.35, elementTypeFlag: 0 },
      { elementLength: 6.35, elementTypeFlag: 0 },
      { elementLength: -6.35, elementTypeFlag: 0 }
    ]
  }
}

/**
 * Ensures the requested linetype record exists in `db.tables.linetypeTable`,
 * adding standard CAD dash patterns if absent.
 */
export function ensureLinetypeExists(db: AcDbDatabase, requestedName: string): string {
  const clean = requestedName.trim()
  if (!clean) return 'Continuous'
  const existing = db.tables.linetypeTable.getAt(clean)
  if (existing) return existing.name

  const upper = clean.toUpperCase()
  for (const rec of db.tables.linetypeTable.newIterator()) {
    if (rec.name.toUpperCase() === upper) return rec.name
  }

  const def = STANDARD_LINETYPE_DEFS[upper]
  if (def) {
    try {
      const record = new AcDbLinetypeTableRecord({
        name: upper === 'CONTINUOUS' ? 'Continuous' : upper,
        description: def.description,
        totalPatternLength: def.totalPatternLength,
        pattern: def.pattern
      })
      db.tables.linetypeTable.add(record)
      return record.name
    } catch {
      // fall through
    }
  }
  return clean
}

/**
 * Creates a reversible Undo/Redo command that fillets two `AcDbLine` entities
 * with radius `radius` (0 = sharp corner; >0 = trims/extends + inserts tangent `AcDbArc`).
 */
export function makeFilletLinesCommand(
  db: AcDbDatabase,
  lineA: AcDbLine,
  pickA: Point2D,
  lineB: AcDbLine,
  pickB: Point2D,
  radius: number,
  space?: AcDbBlockTableRecord
): { ok: boolean; reason?: string; command?: UndoableCommand; createdArc?: AcDbArc | null } {
  const result = computeFilletLines(
    {
      start: { x: lineA.startPoint.x, y: lineA.startPoint.y },
      end: { x: lineA.endPoint.x, y: lineA.endPoint.y }
    },
    pickA,
    {
      start: { x: lineB.startPoint.x, y: lineB.startPoint.y },
      end: { x: lineB.endPoint.x, y: lineB.endPoint.y }
    },
    pickB,
    radius
  )

  if (!result.ok || !result.lineA || !result.lineB) {
    return { ok: false, reason: result.reason ?? 'Could not compute fillet.' }
  }

  const targetSpace = space ?? db.tables.blockTable.modelSpace
  const oldAStart = lineA.startPoint.clone()
  const oldAEnd = lineA.endPoint.clone()
  const oldBStart = lineB.startPoint.clone()
  const oldBEnd = lineB.endPoint.clone()

  const newAStart = new AcGePoint3d(result.lineA.start.x, result.lineA.start.y, oldAStart.z)
  const newAEnd = new AcGePoint3d(result.lineA.end.x, result.lineA.end.y, oldAEnd.z)
  const newBStart = new AcGePoint3d(result.lineB.start.x, result.lineB.start.y, oldBStart.z)
  const newBEnd = new AcGePoint3d(result.lineB.end.x, result.lineB.end.y, oldBEnd.z)

  const createdArc = result.arc
    ? createArcEntity(
        result.arc.center,
        result.arc.radius,
        result.arc.startAngleRad,
        result.arc.endAngleRad,
        lineA.layer || '0'
      )
    : null

  const command: UndoableCommand = {
    label: createdArc ? `Fillet (R = ${radius})` : 'Fillet (sharp corner)',
    execute() {
      lineA.startPoint = newAStart.clone()
      lineA.endPoint = newAEnd.clone()
      lineB.startPoint = newBStart.clone()
      lineB.endPoint = newBEnd.clone()
      notifyModified(db, lineA)
      notifyModified(db, lineB)
      if (createdArc) {
        targetSpace.appendEntity(createdArc)
      }
    },
    undo() {
      lineA.startPoint = oldAStart.clone()
      lineA.endPoint = oldAEnd.clone()
      lineB.startPoint = oldBStart.clone()
      lineB.endPoint = oldBEnd.clone()
      notifyModified(db, lineA)
      notifyModified(db, lineB)
      if (createdArc) {
        createdArc.erase()
      }
    }
  }

  return { ok: true, command, createdArc }
}

/**
 * Resolves a readable dimension style name without altering existing drawing dimstyles.
 * When existing text height is too small for the measured span, creates/updates a dedicated
 * `CADLITE_DIM` style scaled proportionally to the feature size.
 */
export function resolveDimStyleForSpan(db: AcDbDatabase, referenceSpan: number): string {
  const safeSpan = Math.max(1, Math.abs(referenceSpan))
  const activeStyle = db.tables.dimStyleTable.getAt('Standard')
  const existingHeight = (activeStyle?.dimtxt ?? 2.5) * Math.max(1, activeStyle?.dimscale ?? 1)

  if (activeStyle && existingHeight >= safeSpan / 120 && existingHeight <= safeSpan / 2) {
    return activeStyle.name
  }

  const targetTextHeight = Math.max(2.5, Math.min(2500, Math.round((safeSpan / 22) * 10) / 10))
  const name = 'CADLITE_DIM'
  let rec = db.tables.dimStyleTable.getAt(name)
  if (!rec) {
    rec = new AcDbDimStyleTableRecord({ name })
    rec.dimtxt = targetTextHeight
    rec.dimasz = targetTextHeight * 0.85
    rec.dimexo = targetTextHeight * 0.35
    rec.dimexe = targetTextHeight * 0.45
    rec.dimgap = targetTextHeight * 0.25
    rec.dimdec = 2
    rec.dimzin = 8
    rec.dimtad = 1
    rec.dimtih = 0
    rec.dimtoh = 0
    rec.dimscale = 1
    try {
      db.tables.dimStyleTable.add(rec)
    } catch {
      return activeStyle?.name ?? 'Standard'
    }
  } else {
    // Keep existing CADLITE_DIM aligned with text-above-line & zero-suppressed 2-decimal formatting
    rec.dimdec = 2
    rec.dimzin = 8
    rec.dimtad = 1
    rec.dimtih = 0
    rec.dimtoh = 0
  }
  return rec.name
}

/**
 * Ensures the default closed-filled arrowhead block exists in `db.tables.blockTable`
 * so newly created dimensions, multileaders, and arrows render visible arrowheads.
 */
export function ensureDimArrowResources(db: AcDbDatabase): void {
  try {
    new AcDbDataGenerator(db).createArrowBlock()
  } catch {
    // non-fatal if arrow block already exists or database is detached
  }
}

function finalizeDimensionAfterAppend(dim: AcDbDimension): void {
  try {
    const db = (dim as unknown as { database?: AcDbDatabase }).database
    if (db) {
      ensureDimArrowResources(db)
    }
    ;(dim as unknown as { recomputeDimBlock?: () => string }).recomputeDimBlock?.()
    // Double-check trailing decimal zeroes are never shown when no custom text override is set
    if (db && !dim.dimensionText && dim.dimBlockId) {
      const blk = db.tables.blockTable.getAt(dim.dimBlockId)
      if (blk) {
        for (const e of blk.newIterator()) {
          if (e instanceof AcDbMText && typeof e.contents === 'string') {
            e.contents = e.contents.replace(/(\d)\.(\d*?)0+(?=(?:%%d|°|\s|$))/g, (_m, intPart, frac) =>
              frac ? `${intPart}.${frac}` : intPart
            )
          }
        }
      }
    }
  } catch {
    // non-fatal if detached or renderer computes lazily
  }
}

export function makeAppendDimensionCommand(
  db: AcDbDatabase,
  dim: AcDbDimension,
  label: string,
  space?: AcDbBlockTableRecord
): UndoableCommand {
  const targetSpace = space ?? db.tables.blockTable.modelSpace
  return {
    label,
    execute() {
      applyDefaultDimPrecision(dim)
      targetSpace.appendEntity(dim)
      finalizeDimensionAfterAppend(dim)
    },
    undo() {
      dim.erase()
    }
  }
}

export function createLinearDimensionEntity(
  db: AcDbDatabase,
  p1: Point2D,
  p2: Point2D,
  dimLinePoint: Point2D,
  orientation: 'auto' | 'H' | 'V' = 'auto',
  layer = '0'
): AcDbRotatedDimension {
  const dx = Math.abs(p2.x - p1.x)
  const dy = Math.abs(p2.y - p1.y)
  const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 }
  const isHorizontal =
    orientation === 'H'
      ? true
      : orientation === 'V'
        ? false
        : Math.abs(dimLinePoint.y - mid.y) >= Math.abs(dimLinePoint.x - mid.x) || dy < 1e-4

  const span = Math.max(dx, dy, Math.hypot(p2.x - p1.x, p2.y - p1.y))
  const dimStyle = resolveDimStyleForSpan(db, span)
  const dim = new AcDbRotatedDimension(
    new AcGePoint3d(p1.x, p1.y, 0),
    new AcGePoint3d(p2.x, p2.y, 0),
    new AcGePoint3d(dimLinePoint.x, dimLinePoint.y, 0),
    null,
    dimStyle
  )
  dim.rotation = isHorizontal ? 0 : Math.PI / 2
  dim.layer = layer
  return dim
}

export function createAlignedDimensionEntity(
  db: AcDbDatabase,
  p1: Point2D,
  p2: Point2D,
  dimLinePoint: Point2D,
  layer = '0'
): AcDbAlignedDimension {
  const span = Math.hypot(p2.x - p1.x, p2.y - p1.y)
  const dimStyle = resolveDimStyleForSpan(db, span)
  const dim = new AcDbAlignedDimension(
    new AcGePoint3d(p1.x, p1.y, 0),
    new AcGePoint3d(p2.x, p2.y, 0),
    new AcGePoint3d(dimLinePoint.x, dimLinePoint.y, 0),
    null,
    dimStyle
  )
  dim.layer = layer
  return dim
}

export function createAngularDimensionEntity(
  db: AcDbDatabase,
  center: Point2D,
  p1: Point2D,
  p2: Point2D,
  arcPoint: Point2D,
  layer = '0'
): AcDb3PointAngularDimension {
  const span = Math.max(
    Math.hypot(p1.x - center.x, p1.y - center.y),
    Math.hypot(p2.x - center.x, p2.y - center.y),
    Math.hypot(arcPoint.x - center.x, arcPoint.y - center.y)
  )
  const dimStyle = resolveDimStyleForSpan(db, span)
  const dim = new AcDb3PointAngularDimension(
    new AcGePoint3d(center.x, center.y, 0),
    new AcGePoint3d(p1.x, p1.y, 0),
    new AcGePoint3d(p2.x, p2.y, 0),
    new AcGePoint3d(arcPoint.x, arcPoint.y, 0),
    null,
    dimStyle
  )
  dim.layer = layer
  return dim
}

export function createRadialDimensionEntity(
  db: AcDbDatabase,
  curve: AcDbEntity,
  pickPoint: Point2D,
  layer = '0'
): AcDbRadialDimension | null {
  if (!(curve instanceof AcDbCircle) && !(curve instanceof AcDbArc)) return null
  const c = curve.center
  const r = curve.radius
  const dx = pickPoint.x - c.x
  const dy = pickPoint.y - c.y
  const len = Math.hypot(dx, dy)
  const ux = len > 1e-6 ? dx / len : 1
  const uy = len > 1e-6 ? dy / len : 0
  const chordPoint = new AcGePoint3d(c.x + ux * r, c.y + uy * r, c.z)
  const leaderLength = len > r ? Math.min(len - r, r * 1.5) : r * 0.25
  const dimStyle = resolveDimStyleForSpan(db, r * 2)
  const dim = new AcDbRadialDimension(
    new AcGePoint3d(c.x, c.y, c.z),
    chordPoint,
    Math.max(1, leaderLength),
    null,
    dimStyle
  )
  dim.layer = layer
  return dim
}

export function createDiametricDimensionEntity(
  db: AcDbDatabase,
  curve: AcDbEntity,
  pickPoint: Point2D,
  layer = '0'
): AcDbDiametricDimension | null {
  if (!(curve instanceof AcDbCircle) && !(curve instanceof AcDbArc)) return null
  const c = curve.center
  const r = curve.radius
  const dx = pickPoint.x - c.x
  const dy = pickPoint.y - c.y
  const len = Math.hypot(dx, dy)
  const ux = len > 1e-6 ? dx / len : 1
  const uy = len > 1e-6 ? dy / len : 0
  const chordPoint = new AcGePoint3d(c.x + ux * r, c.y + uy * r, c.z)
  const farChordPoint = new AcGePoint3d(c.x - ux * r, c.y - uy * r, c.z)
  const leaderLength = len > r ? Math.min(len - r, r * 1.5) : r * 0.25
  const dimStyle = resolveDimStyleForSpan(db, r * 2)
  const dim = new AcDbDiametricDimension(
    chordPoint,
    farChordPoint,
    Math.max(1, leaderLength),
    null,
    dimStyle
  )
  dim.layer = layer
  return dim
}

/**
 * Creates a reversible Undo/Redo command copying style properties from `source` to `target`:
 * layer, color, linetype, lineweight, plus matching text height (TEXT/MTEXT/MLEADER) and
 * dimension/arrow scale overrides (DIMENSION/MLEADER).
 */
export function makeMatchPropertiesCommand(
  db: AcDbDatabase,
  source: AcDbEntity,
  target: AcDbEntity
): UndoableCommand {
  const srcColor = source.color
  const patch: EntityPropertyPatch = {
    layer: source.layer || '0',
    colorIndex: srcColor?.isByLayer ? null : (srcColor?.colorIndex ?? null),
    lineType: source.lineType || 'ByLayer',
    lineWeight: Number(source.lineWeight ?? -1)
  }

  if (
    (source instanceof AcDbText || source instanceof AcDbMText) &&
    (target instanceof AcDbText || target instanceof AcDbMText)
  ) {
    patch.textHeight = source.height
    if (source.styleName) patch.textStyle = source.styleName
  } else if (source instanceof AcDbDimension && target instanceof AcDbDimension) {
    const eff = getEffectiveDimensionScales(source)
    patch.dimScale = eff.dimScale
    patch.arrowSize = eff.arrowSize
    patch.dimTextHeight = eff.dimTextHeight
  } else if (source instanceof AcDbMLeader && target instanceof AcDbMLeader) {
    patch.textHeight = source.textHeight
    if (source.textStyleName) patch.textStyle = source.textStyleName
    if (source.arrowheadSize !== undefined) {
      patch.arrowSize = source.arrowheadSize
    }
  }

  const cmd = makePropertyEditCommand(db, target, patch)
  return {
    label: `Match Properties → ${target.dxfTypeName || target.type}`,
    execute: cmd.execute,
    undo: cmd.undo
  }
}

/**
 * Creates a native AutoCAD-style MultiLeader (`AcDbMLeader`) annotation with
 * arrowhead, straight leader segment, horizontal dogleg landing, and MText callout.
 */
export function createMLeaderEntity(
  arrowPoint: Point2D,
  landingPoint: Point2D,
  text: string,
  textHeight?: number,
  layer = '0'
): AcDbMLeader {
  const span = Math.max(20, Math.hypot(landingPoint.x - arrowPoint.x, landingPoint.y - arrowPoint.y))
  const resolvedHeight =
    textHeight !== undefined && Number.isFinite(textHeight) && textHeight > 1e-3
      ? textHeight
      : Math.max(2.5, Math.round((span / 12) * 10) / 10)
  const dirX = landingPoint.x >= arrowPoint.x ? 1 : -1
  const doglegLen = Math.max(resolvedHeight * 1.2, span * 0.14)

  const ml = new AcDbMLeader()
  ml.layer = layer
  ml.leaderLineType = AcDbMLeaderLineType.StraightLeader
  ml.contentType = AcDbMLeaderContentType.MTextContent
  ml.doglegEnabled = true
  ml.doglegLength = doglegLen
  ml.doglegVector = { x: dirX, y: 0, z: 0 }
  ml.arrowheadSize = resolvedHeight * 0.85
  ml.textHeight = resolvedHeight
  ml.contents = text || 'NOTE'
  ml.textLocation = {
    x: landingPoint.x + dirX * (doglegLen + resolvedHeight * 0.5),
    y: landingPoint.y,
    z: 0
  }

  const leaderIdx = ml.addLeader({
    landingPoint: { x: landingPoint.x, y: landingPoint.y, z: 0 },
    lastLeaderLinePoint: { x: landingPoint.x, y: landingPoint.y, z: 0 },
    doglegVector: { x: dirX, y: 0, z: 0 },
    doglegLength: doglegLen
  })
  ml.addLeaderLine(leaderIdx, [
    new AcGePoint3d(arrowPoint.x, arrowPoint.y, 0),
    new AcGePoint3d(landingPoint.x, landingPoint.y, 0)
  ])

  return ml
}

/**
 * Creates a standalone native Arrow (`AcDbMLeader` with `NoneContent` and no dogleg).
 * Arrowhead size is editable anytime from the Properties box (`arrowheadSize`).
 */
export function createArrowEntity(
  tailPoint: Point2D,
  headPoint: Point2D,
  arrowSize?: number,
  layer = '0'
): AcDbMLeader {
  const span = Math.max(10, Math.hypot(headPoint.x - tailPoint.x, headPoint.y - tailPoint.y))
  const resolvedArrowSize =
    arrowSize !== undefined && Number.isFinite(arrowSize) && arrowSize > 1e-3
      ? arrowSize
      : Math.max(2.5, Math.round((span * 0.14) * 10) / 10)

  const ml = new AcDbMLeader()
  ml.layer = layer
  ml.leaderLineType = AcDbMLeaderLineType.StraightLeader
  ml.contentType = AcDbMLeaderContentType.NoneContent
  ml.doglegEnabled = false
  ml.doglegLength = 0
  ml.arrowheadSize = resolvedArrowSize

  const leaderIdx = ml.addLeader({
    landingPoint: { x: tailPoint.x, y: tailPoint.y, z: 0 },
    lastLeaderLinePoint: { x: tailPoint.x, y: tailPoint.y, z: 0 },
    doglegLength: 0
  })
  // MLeader draws the arrowhead at the FIRST vertex of the leader line!
  ml.addLeaderLine(leaderIdx, [
    new AcGePoint3d(headPoint.x, headPoint.y, 0),
    new AcGePoint3d(tailPoint.x, tailPoint.y, 0)
  ])
  return ml
}

/**
 * Creates a native `AcDbHatch` entity filling a closed 2D vertex loop.
 * Requires an active working database so predefined PAT line definitions load cleanly.
 */
export function createHatchFromPoints(points: Point2D[], options: HatchOptions): AcDbHatch | null {
  if (points.length < 3) return null
  const pat = (options.patternName || 'ANSI31').trim().toUpperCase()
  const scale = Number.isFinite(options.scale) && options.scale > 1e-4 ? options.scale : 10
  const hatch = new AcDbHatch()
  hatch.layer = options.layer || '0'
  hatch.patternType = AcDbHatchPatternType.Predefined
  hatch.patternName = pat
  hatch.isSolidFill = pat === 'SOLID'
  hatch.patternScale = scale
  hatch.patternAngle = ((options.angleDeg ?? 0) * Math.PI) / 180

  if (options.colorIndex !== null && Number.isFinite(options.colorIndex)) {
    const col = new AcCmColor()
    col.colorIndex = options.colorIndex
    hatch.color = col
  }

  const loop = new AcGeLoop2d()
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    loop.add(new AcGeLine2d(new AcGePoint2d(a.x, a.y), new AcGePoint2d(b.x, b.y)))
  }
  hatch.add(loop)
  return hatch
}

/**
 * Extracts a closed boundary loop from a `LWPOLYLINE`/`POLYLINE` or `CIRCLE` and builds a native `AcDbHatch`.
 */
export function createHatchFromEntity(entity: AcDbEntity, options: HatchOptions): AcDbHatch | null {
  if (entity instanceof AcDbCircle) {
    const segs = 64
    const pts: Point2D[] = []
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2
      pts.push({
        x: entity.center.x + entity.radius * Math.cos(a),
        y: entity.center.y + entity.radius * Math.sin(a)
      })
    }
    return createHatchFromPoints(pts, options)
  }

  if (entity instanceof AcDbPolyline && entity.numberOfVertices >= 3) {
    const pts: Point2D[] = []
    for (let i = 0; i < entity.numberOfVertices; i++) {
      const p = entity.getPoint2dAt(i)
      pts.push({ x: p.x, y: p.y })
    }
    return createHatchFromPoints(pts, options)
  }

  return null
}

function pointInBox2D(pt: Point2D, box: BoundingBox2D): boolean {
  const minX = Math.min(box.minX, box.maxX)
  const maxX = Math.max(box.minX, box.maxX)
  const minY = Math.min(box.minY, box.maxY)
  const maxY = Math.max(box.minY, box.maxY)
  return pt.x >= minX - 1e-6 && pt.x <= maxX + 1e-6 && pt.y >= minY - 1e-6 && pt.y <= maxY + 1e-6
}

function extractHatchLoopPolylines(loops: readonly AcGeLoop2dType[]): Point2D[][] {
  const result: Point2D[][] = []
  for (const loop of loops) {
    if (loop instanceof AcGePolyline2d) {
      const pts = loop.vertices.map((v) => ({ x: v.x, y: v.y }))
      if (pts.length >= 2) result.push(pts)
    } else if (loop instanceof AcGeLoop2d) {
      const pts: Point2D[] = []
      for (const curve of loop.curves) {
        if (curve instanceof AcGeLine2d) {
          pts.push({ x: curve.startPoint.x, y: curve.startPoint.y })
        }
      }
      if (pts.length >= 2) result.push(pts)
    }
  }
  return result
}

function transformHatchLoops(
  loops: readonly AcGeLoop2dType[],
  box: BoundingBox2D | null,
  dx: number,
  dy: number
): { loops: AcGeLoop2dType[]; changed: boolean } {
  const nextLoops: AcGeLoop2dType[] = []
  let changed = false

  const shouldMove = (pt: Point2D) => box === null || pointInBox2D(pt, box)

  for (const loop of loops) {
    if (loop instanceof AcGePolyline2d) {
      const clonedVerts = loop.vertices.map((v) => {
        const move = shouldMove(v)
        if (move) changed = true
        return {
          x: move ? v.x + dx : v.x,
          y: move ? v.y + dy : v.y,
          bulge: v.bulge
        }
      })
      const nextPl = new AcGePolyline2d(clonedVerts, loop.closed)
      nextLoops.push(nextPl)
    } else if (loop instanceof AcGeLoop2d) {
      const nextLoop = new AcGeLoop2d()
      for (const curve of loop.curves) {
        if (curve instanceof AcGeLine2d) {
          const s = curve.startPoint
          const e = curve.endPoint
          const ms = shouldMove(s)
          const me = shouldMove(e)
          if (ms || me) changed = true
          nextLoop.add(
            new AcGeLine2d(
              new AcGePoint2d(ms ? s.x + dx : s.x, ms ? s.y + dy : s.y),
              new AcGePoint2d(me ? e.x + dx : e.x, me ? e.y + dy : e.y)
            )
          )
        } else {
          // Preserve non-line curve edges cleanly (clone via transform if all points in box)
          const clone = typeof (curve as { clone?: () => typeof curve }).clone === 'function'
            ? (curve as { clone: () => typeof curve }).clone()
            : curve
          nextLoop.add(clone)
        }
      }
      nextLoops.push(nextLoop)
    } else {
      nextLoops.push(loop)
    }
  }

  return { loops: nextLoops, changed }
}

/**
 * Returns live preview outlines for entities that will be stretched by `box`.
 */
export function collectStretchPreviewShapes(
  db: AcDbDatabase,
  box: BoundingBox2D,
  space?: AcDbBlockTableRecord
): PreviewShape[] {
  const targetSpace = space ?? db.tables.blockTable.modelSpace
  const shapes: PreviewShape[] = []
  for (const entity of targetSpace.newIterator()) {
    if (entity instanceof AcDbLine) {
      if (pointInBox2D(entity.startPoint, box) || pointInBox2D(entity.endPoint, box)) {
        shapes.push(...extractPreviewShapesFromEntity(entity))
      }
    } else if (entity instanceof AcDbPolyline) {
      let hit = false
      for (let i = 0; i < entity.numberOfVertices; i++) {
        if (pointInBox2D(entity.getPoint2dAt(i), box)) {
          hit = true
          break
        }
      }
      if (hit) shapes.push(...extractPreviewShapesFromEntity(entity))
    } else if (entity instanceof AcDbHatch) {
      const check = transformHatchLoops(entity.loops, box, 1, 0)
      if (check.changed) shapes.push(...extractPreviewShapesFromEntity(entity))
    } else if (entity instanceof AcDbCircle || entity instanceof AcDbArc) {
      if (pointInBox2D(entity.center, box)) shapes.push(...extractPreviewShapesFromEntity(entity))
    } else if (entity instanceof AcDbText && pointInBox2D(entity.position, box)) {
      shapes.push(...extractPreviewShapesFromEntity(entity))
    } else if (entity instanceof AcDbMText && pointInBox2D(entity.location, box)) {
      shapes.push(...extractPreviewShapesFromEntity(entity))
    }
  }
  return shapes
}

/**
 * Creates a single reversible Undo/Redo `STRETCH` command that moves all vertices,
 * control points, and **`AcDbHatch` boundary loop vertices** falling inside `box`
 * by `(dx, dy)`.
 */
export function makeStretchCommand(
  db: AcDbDatabase,
  box: BoundingBox2D,
  dx: number,
  dy: number,
  space?: AcDbBlockTableRecord
): { command: UndoableCommand; affectedEntities: AcDbEntity[]; count: number } {
  const targetSpace = space ?? db.tables.blockTable.modelSpace
  const actions: Array<{ entity: AcDbEntity; apply: () => void; revert: () => void }> = []

  for (const entity of targetSpace.newIterator()) {
    if (entity instanceof AcDbLine) {
      const ms = pointInBox2D(entity.startPoint, box)
      const me = pointInBox2D(entity.endPoint, box)
      if (!ms && !me) continue
      const oldS = entity.startPoint.clone()
      const oldE = entity.endPoint.clone()
      const newS = new AcGePoint3d(ms ? oldS.x + dx : oldS.x, ms ? oldS.y + dy : oldS.y, oldS.z)
      const newE = new AcGePoint3d(me ? oldE.x + dx : oldE.x, me ? oldE.y + dy : oldE.y, oldE.z)
      actions.push({
        entity,
        apply() {
          entity.startPoint = newS.clone()
          entity.endPoint = newE.clone()
          notifyModified(db, entity)
        },
        revert() {
          entity.startPoint = oldS.clone()
          entity.endPoint = oldE.clone()
          notifyModified(db, entity)
        }
      })
    } else if (entity instanceof AcDbPolyline) {
      const indices: number[] = []
      const beforePts: AcGePoint2d[] = []
      const afterPts: AcGePoint2d[] = []
      for (let i = 0; i < entity.numberOfVertices; i++) {
        const pt = entity.getPoint2dAt(i)
        if (pointInBox2D(pt, box)) {
          indices.push(i)
          beforePts.push(new AcGePoint2d(pt.x, pt.y))
          afterPts.push(new AcGePoint2d(pt.x + dx, pt.y + dy))
        }
      }
      if (indices.length === 0) continue
      actions.push({
        entity,
        apply() {
          indices.forEach((idx, k) => entity.setPointAt(idx, afterPts[k]))
          notifyModified(db, entity)
        },
        revert() {
          indices.forEach((idx, k) => entity.setPointAt(idx, beforePts[k]))
          notifyModified(db, entity)
        }
      })
    } else if (entity instanceof AcDbHatch) {
      const beforeSnapshot = transformHatchLoops(entity.loops, null, 0, 0).loops
      const stretched = transformHatchLoops(entity.loops, box, dx, dy)
      if (!stretched.changed) continue
      const beforeSources = entity.allPathSourceIds.map((ids) => [...ids])
      actions.push({
        entity,
        apply() {
          // Detach associative source pointers on explicit manual stretch so rebuild doesn't revert
          entity.setLoops(stretched.loops)
          notifyModified(db, entity)
        },
        revert() {
          entity.setLoops(beforeSnapshot, beforeSources)
          notifyModified(db, entity)
        }
      })
    } else if (entity instanceof AcDbCircle || entity instanceof AcDbArc) {
      if (!pointInBox2D(entity.center, box)) continue
      const oldC = entity.center.clone()
      const newC = new AcGePoint3d(oldC.x + dx, oldC.y + dy, oldC.z)
      actions.push({
        entity,
        apply() {
          entity.center = newC.clone()
          notifyModified(db, entity)
        },
        revert() {
          entity.center = oldC.clone()
          notifyModified(db, entity)
        }
      })
    } else if (entity instanceof AcDbText) {
      if (!pointInBox2D(entity.position, box)) continue
      const oldP = entity.position.clone()
      const newP = new AcGePoint3d(oldP.x + dx, oldP.y + dy, oldP.z)
      actions.push({
        entity,
        apply() {
          entity.position = newP.clone()
          notifyModified(db, entity)
        },
        revert() {
          entity.position = oldP.clone()
          notifyModified(db, entity)
        }
      })
    } else if (entity instanceof AcDbMText) {
      if (!pointInBox2D(entity.location, box)) continue
      const oldL = { x: entity.location.x, y: entity.location.y, z: entity.location.z }
      const newL = { x: oldL.x + dx, y: oldL.y + dy, z: oldL.z }
      actions.push({
        entity,
        apply() {
          entity.location = { ...newL }
          notifyModified(db, entity)
        },
        revert() {
          entity.location = { ...oldL }
          notifyModified(db, entity)
        }
      })
    } else if (entity instanceof AcDbBlockReference) {
      if (!pointInBox2D(entity.position, box)) continue
      const oldP = entity.position.clone()
      const newP = new AcGePoint3d(oldP.x + dx, oldP.y + dy, oldP.z)
      actions.push({
        entity,
        apply() {
          entity.position = newP.clone()
          notifyModified(db, entity)
        },
        revert() {
          entity.position = oldP.clone()
          notifyModified(db, entity)
        }
      })
    } else if (entity instanceof AcDbDimension) {
      const grips = entity.subGetStretchPoints()
      const indices: number[] = []
      grips.forEach((gp, idx) => {
        if (pointInBox2D(gp, box)) indices.push(idx)
      })
      if (indices.length === 0) continue
      actions.push({
        entity,
        apply() {
          entity.subMoveGripPointsAt(indices, { x: dx, y: dy, z: 0 })
          finalizeDimensionAfterAppend(entity)
          notifyModified(db, entity)
        },
        revert() {
          entity.subMoveGripPointsAt(indices, { x: -dx, y: -dy, z: 0 })
          finalizeDimensionAfterAppend(entity)
          notifyModified(db, entity)
        }
      })
    } else if (entity instanceof AcDbMLeader) {
      let moved = false
      const beforeLines: Array<{ li: number; lli: number; pts: AcGePoint3d[] }> = []
      entity.leaders.forEach((ldr, li) => {
        ldr.leaderLines.forEach((ln, lli) => {
          if (ln.vertices.some((v) => pointInBox2D(v, box))) moved = true
          beforeLines.push({ li, lli, pts: ln.vertices.map((v) => new AcGePoint3d(v.x, v.y, v.z)) })
        })
      })
      const moveText = entity.textLocation ? pointInBox2D(entity.textLocation, box) : false
      if (moveText) moved = true
      if (!moved) continue
      const oldTextLoc = entity.textLocation
        ? { x: entity.textLocation.x, y: entity.textLocation.y, z: entity.textLocation.z }
        : undefined
      actions.push({
        entity,
        apply() {
          for (const rec of beforeLines) {
            entity.setLeaderLineVertices(
              rec.li,
              rec.lli,
              rec.pts.map((p) =>
                pointInBox2D(p, box) ? new AcGePoint3d(p.x + dx, p.y + dy, p.z) : p.clone()
              )
            )
          }
          if (oldTextLoc && moveText) {
            entity.textLocation = { x: oldTextLoc.x + dx, y: oldTextLoc.y + dy, z: oldTextLoc.z }
          }
          notifyModified(db, entity)
        },
        revert() {
          for (const rec of beforeLines) {
            entity.setLeaderLineVertices(
              rec.li,
              rec.lli,
              rec.pts.map((p) => p.clone())
            )
          }
          if (oldTextLoc && moveText) {
            entity.textLocation = { ...oldTextLoc }
          }
          notifyModified(db, entity)
        }
      })
    }
  }

  return {
    affectedEntities: actions.map((a) => a.entity),
    count: actions.length,
    command: {
      label: `Stretch ${actions.length} object(s)`,
      execute() {
        for (const a of actions) a.apply()
      },
      undo() {
        for (const a of actions) a.revert()
      }
    }
  }
}

/**
 * Picks which vertex indices of a closed polygon/hatch loop should move when a user
 * grabs near `grabPoint` and drags directly:
 * - Near a corner => moves that corner vertex.
 * - Near an edge => moves BOTH endpoints of that edge (clean rectangle/hatch stretch!).
 * - Far from any edge (dead center) => moves all vertices together.
 */
export function selectDirectStretchVertexIndices(points: Point2D[], grabPoint: Point2D): number[] {
  const n = points.length
  if (n === 0) return []
  if (n === 1) return [0]

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const p of points) {
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
  }
  const span = Math.max(1, Math.hypot(maxX - minX, maxY - minY))
  const edgeTol = span * 0.25
  const cornerTol = span * 0.14

  // 1) Nearest corner
  let bestCornerIdx = 0
  let bestCornerDist = Infinity
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(grabPoint.x - points[i].x, grabPoint.y - points[i].y)
    if (d < bestCornerDist) {
      bestCornerDist = d
      bestCornerIdx = i
    }
  }

  // 2) Nearest edge (segment i -> (i+1)%n)
  let bestEdgeIdx = 0
  let bestEdgeDist = Infinity
  let bestEdgeLen = span
  for (let i = 0; i < n; i++) {
    const a = points[i]
    const b = points[(i + 1) % n]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const lenSq = dx * dx + dy * dy
    const t = lenSq > 1e-10 ? Math.max(0, Math.min(1, ((grabPoint.x - a.x) * dx + (grabPoint.y - a.y) * dy) / lenSq)) : 0
    const px = a.x + t * dx
    const py = a.y + t * dy
    const d = Math.hypot(grabPoint.x - px, grabPoint.y - py)
    if (d < bestEdgeDist) {
      bestEdgeDist = d
      bestEdgeIdx = i
      bestEdgeLen = Math.sqrt(lenSq)
    }
  }

  // If user grabbed closer to the center than to any edge, move the whole shape cleanly.
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const centerDist = Math.hypot(grabPoint.x - cx, grabPoint.y - cy)
  if (centerDist < bestEdgeDist) {
    return points.map((_, idx) => idx)
  }

  const effectiveCornerTol = Math.min(cornerTol, Math.max(1e-3, bestEdgeLen * 0.28))

  // If user grabbed right on a corner, stretch that corner
  if (bestCornerDist <= effectiveCornerTol) {
    return [bestCornerIdx]
  }
  // If user grabbed clearly near an edge (including the middle of a short edge), stretch the whole edge!
  if (bestEdgeDist <= edgeTol || bestEdgeDist <= centerDist) {
    return [bestEdgeIdx, (bestEdgeIdx + 1) % n]
  }
  return points.map((_, idx) => idx)
}

function vertexMatchesSelectedSet(pt: Point2D, selectedVerts: Point2D[]): boolean {
  return selectedVerts.some((sv) => Math.hypot(pt.x - sv.x, pt.y - sv.y) < 1e-4)
}

function stretchHatchLoopsDirect(
  loops: readonly AcGeLoop2dType[],
  grabPoint: Point2D,
  dx: number,
  dy: number
): { loops: AcGeLoop2dType[]; changed: boolean } {
  const nextLoops: AcGeLoop2dType[] = []
  let changed = false

  for (const loop of loops) {
    if (loop instanceof AcGePolyline2d) {
      const pts = loop.vertices.map((v) => ({ x: v.x, y: v.y }))
      const idxs = new Set(selectDirectStretchVertexIndices(pts, grabPoint))
      if (idxs.size > 0) changed = true
      const clonedVerts = loop.vertices.map((v, i) => ({
        x: idxs.has(i) ? v.x + dx : v.x,
        y: idxs.has(i) ? v.y + dy : v.y,
        bulge: v.bulge
      }))
      nextLoops.push(new AcGePolyline2d(clonedVerts, loop.closed))
    } else if (loop instanceof AcGeLoop2d) {
      const pts: Point2D[] = []
      for (const curve of loop.curves) {
        if (curve instanceof AcGeLine2d) pts.push({ x: curve.startPoint.x, y: curve.startPoint.y })
      }
      const idxs = selectDirectStretchVertexIndices(pts, grabPoint)
      const selectedVerts = idxs.map((i) => pts[i])
      if (selectedVerts.length > 0) changed = true
      const nextLoop = new AcGeLoop2d()
      for (const curve of loop.curves) {
        if (curve instanceof AcGeLine2d) {
          const s = curve.startPoint
          const e = curve.endPoint
          const ms = vertexMatchesSelectedSet(s, selectedVerts)
          const me = vertexMatchesSelectedSet(e, selectedVerts)
          nextLoop.add(
            new AcGeLine2d(
              new AcGePoint2d(ms ? s.x + dx : s.x, ms ? s.y + dy : s.y),
              new AcGePoint2d(me ? e.x + dx : e.x, me ? e.y + dy : e.y)
            )
          )
        } else {
          const clone =
            typeof (curve as { clone?: () => typeof curve }).clone === 'function'
              ? (curve as { clone: () => typeof curve }).clone()
              : curve
          nextLoop.add(clone)
        }
      }
      nextLoops.push(nextLoop)
    } else {
      nextLoops.push(loop)
    }
  }
  return { loops: nextLoops, changed }
}

/**
 * Generates live stretched outlines while the user drags directly in simplified `STRETCH` mode.
 */
export function collectDirectStretchPreviewShapes(
  db: AcDbDatabase,
  ids: string[],
  grabPoint: Point2D,
  dx: number,
  dy: number,
  space?: AcDbBlockTableRecord
): PreviewShape[] {
  const entities = findEntitiesByIds(db, ids, space)
  const shapes: PreviewShape[] = []

  for (const entity of entities) {
    if (entity instanceof AcDbLine) {
      const ds = Math.hypot(grabPoint.x - entity.startPoint.x, grabPoint.y - entity.startPoint.y)
      const de = Math.hypot(grabPoint.x - entity.endPoint.x, grabPoint.y - entity.endPoint.y)
      const len = Math.max(1e-6, Math.hypot(entity.endPoint.x - entity.startPoint.x, entity.endPoint.y - entity.startPoint.y))
      const moveBoth = Math.abs(ds - de) < len * 0.15
      const ms = moveBoth || ds <= de
      const me = moveBoth || de < ds
      shapes.push({
        kind: 'line',
        points: [
          { x: entity.startPoint.x + (ms ? dx : 0), y: entity.startPoint.y + (ms ? dy : 0) },
          { x: entity.endPoint.x + (me ? dx : 0), y: entity.endPoint.y + (me ? dy : 0) }
        ],
        dashed: false,
        color: '#22c55e'
      })
    } else if (entity instanceof AcDbPolyline) {
      const pts: Point2D[] = []
      for (let i = 0; i < entity.numberOfVertices; i++) {
        const p = entity.getPoint2dAt(i)
        pts.push({ x: p.x, y: p.y })
      }
      const idxs = new Set(selectDirectStretchVertexIndices(pts, grabPoint))
      shapes.push({
        kind: 'polyline',
        points: pts.map((p, i) => ({ x: p.x + (idxs.has(i) ? dx : 0), y: p.y + (idxs.has(i) ? dy : 0) })),
        closed: entity.closed,
        dashed: false,
        color: '#22c55e'
      })
    } else if (entity instanceof AcDbHatch) {
      const stretched = stretchHatchLoopsDirect(entity.loops, grabPoint, dx, dy)
      for (const pts of extractHatchLoopPolylines(stretched.loops)) {
        shapes.push({ kind: 'polyline', points: pts, closed: true, dashed: false, color: '#22c55e' })
      }
    } else {
      for (const s of extractPreviewShapesFromEntity(entity)) {
        shapes.push({
          ...s,
          points: s.points?.map((p) => ({ x: p.x + dx, y: p.y + dy })),
          center: s.center ? { x: s.center.x + dx, y: s.center.y + dy } : undefined,
          dashed: false,
          color: '#22c55e'
        })
      }
    }
  }
  return shapes
}

/**
 * Simplified direct drag-stretch: stretches the grabbed corner/edge/endpoint of every
 * selected entity (including `AcDbHatch` boundaries!) by `(dx, dy)` in one atomic Undo/Redo.
 */
export function makeDirectStretchCommand(
  db: AcDbDatabase,
  ids: string[],
  grabPoint: Point2D,
  dx: number,
  dy: number,
  space?: AcDbBlockTableRecord
): { command: UndoableCommand; affectedEntities: AcDbEntity[]; count: number } {
  const entities = findEntitiesByIds(db, ids, space)
  const actions: Array<{ entity: AcDbEntity; apply: () => void; revert: () => void }> = []

  for (const entity of entities) {
    if (entity instanceof AcDbLine) {
      const ds = Math.hypot(grabPoint.x - entity.startPoint.x, grabPoint.y - entity.startPoint.y)
      const de = Math.hypot(grabPoint.x - entity.endPoint.x, grabPoint.y - entity.endPoint.y)
      const len = Math.max(1e-6, Math.hypot(entity.endPoint.x - entity.startPoint.x, entity.endPoint.y - entity.startPoint.y))
      const moveBoth = Math.abs(ds - de) < len * 0.15
      const ms = moveBoth || ds <= de
      const me = moveBoth || de < ds
      const oldS = entity.startPoint.clone()
      const oldE = entity.endPoint.clone()
      const newS = new AcGePoint3d(oldS.x + (ms ? dx : 0), oldS.y + (ms ? dy : 0), oldS.z)
      const newE = new AcGePoint3d(oldE.x + (me ? dx : 0), oldE.y + (me ? dy : 0), oldE.z)
      actions.push({
        entity,
        apply() {
          entity.startPoint = newS.clone()
          entity.endPoint = newE.clone()
          notifyModified(db, entity)
        },
        revert() {
          entity.startPoint = oldS.clone()
          entity.endPoint = oldE.clone()
          notifyModified(db, entity)
        }
      })
    } else if (entity instanceof AcDbPolyline) {
      const pts: Point2D[] = []
      for (let i = 0; i < entity.numberOfVertices; i++) {
        const p = entity.getPoint2dAt(i)
        pts.push({ x: p.x, y: p.y })
      }
      const indices = selectDirectStretchVertexIndices(pts, grabPoint)
      if (indices.length === 0) continue
      const beforePts = indices.map((i) => new AcGePoint2d(pts[i].x, pts[i].y))
      const afterPts = indices.map((i) => new AcGePoint2d(pts[i].x + dx, pts[i].y + dy))
      actions.push({
        entity,
        apply() {
          indices.forEach((idx, k) => entity.setPointAt(idx, afterPts[k]))
          notifyModified(db, entity)
        },
        revert() {
          indices.forEach((idx, k) => entity.setPointAt(idx, beforePts[k]))
          notifyModified(db, entity)
        }
      })
    } else if (entity instanceof AcDbHatch) {
      const beforeSnapshot = transformHatchLoops(entity.loops, null, 0, 0).loops
      const beforeSources = entity.allPathSourceIds.map((list) => [...list])
      const stretched = stretchHatchLoopsDirect(entity.loops, grabPoint, dx, dy)
      if (!stretched.changed) continue
      actions.push({
        entity,
        apply() {
          entity.setLoops(stretched.loops)
          notifyModified(db, entity)
        },
        revert() {
          entity.setLoops(beforeSnapshot, beforeSources)
          notifyModified(db, entity)
        }
      })
    } else {
      // Fallback: move whole entity cleanly (Circle, Arc, Text, MText, Insert, Dimension, MLeader)
      const forward = buildTranslateMatrix(dx, dy)
      const inverse = buildTranslateMatrix(-dx, -dy)
      actions.push({
        entity,
        apply() {
          entity.transformBy(forward)
          if (entity instanceof AcDbDimension) finalizeDimensionAfterAppend(entity)
          notifyModified(db, entity)
        },
        revert() {
          entity.transformBy(inverse)
          if (entity instanceof AcDbDimension) finalizeDimensionAfterAppend(entity)
          notifyModified(db, entity)
        }
      })
    }
  }

  return {
    affectedEntities: actions.map((a) => a.entity),
    count: actions.length,
    command: {
      label: `Stretch ${actions.length} object(s)`,
      execute() {
        for (const a of actions) a.apply()
      },
      undo() {
        for (const a of actions) a.revert()
      }
    }
  }
}

/**
 * Scales arrow heads, leader landing lengths, and annotation/dimension text heights
 * across any mix of `AcDbMLeader` (ARROW/MLEADER), classic `AcDbLeader`, and `AcDbDimension`
 * entities in a single atomic Undo/Redo operation.
 */
export function makeScaleArrowsAndLeadersCommand(
  db: AcDbDatabase,
  entities: AcDbEntity[],
  factor: number
): { command: UndoableCommand; affectedEntities: AcDbEntity[]; count: number } {
  if (!Number.isFinite(factor) || factor <= 1e-4) {
    return {
      command: { label: 'Scale arrows & leaders', execute() {}, undo() {} },
      affectedEntities: [],
      count: 0
    }
  }

  const actions: Array<{ entity: AcDbEntity; apply: () => void; revert: () => void }> = []
  const roundSize = (v: number) => Math.max(0.01, Number((v * factor).toFixed(4)))

  for (const entity of entities) {
    if (entity instanceof AcDbMLeader) {
      const oldArrow = entity.arrowheadSize ?? (entity.textHeight * 0.85 || 2.5)
      const isMText = entity.contentType === AcDbMLeaderContentType.MTextContent
      const oldTextH = isMText ? (entity.textHeight || 2.5) : 0
      const oldDogleg = isMText ? (entity.doglegLength || 0) : 0
      const newArrow = roundSize(oldArrow)
      const newTextH = isMText ? roundSize(oldTextH) : 0
      const newDogleg = isMText && oldDogleg > 0 ? roundSize(oldDogleg) : 0

      actions.push({
        entity,
        apply() {
          entity.arrowheadSize = newArrow
          if (isMText) {
            entity.textHeight = newTextH
            if (oldDogleg > 0) applyMLeaderDoglegLength(entity, newDogleg)
          }
          notifyModified(db, entity)
        },
        revert() {
          entity.arrowheadSize = oldArrow
          if (isMText) {
            entity.textHeight = oldTextH
            if (oldDogleg > 0) applyMLeaderDoglegLength(entity, oldDogleg)
          }
          notifyModified(db, entity)
        }
      })
    } else if (entity instanceof AcDbLeader) {
      const before = getEffectiveLeaderScales(entity)
      const nextArrow = roundSize(before.arrowSize)
      const nextText = roundSize(before.dimTextHeight)
      actions.push({
        entity,
        apply() {
          setLeaderStyleOverrideValues(entity, {
            arrowSize: nextArrow,
            dimTextHeight: nextText
          })
          notifyModified(db, entity)
        },
        revert() {
          setLeaderStyleOverrideValues(entity, {
            arrowSize: before.arrowSize,
            dimTextHeight: before.dimTextHeight
          })
          notifyModified(db, entity)
        }
      })
    } else if (entity instanceof AcDbDimension) {
      const before = getEffectiveDimensionScales(entity)
      const nextArrow = roundSize(before.arrowSize)
      const nextText = roundSize(before.dimTextHeight)
      actions.push({
        entity,
        apply() {
          setDimensionStyleOverrideValues(entity, {
            arrowSize: nextArrow,
            dimTextHeight: nextText
          })
          finalizeDimensionAfterAppend(entity)
          notifyModified(db, entity)
        },
        revert() {
          setDimensionStyleOverrideValues(entity, {
            arrowSize: before.arrowSize,
            dimTextHeight: before.dimTextHeight
          })
          finalizeDimensionAfterAppend(entity)
          notifyModified(db, entity)
        }
      })
    }
  }

  const pct = Math.round((factor - 1) * 100)
  const sign = pct >= 0 ? `+${pct}%` : `${pct}%`
  return {
    affectedEntities: actions.map((a) => a.entity),
    count: actions.length,
    command: {
      label: `Resize ${actions.length} arrow/leader(s) (${sign})`,
      execute() {
        for (const a of actions) a.apply()
      },
      undo() {
        for (const a of actions) a.revert()
      }
    }
  }
}
