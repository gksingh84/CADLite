import { AcCmColor } from '@mlightcad/common'
import {
  AcDbArc,
  AcDbCircle,
  AcDbLine,
  AcDbMText,
  AcDbPolyline,
  AcDbText,
  AcGeMatrix3d,
  AcGePoint2d,
  AcGePoint3d,
  type AcDbDatabase,
  type AcDbEntity
} from '@mlightcad/data-model'
import type {
  EntityEditableFields,
  EntityPropertyPatch,
  Point2D,
  PreviewShape
} from '../../shared/types'
import {
  computeExtendedLine,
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

export function findEntityById(db: AcDbDatabase, objectId: string): AcDbEntity | null {
  for (const entity of db.tables.blockTable.modelSpace.newIterator()) {
    if (entity.objectId === objectId) {
      return entity
    }
  }
  return null
}

export function findEntitiesByIds(db: AcDbDatabase, ids: string[]): AcDbEntity[] {
  const idSet = new Set(ids)
  const found: AcDbEntity[] = []
  for (const entity of db.tables.blockTable.modelSpace.newIterator()) {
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
  label: string
): UndoableCommand {
  const modelSpace = db.tables.blockTable.modelSpace
  return {
    label,
    execute() {
      modelSpace.appendEntity(entity)
    },
    undo() {
      entity.erase()
    }
  }
}

export function makeEraseEntitiesCommand(
  db: AcDbDatabase,
  entities: AcDbEntity[],
  label = `Delete ${entities.length} object(s)`
): UndoableCommand {
  const modelSpace = db.tables.blockTable.modelSpace
  return {
    label,
    execute() {
      for (const e of entities) {
        e.erase()
      }
    },
    undo() {
      for (const e of entities) {
        modelSpace.appendEntity(e)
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
  label = `Copy ${copies.length} object(s)`
): UndoableCommand {
  const modelSpace = db.tables.blockTable.modelSpace
  return {
    label,
    execute() {
      for (const c of copies) {
        modelSpace.appendEntity(c)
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
    fields.posX = Number(entity.position.x.toFixed(4))
    fields.posY = Number(entity.position.y.toFixed(4))
  } else if (entity instanceof AcDbMText) {
    fields.textContent = entity.contents
    fields.textHeight = Number(entity.height.toFixed(4))
    fields.posX = Number(entity.location.x.toFixed(4))
    fields.posY = Number(entity.location.y.toFixed(4))
  }

  return fields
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
      if (vals.posX !== undefined || vals.posY !== undefined) {
        entity.location = {
          x: vals.posX ?? entity.location.x,
          y: vals.posY ?? entity.location.y,
          z: entity.location.z
        }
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
