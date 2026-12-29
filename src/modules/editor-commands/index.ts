import type { EditorCommandId, Point2D, PreviewShape } from '../../shared/types'
import { angleDegrees2D, arcFromThreePoints, distance2D } from '../geometry-operations'

export interface CommandSession {
  id: EditorCommandId
  step: number
  points: Point2D[]
  selectedIds: string[]
  numericParam?: number
  textParam?: string
  prompt: string
}

const COMMAND_ALIASES: Record<string, EditorCommandId> = {
  LINE: 'LINE',
  L: 'LINE',
  POLYLINE: 'POLYLINE',
  PL: 'POLYLINE',
  PLINE: 'POLYLINE',
  CIRCLE: 'CIRCLE',
  C: 'CIRCLE',
  ARC: 'ARC',
  A: 'ARC',
  RECTANGLE: 'RECTANGLE',
  RECT: 'RECTANGLE',
  REC: 'RECTANGLE',
  TEXT: 'TEXT',
  T: 'TEXT',
  MTEXT: 'MTEXT',
  MT: 'MTEXT',
  MOVE: 'MOVE',
  M: 'MOVE',
  COPY: 'COPY',
  CO: 'COPY',
  CP: 'COPY',
  ROTATE: 'ROTATE',
  RO: 'ROTATE',
  MIRROR: 'MIRROR',
  MI: 'MIRROR',
  SCALE: 'SCALE',
  SC: 'SCALE',
  OFFSET: 'OFFSET',
  O: 'OFFSET',
  TRIM: 'TRIM',
  TR: 'TRIM',
  EXTEND: 'EXTEND',
  EX: 'EXTEND',
  DELETE: 'DELETE',
  ERASE: 'DELETE',
  DEL: 'DELETE',
  E: 'DELETE'
}

export function resolveEditorCommandAlias(raw: string): EditorCommandId | null {
  return COMMAND_ALIASES[raw.trim().toUpperCase()] ?? null
}

export function getInitialPrompt(id: EditorCommandId, selectedCount: number): string {
  switch (id) {
    case 'LINE':
      return 'LINE: Specify first point (click or type x,y):'
    case 'POLYLINE':
      return 'POLYLINE: Specify start point (click or type x,y):'
    case 'CIRCLE':
      return 'CIRCLE: Specify center point (click or type x,y):'
    case 'ARC':
      return 'ARC: Specify start point (3-point arc):'
    case 'RECTANGLE':
      return 'RECTANGLE: Specify first corner point:'
    case 'TEXT':
      return 'TEXT: Specify insertion point:'
    case 'MTEXT':
      return 'MTEXT: Specify insertion point:'
    case 'MOVE':
      return selectedCount > 0
        ? `MOVE (${selectedCount} selected): Specify base point:`
        : 'MOVE: Select objects first, then run MOVE.'
    case 'COPY':
      return selectedCount > 0
        ? `COPY (${selectedCount} selected): Specify base point:`
        : 'COPY: Select objects first, then run COPY.'
    case 'ROTATE':
      return selectedCount > 0
        ? `ROTATE (${selectedCount} selected): Specify base point:`
        : 'ROTATE: Select objects first, then run ROTATE.'
    case 'MIRROR':
      return selectedCount > 0
        ? `MIRROR (${selectedCount} selected): Specify first point of mirror line:`
        : 'MIRROR: Select objects first, then run MIRROR.'
    case 'SCALE':
      return selectedCount > 0
        ? `SCALE (${selectedCount} selected): Specify base point:`
        : 'SCALE: Select objects first, then run SCALE.'
    case 'OFFSET':
      return 'OFFSET: Enter offset distance (e.g. 200):'
    case 'TRIM':
      return 'TRIM: Click near the segment of a LINE to trim (ESC to exit):'
    case 'EXTEND':
      return 'EXTEND: Click near the end of a LINE to extend (ESC to exit):'
    case 'DELETE':
      return selectedCount > 0
        ? `DELETE: Removing ${selectedCount} selected object(s).`
        : 'DELETE: Select objects first, then run DELETE.'
  }
}

