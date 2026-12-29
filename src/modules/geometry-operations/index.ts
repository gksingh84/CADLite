import type { BoundingBox2D, Point2D, Point3D } from '../../shared/types'

export function distance2D(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

export function distance3D(a: Point3D, b: Point3D): number {
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
}

export function angleDegrees2D(a: Point2D, b: Point2D): number {
  const deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
  return deg < 0 ? deg + 360 : deg
}

export function polygonArea2D(points: Point2D[]): number {
  if (points.length < 3) return 0
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const curr = points[i]
    const next = points[(i + 1) % points.length]
    sum += curr.x * next.y - next.x * curr.y
  }
  return Math.abs(sum) / 2
}

export function formatCoord(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return '0.00'
  return value.toFixed(decimals)
}

export function normalizeBox2D(a: Point2D, b: Point2D): BoundingBox2D {
  return {
    minX: Math.min(a.x, b.x),
    minY: Math.min(a.y, b.y),
    maxX: Math.max(a.x, b.x),
    maxY: Math.max(a.y, b.y)
  }
}

export function aciToHex(colorIndex: number): string {
  const table: Record<number, string> = {
    0: '#e6edf5',
    1: '#ff4d4d',
    2: '#facc15',
    3: '#4ade80',
    4: '#22d3ee',
    5: '#60a5fa',
    6: '#e879f9',
    7: '#f1f5f9',
    8: '#94a3b8',
    9: '#cbd5e1',
    30: '#fb923c',
    40: '#f59e0b',
    140: '#38bdf8',
    250: '#64748b',
    256: '#e2e8f0'
  }
  return table[colorIndex] ?? '#a5b4fc'
}

export const INSUNITS_LABEL: Record<number, string> = {
  0: 'Unitless',
  1: 'in',
  2: 'ft',
  3: 'mi',
  4: 'mm',
  5: 'cm',
  6: 'm',
  7: 'km',
  8: 'microin',
  9: 'mils',
  10: 'yd',
  14: 'dm'
}

export function formatUnits(insunits: number): string {
  return INSUNITS_LABEL[insunits] ?? `INSUNITS(${insunits})`
}

/**
 * Parses CAD coordinate input:
 * - Absolute: "100,200" or "100, 200"
 * - Relative Cartesian: "@50,-25"
 * - Relative Polar: "@100<45" (distance<angleDeg)
 */
