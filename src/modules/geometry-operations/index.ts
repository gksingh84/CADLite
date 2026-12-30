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

export interface FilletArc2D {
  center: Point2D
  radius: number
  startAngleRad: number
  endAngleRad: number
}

export interface FilletComputationResult {
  ok: boolean
  reason?: string
  lineA?: LineSegment2D
  lineB?: LineSegment2D
  arc?: FilletArc2D | null
}

/**
 * Computes a 2D fillet between two line segments using the picked side of each line.
 * - `radius === 0` produces a sharp corner (trim/extend both lines to their intersection).
 * - `radius > 0` trims/extends both lines to the tangent points and returns a CCW minor arc.
 */
export function computeFilletLines(
  segA: LineSegment2D,
  pickA: Point2D,
  segB: LineSegment2D,
  pickB: Point2D,
  radius: number
): FilletComputationResult {
  if (!Number.isFinite(radius) || radius < 0) {
    return { ok: false, reason: 'Fillet radius must be zero or a positive number.' }
  }

  const hit = intersectLinesParametric(segA.start, segA.end, segB.start, segB.end)
  if (!hit) {
    return { ok: false, reason: 'Selected lines are parallel and cannot be filleted.' }
  }
  const inter = hit.point

  const projectUnitRay = (seg: LineSegment2D, pick: Point2D) => {
    const dx = seg.end.x - seg.start.x
    const dy = seg.end.y - seg.start.y
    const len = Math.hypot(dx, dy)
    if (len < 1e-9) return null
    const ux = dx / len
    const uy = dy / len
    const pickProj = (pick.x - inter.x) * ux + (pick.y - inter.y) * uy
    const startProj = (seg.start.x - inter.x) * ux + (seg.start.y - inter.y) * uy
    const endProj = (seg.end.x - inter.x) * ux + (seg.end.y - inter.y) * uy

    // Choose direction pointing toward the picked side; fallback to longer side if picked right at vertex
    let sign = 1
    if (Math.abs(pickProj) > 1e-6) {
      sign = pickProj >= 0 ? 1 : -1
    } else {
      sign = Math.abs(endProj) >= Math.abs(startProj) ? 1 : -1
    }
    const dir = { x: ux * sign, y: uy * sign }
    const sDist = startProj * sign
    const eDist = endProj * sign
    const farPoint = eDist >= sDist ? seg.end : seg.start
    const farDist = Math.max(sDist, eDist)
    return { dir, farPoint, farDist }
  }

  const rayA = projectUnitRay(segA, pickA)
  const rayB = projectUnitRay(segB, pickB)
  if (!rayA || !rayB) {
    return { ok: false, reason: 'One of the selected lines has zero length.' }
  }

  if (radius <= 1e-6) {
    return {
      ok: true,
      lineA: { start: { ...rayA.farPoint }, end: { ...inter } },
      lineB: { start: { ...rayB.farPoint }, end: { ...inter } },
      arc: null
    }
  }

  const dot = Math.max(-1, Math.min(1, rayA.dir.x * rayB.dir.x + rayA.dir.y * rayB.dir.y))
  const theta = Math.acos(dot)
  if (theta < 1e-4 || Math.PI - theta < 1e-4) {
    return { ok: false, reason: 'Selected lines are collinear — cannot create fillet arc.' }
  }

  const half = theta / 2
  const tanDist = radius / Math.tan(half)
  const centerDist = radius / Math.sin(half)

  if (tanDist >= rayA.farDist - 1e-6 || tanDist >= rayB.farDist - 1e-6) {
    return {
      ok: false,
      reason: `Radius ${radius} is too large for the picked line length(s). Use a smaller radius.`
    }
  }

  const tA = { x: inter.x + rayA.dir.x * tanDist, y: inter.y + rayA.dir.y * tanDist }
  const tB = { x: inter.x + rayB.dir.x * tanDist, y: inter.y + rayB.dir.y * tanDist }

  const bx = rayA.dir.x + rayB.dir.x
  const by = rayA.dir.y + rayB.dir.y
  const bLen = Math.hypot(bx, by)
  if (bLen < 1e-9) {
    return { ok: false, reason: 'Cannot compute fillet bisector.' }
  }
  const center = {
    x: inter.x + (bx / bLen) * centerDist,
    y: inter.y + (by / bLen) * centerDist
  }

  const normAngle = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  const a1 = normAngle(Math.atan2(tA.y - center.y, tA.x - center.x))
  const a2 = normAngle(Math.atan2(tB.y - center.y, tB.x - center.x))
  const span12 = normAngle(a2 - a1)
  const startAngleRad = span12 <= Math.PI ? a1 : a2
  const endAngleRad = span12 <= Math.PI ? a2 : a1

  return {
    ok: true,
    lineA: { start: { ...rayA.farPoint }, end: tA },
    lineB: { start: { ...rayB.farPoint }, end: tB },
    arc: { center, radius, startAngleRad, endAngleRad }
  }
}

