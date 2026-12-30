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
  XLINE_H: 'XLINE_H',
  'XLINE H': 'XLINE_H',
  'XL H': 'XLINE_H',
  XLH: 'XLINE_H',
  XLINE_V: 'XLINE_V',
  'XLINE V': 'XLINE_V',
  'XL V': 'XLINE_V',
  XLV: 'XLINE_V',
  ARROW: 'ARROW',
  AR: 'ARROW',
  HATCH: 'HATCH',
  BHATCH: 'HATCH',
  H: 'HATCH',
  BH: 'HATCH',
  TEXT: 'TEXT',
  T: 'TEXT',
  DT: 'TEXT',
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
  FILLET: 'FILLET',
  F: 'FILLET',
  STRETCH: 'STRETCH',
  STR: 'STRETCH',
  S: 'STRETCH',
  MATCHPROP: 'MATCHPROP',
  MATCH: 'MATCHPROP',
  MA: 'MATCHPROP',
  DELETE: 'DELETE',
  ERASE: 'DELETE',
  DEL: 'DELETE',
  E: 'DELETE',
  MLEADER: 'MLEADER',
  MLD: 'MLEADER',
  LEADER: 'MLEADER',
  LE: 'MLEADER',
  DIMLINEAR: 'DIMLINEAR',
  DIMLIN: 'DIMLINEAR',
  DLI: 'DIMLINEAR',
  LINEAR: 'DIMLINEAR',
  DIMALIGNED: 'DIMALIGNED',
  DAL: 'DIMALIGNED',
  ALIGNED: 'DIMALIGNED',
  DIMANGULAR: 'DIMANGULAR',
  DAN: 'DIMANGULAR',
  ANGULAR: 'DIMANGULAR',
  DIMRADIUS: 'DIMRADIUS',
  DRA: 'DIMRADIUS',
  RADIUS: 'DIMRADIUS',
  DIMDIAMETER: 'DIMDIAMETER',
  DDI: 'DIMDIAMETER',
  DIAMETER: 'DIMDIAMETER'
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
    case 'XLINE_H':
      return 'XLINE (Horizontal): Click through-point or type y/x,y (ESC to finish):'
    case 'XLINE_V':
      return 'XLINE (Vertical): Click through-point or type x,y (ESC to finish):'
    case 'ARROW':
      return 'ARROW: Click tail (start) point (hold Shift for straight H/V):'
    case 'HATCH':
      return 'HATCH: Click a closed Rectangle/Polyline/Circle, or switch to Points mode in the bar above:'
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
        : 'ROTATE: Click an object to rotate (or select first, then run ROTATE):'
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
    case 'FILLET':
      return 'FILLET (R = 0): Select first LINE (or type R / radius value):'
    case 'STRETCH':
      return 'STRETCH: Click first corner of crossing window (green box):'
    case 'MATCHPROP':
      return selectedCount > 0
        ? 'MATCHPROP: Click destination object(s) to copy properties to (ESC to finish):'
        : 'MATCHPROP: Click source object to copy properties from:'
    case 'MLEADER':
      return 'MLEADER: Click arrow head location:'
    case 'DIMLINEAR':
      return 'DIMLINEAR: Specify first extension line origin:'
    case 'DIMALIGNED':
      return 'DIMALIGNED: Specify first extension line origin:'
    case 'DIMANGULAR':
      return 'DIMANGULAR: Specify angle vertex point:'
    case 'DIMRADIUS':
      return 'DIMRADIUS: Click directly on a CIRCLE or ARC:'
    case 'DIMDIAMETER':
      return 'DIMDIAMETER: Click directly on a CIRCLE or ARC:'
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
    case 'HATCH':
      if (pts.length >= 1) {
        shapes.push({
          kind: 'polyline',
          points: [...pts, hoverWorld],
          closed: session.id === 'HATCH' && pts.length >= 2,
          dashed: true,
          color: session.id === 'HATCH' ? '#f59e0b' : '#38bdf8'
        })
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
          shapes.push({
            kind: 'arc',
            center: arc.center,
            radius: arc.radius,
            startAngleRad: arc.startAngle,
            endAngleRad: arc.endAngle,
            dashed: true,
            color: '#38bdf8'
          })
        }
      }
      break
    case 'ARROW':
      if (pts.length === 1) {
        const tail = pts[0]
        const head = hoverWorld
        const dx = head.x - tail.x
        const dy = head.y - tail.y
        const len = Math.hypot(dx, dy)
        if (len > 1e-4) {
          const ux = dx / len
          const uy = dy / len
          const aLen = Math.max(len * 0.14, 1)
          const aW = aLen * 0.35
          const base = { x: head.x - ux * aLen, y: head.y - uy * aLen }
          const left = { x: base.x - uy * aW, y: base.y + ux * aW }
          const right = { x: base.x + uy * aW, y: base.y - ux * aW }
          shapes.push({ kind: 'line', points: [tail, head], dashed: false, color: '#facc15' })
          shapes.push({ kind: 'polyline', points: [left, head, right, left], closed: true, dashed: false, color: '#facc15' })
        }
      }
      break
    case 'RECTANGLE':
      if (pts.length === 1) {
        shapes.push({ kind: 'rect', points: [pts[0], hoverWorld], dashed: true, color: '#38bdf8' })
      }
      break
    case 'STRETCH':
      if (pts.length === 1) {
        shapes.push({ kind: 'rect', points: [pts[0], hoverWorld], dashed: true, color: '#22c55e' })
      } else if (pts.length === 2) {
        shapes.push({ kind: 'rect', points: [pts[0], pts[1]], dashed: true, color: '#22c55e' })
      } else if (pts.length === 3) {
        shapes.push({ kind: 'line', points: [pts[2], hoverWorld], dashed: true, color: '#22c55e' })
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
    case 'MLEADER':
      if (pts.length === 1) {
        shapes.push({ kind: 'line', points: [pts[0], hoverWorld], dashed: true, color: '#facc15' })
        const dir = hoverWorld.x >= pts[0].x ? 1 : -1
        const dog = Math.max(20, distance2D(pts[0], hoverWorld) * 0.15)
        shapes.push({
          kind: 'line',
          points: [hoverWorld, { x: hoverWorld.x + dir * dog, y: hoverWorld.y }],
          dashed: false,
          color: '#facc15'
        })
      }
      break
    case 'DIMLINEAR':
    case 'DIMALIGNED':
      if (pts.length === 1) {
        shapes.push({ kind: 'line', points: [pts[0], hoverWorld], dashed: true, color: '#facc15' })
      } else if (pts.length === 2) {
        shapes.push({ kind: 'line', points: [pts[0], pts[1]], dashed: true, color: '#facc15' })
        if (session.id === 'DIMLINEAR') {
          const dx = Math.abs(pts[1].x - pts[0].x)
          const dy = Math.abs(pts[1].y - pts[0].y)
          const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 }
          const horiz =
            session.textParam === 'H'
              ? true
              : session.textParam === 'V'
                ? false
                : Math.abs(hoverWorld.y - mid.y) >= Math.abs(hoverWorld.x - mid.x) || dy < 1e-4
          if (horiz && dx >= 1e-4) {
            shapes.push({
              kind: 'line',
              points: [{ x: pts[0].x, y: hoverWorld.y }, { x: pts[1].x, y: hoverWorld.y }],
              dashed: false,
              color: '#facc15'
            })
            shapes.push({ kind: 'line', points: [pts[0], { x: pts[0].x, y: hoverWorld.y }], dashed: true, color: '#facc15' })
            shapes.push({ kind: 'line', points: [pts[1], { x: pts[1].x, y: hoverWorld.y }], dashed: true, color: '#facc15' })
          } else {
            shapes.push({
              kind: 'line',
              points: [{ x: hoverWorld.x, y: pts[0].y }, { x: hoverWorld.x, y: pts[1].y }],
              dashed: false,
              color: '#facc15'
            })
            shapes.push({ kind: 'line', points: [pts[0], { x: hoverWorld.x, y: pts[0].y }], dashed: true, color: '#facc15' })
            shapes.push({ kind: 'line', points: [pts[1], { x: hoverWorld.x, y: pts[1].y }], dashed: true, color: '#facc15' })
          }
        } else {
          // True parallel offset preview for DIMALIGNED
          const dx = pts[1].x - pts[0].x
          const dy = pts[1].y - pts[0].y
          const len = Math.hypot(dx, dy)
          if (len > 1e-4) {
            const nx = -dy / len
            const ny = dx / len
            const offset = (hoverWorld.x - pts[0].x) * nx + (hoverWorld.y - pts[0].y) * ny
            const d1 = { x: pts[0].x + nx * offset, y: pts[0].y + ny * offset }
            const d2 = { x: pts[1].x + nx * offset, y: pts[1].y + ny * offset }
            shapes.push({ kind: 'line', points: [d1, d2], dashed: false, color: '#facc15' })
            shapes.push({ kind: 'line', points: [pts[0], d1], dashed: true, color: '#facc15' })
            shapes.push({ kind: 'line', points: [pts[1], d2], dashed: true, color: '#facc15' })
          }
        }
      }
      break
    case 'DIMANGULAR':
      if (pts.length === 1) {
        shapes.push({ kind: 'line', points: [pts[0], hoverWorld], dashed: true, color: '#facc15' })
      } else if (pts.length === 2) {
        shapes.push({ kind: 'line', points: [pts[0], pts[1]], dashed: true, color: '#facc15' })
        shapes.push({ kind: 'line', points: [pts[0], hoverWorld], dashed: true, color: '#facc15' })
      } else if (pts.length === 3) {
        const r = distance2D(pts[0], hoverWorld)
        shapes.push({ kind: 'line', points: [pts[0], pts[1]], dashed: true, color: '#facc15' })
        shapes.push({ kind: 'line', points: [pts[0], pts[2]], dashed: true, color: '#facc15' })
        if (r > 1e-4) {
          const norm = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
          const a1 = norm(Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x))
          const a2 = norm(Math.atan2(pts[2].y - pts[0].y, pts[2].x - pts[0].x))
          const span12 = norm(a2 - a1)
          shapes.push({
            kind: 'arc',
            center: pts[0],
            radius: r,
            startAngleRad: span12 <= Math.PI ? a1 : a2,
            endAngleRad: span12 <= Math.PI ? a2 : a1,
            dashed: false,
            color: '#facc15'
          })
        }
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