export function parseCoordinateInput(raw: string, basePoint: Point2D | null): Point2D | null {
  const s = raw.trim()
  if (!s) return null

  if (s.startsWith('@')) {
    const body = s.slice(1).trim()
    const base = basePoint ?? { x: 0, y: 0 }

    const polarMatch = body.match(/^([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)\s*<\s*([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)$/)
    if (polarMatch) {
      const dist = Number(polarMatch[1])
      const angleRad = (Number(polarMatch[2]) * Math.PI) / 180
      if (!Number.isFinite(dist) || !Number.isFinite(angleRad)) return null
      return { x: base.x + dist * Math.cos(angleRad), y: base.y + dist * Math.sin(angleRad) }
    }

    const relMatch = body.match(/^([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)\s*,\s*([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)$/)
    if (relMatch) {
      const dx = Number(relMatch[1])
      const dy = Number(relMatch[2])
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null
      return { x: base.x + dx, y: base.y + dy }
    }
    return null
  }

  const absMatch = s.match(/^([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)\s*,\s*([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)$/)
  if (absMatch) {
    const x = Number(absMatch[1])
    const y = Number(absMatch[2])
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null
    return { x, y }
  }

  return null
}

/**
 * Applies AutoCAD ORTHO constraint relative to a base point.
 */
export function applyOrthoConstraint(base: Point2D, target: Point2D): Point2D {
  const dx = Math.abs(target.x - base.x)
  const dy = Math.abs(target.y - base.y)
  return dx >= dy ? { x: target.x, y: base.y } : { x: base.x, y: target.y }
}

/**
 * Computes a 3-point arc (center, radius, startAngleRad, endAngleRad).
 * Returns null if the 3 points are collinear.
 */
export function arcFromThreePoints(
  p1: Point2D,
  p2: Point2D,
  p3: Point2D
): { center: Point2D; radius: number; startAngle: number; endAngle: number } | null {
  const d = 2 * (p1.x * (p2.y - p3.y) + p2.x * (p3.y - p1.y) + p3.x * (p1.y - p2.y))
  if (Math.abs(d) < 1e-9) return null

  const p1Sq = p1.x * p1.x + p1.y * p1.y
  const p2Sq = p2.x * p2.x + p2.y * p2.y
  const p3Sq = p3.x * p3.x + p3.y * p3.y

  const cx = (p1Sq * (p2.y - p3.y) + p2Sq * (p3.y - p1.y) + p3Sq * (p1.y - p2.y)) / d
  const cy = (p1Sq * (p3.x - p2.x) + p2Sq * (p1.x - p3.x) + p3Sq * (p2.x - p1.x)) / d
  const center = { x: cx, y: cy }
  const radius = distance2D(center, p1)

  const norm = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  const a1 = norm(Math.atan2(p1.y - cy, p1.x - cx))
  const a2 = norm(Math.atan2(p2.y - cy, p2.x - cx))
  const a3 = norm(Math.atan2(p3.y - cy, p3.x - cx))

  const ccwBetween = (start: number, mid: number, end: number) => {
    const span = norm(end - start)
    const midOff = norm(mid - start)
    return midOff <= span
  }

  return ccwBetween(a1, a2, a3)
    ? { center, radius, startAngle: a1, endAngle: a3 }
    : { center, radius, startAngle: a3, endAngle: a1 }
}

/**
 * Offsets a line segment by `distance` toward the side containing `sidePoint`.
 */
export function offsetLinePoints(
  start: Point2D,
  end: Point2D,
  sidePoint: Point2D,
  distance: number
): { start: Point2D; end: Point2D } | null {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const len = Math.hypot(dx, dy)
  if (len < 1e-9 || !Number.isFinite(distance) || distance <= 0) return null

  const nx = -dy / len
  const ny = dx / len
  const cross = (sidePoint.x - start.x) * nx + (sidePoint.y - start.y) * ny
  const sign = cross >= 0 ? 1 : -1

  const ox = nx * distance * sign
  const oy = ny * distance * sign
  return {
    start: { x: start.x + ox, y: start.y + oy },
    end: { x: end.x + ox, y: end.y + oy }
  }
}

export interface LineSegment2D {
  start: Point2D
  end: Point2D
}

/**
 * Intersects line (a1->a2) with line (b1->b2).
 * Returns parametric t on A, u on B, and intersection point.
 */
export function intersectLinesParametric(
  a1: Point2D,
  a2: Point2D,
  b1: Point2D,
  b2: Point2D
): { t: number; u: number; point: Point2D } | null {
  const dax = a2.x - a1.x
  const day = a2.y - a1.y
  const dbx = b2.x - b1.x
  const dby = b2.y - b1.y
  const denom = dax * dby - day * dbx
  if (Math.abs(denom) < 1e-10) return null

  const t = ((b1.x - a1.x) * dby - (b1.y - a1.y) * dbx) / denom
  const u = ((b1.x - a1.x) * day - (b1.y - a1.y) * dax) / denom
  return { t, u, point: { x: a1.x + t * dax, y: a1.y + t * day } }
}

/**
 * Trims the picked side of a target line segment at the nearest intersection with cutting segments.
 */
export function computeTrimmedLine(
  target: LineSegment2D,
  pickPoint: Point2D,
  cutters: LineSegment2D[]
): LineSegment2D | null {
  const dx = target.end.x - target.start.x
  const dy = target.end.y - target.start.y
  const lenSq = dx * dx + dy * dy
  if (lenSq < 1e-10) return null

  const pickT = ((pickPoint.x - target.start.x) * dx + (pickPoint.y - target.start.y) * dy) / lenSq
  const ts: number[] = []
  for (const cutter of cutters) {
    const hit = intersectLinesParametric(target.start, target.end, cutter.start, cutter.end)
    if (hit && hit.t > 1e-4 && hit.t < 1 - 1e-4 && hit.u >= -1e-4 && hit.u <= 1 + 1e-4) {
      ts.push(hit.t)
    }
  }
  if (ts.length === 0) return null
  ts.sort((a, b) => a - b)

  let lowerT = 0
  let upperT = 1
  for (const t of ts) {
    if (t < pickT) lowerT = t
    else if (t > pickT) {
      upperT = t
      break
    }
  }

  return {
    start: { x: target.start.x + lowerT * dx, y: target.start.y + lowerT * dy },
    end: { x: target.start.x + upperT * dx, y: target.start.y + upperT * dy }
  }
}

/**
 * Extends the end of a target line closest to pickPoint to the nearest boundary segment.
 */
export function computeExtendedLine(
  target: LineSegment2D,
  pickPoint: Point2D,
  boundaries: LineSegment2D[]
): LineSegment2D | null {
  const dx = target.end.x - target.start.x
  const dy = target.end.y - target.start.y
  if (Math.hypot(dx, dy) < 1e-9) return null

  const distStart = distance2D(pickPoint, target.start)
  const distEnd = distance2D(pickPoint, target.end)
  const extendEnd = distEnd <= distStart

  const origin = extendEnd ? target.end : target.start
  const other = extendEnd ? target.start : target.end
  const dir = { x: origin.x - other.x, y: origin.y - other.y }

  let bestT = Number.POSITIVE_INFINITY
  let bestPt: Point2D | null = null

  for (const b of boundaries) {
    const hit = intersectLinesParametric(origin, { x: origin.x + dir.x, y: origin.y + dir.y }, b.start, b.end)
    if (hit && hit.t > 1e-4 && hit.u >= -1e-4 && hit.u <= 1 + 1e-4 && hit.t < bestT) {
      bestT = hit.t
      bestPt = hit.point
    }
  }

  if (!bestPt) return null
  return extendEnd
    ? { start: { ...target.start }, end: bestPt }
    : { start: bestPt, end: { ...target.end } }
}