export const LINE_WEIGHT_OPTIONS: Array<{ value: number; label: string }> = [
  { value: -3, label: 'Default' },
  { value: 0, label: '0.00 mm' },
  { value: 5, label: '0.05 mm' },
  { value: 9, label: '0.09 mm' },
  { value: 13, label: '0.13 mm' },
  { value: 15, label: '0.15 mm' },
  { value: 18, label: '0.18 mm' },
  { value: 20, label: '0.20 mm' },
  { value: 25, label: '0.25 mm' },
  { value: 30, label: '0.30 mm' },
  { value: 35, label: '0.35 mm' },
  { value: 40, label: '0.40 mm' },
  { value: 50, label: '0.50 mm' },
  { value: 60, label: '0.60 mm' },
  { value: 70, label: '0.70 mm' },
  { value: 80, label: '0.80 mm' },
  { value: 90, label: '0.90 mm' },
  { value: 100, label: '1.00 mm' },
  { value: 140, label: '1.40 mm' },
  { value: 200, label: '2.00 mm' },
  { value: 211, label: '2.11 mm' }
]

export function formatLineWeightLabel(value: number): string {
  const found = LINE_WEIGHT_OPTIONS.find((o) => o.value === value)
  if (found) return found.label
  if (value === -1) return 'ByLayer'
  if (value === -2) return 'ByBlock'
  return `${(value / 100).toFixed(2)} mm`
}

export const STANDARD_LINETYPE_NAMES = [
  'Continuous',
  'DASHED',
  'DASHDOT',
  'CENTER',
  'HIDDEN',
  'DOT',
  'PHANTOM'
] as const

export const STANDARD_TEXT_STYLE_NAMES = [
  'Standard',
  'SIMPLEX',
  'ROMANC',
  'ROMANS',
  'COMPLEX',
  'Times New Roman',
  'S3',
  'TXT',
  'ISOCP',
  'ARIAL',
  'CALIBRI'
] as const

export const COMMON_HATCH_PATTERNS: Array<{ name: string; label: string }> = [
  { name: 'ANSI31', label: 'ANSI31 (45° Section)' },
  { name: 'ANSI32', label: 'ANSI32 (Double Steel)' },
  { name: 'ANSI37', label: 'ANSI37 (Cross Hatch)' },
  { name: 'AR-CONC', label: 'AR-CONC (RCC / Concrete)' },
  { name: 'SOLID', label: 'SOLID (Solid Fill)' },
  { name: 'BRICK', label: 'BRICK (Brickwork)' },
  { name: 'NET', label: 'NET (Square Grid)' },
  { name: 'ANGLE', label: 'ANGLE (Steel Angle)' },
  { name: 'GRAVEL', label: 'GRAVEL (Gravel / Fill)' },
  { name: 'DASH', label: 'DASH (Dashed Fill)' }
]

/**
 * Formats a numeric dimension value in mm:
 * - No decimal places for exact integers (`1000` -> `"1000"`).
 * - Rounded to at most 2 decimal places with trailing zeroes stripped (`1000.50` -> `"1000.5"`, `1000.456` -> `"1000.46"`).
 */
export function formatDimensionValueMm(value: number): string {
  if (!Number.isFinite(value)) return '0'
  const rounded = Math.round(value * 100) / 100
  return Number.isInteger(rounded) ? String(rounded) : String(Number(rounded.toFixed(2)))
}