export function buildCommandPreview(
  session: CommandSession | null,
  hoverWorld: Point2D | null
): PreviewShape[] {
  if (!session || !hoverWorld) return []
  const pts = session.points
  const shapes: PreviewShape[] = []

  switch (session.id) {
    case 'LINE':
      if (pts.length >= 1) {
        shapes.push({ kind: 'line', points: [pts[pts.length - 1], hoverWorld], dashed: true, color: '#38bdf8' })
      }
      break
    case 'POLYLINE':
      if (pts.length >= 1) {
        shapes.push({ kind: 'polyline', points: [...pts, hoverWorld], dashed: true, color: '#38bdf8' })
      }
      break
    case 'CIRCLE':
      if (pts.length === 1) {
        const r = distance2D(pts[0], hoverWorld)
        if (r > 0) shapes.push({ kind: 'circle', center: pts[0], radius: r, dashed: true, color: '#38bdf8' })
      }
      break
    case 'ARC':
      if (pts.length === 1) {
        shapes.push({ kind: 'line', points: [pts[0], hoverWorld], dashed: true, color: '#38bdf8' })
      } else if (pts.length === 2) {
        const arc = arcFromThreePoints(pts[0], pts[1], hoverWorld)
        if (arc) {
          shapes.push({ kind: 'circle', center: arc.center, radius: arc.radius, dashed: true, color: '#38bdf8' })
        }
      }
      break
    case 'RECTANGLE':
      if (pts.length === 1) {
        shapes.push({ kind: 'rect', points: [pts[0], hoverWorld], dashed: true, color: '#38bdf8' })
      }
      break
    case 'MOVE':
    case 'COPY':
    case 'ROTATE':
    case 'MIRROR':
    case 'SCALE':
      if (pts.length === 1) {
        shapes.push({
          kind: 'line',
          points: [pts[0], hoverWorld],
          dashed: true,
          color: session.id === 'MIRROR' ? '#f59e0b' : '#22c55e'
        })
      }
      break
    default:
      break
  }

  return shapes
}

export function getAngleDegFromPoints(base: Point2D, target: Point2D): number {
  return angleDegrees2D(base, target)
}

export function translatePreviewShape(shape: PreviewShape, dx: number, dy: number): PreviewShape {
  return {
    ...shape,
    points: shape.points?.map((p) => ({ x: p.x + dx, y: p.y + dy })),
    center: shape.center ? { x: shape.center.x + dx, y: shape.center.y + dy } : undefined
  }
}

export function rotatePointAround(pt: Point2D, center: Point2D, angleRad: number): Point2D {
  const cos = Math.cos(angleRad)
  const sin = Math.sin(angleRad)
  const rx = pt.x - center.x
  const ry = pt.y - center.y
  return {
    x: center.x + rx * cos - ry * sin,
    y: center.y + rx * sin + ry * cos
  }
}

export function rotatePreviewShape(shape: PreviewShape, center: Point2D, angleRad: number): PreviewShape {
  return {
    ...shape,
    points: shape.points?.map((p) => rotatePointAround(p, center, angleRad)),
    center: shape.center ? rotatePointAround(shape.center, center, angleRad) : undefined,
    startAngleRad: shape.startAngleRad !== undefined ? shape.startAngleRad + angleRad : undefined,
    endAngleRad: shape.endAngleRad !== undefined ? shape.endAngleRad + angleRad : undefined
  }
}

export function mirrorPointAcrossLine(pt: Point2D, p1: Point2D, p2: Point2D): Point2D {
  const dx = p2.x - p1.x
  const dy = p2.y - p1.y
  const lenSq = dx * dx + dy * dy
  if (lenSq < 1e-10) return { ...pt }
  const t = ((pt.x - p1.x) * dx + (pt.y - p1.y) * dy) / lenSq
  const projX = p1.x + t * dx
  const projY = p1.y + t * dy
  return { x: 2 * projX - pt.x, y: 2 * projY - pt.y }
}

export function mirrorPreviewShape(shape: PreviewShape, p1: Point2D, p2: Point2D): PreviewShape {
  return {
    ...shape,
    points: shape.points?.map((p) => mirrorPointAcrossLine(p, p1, p2)),
    center: shape.center ? mirrorPointAcrossLine(shape.center, p1, p2) : undefined
  }
}
