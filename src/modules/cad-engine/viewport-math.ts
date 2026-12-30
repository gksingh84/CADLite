import type { BoundingBox2D, Point2D } from '../../shared/types'

/**
 * MLightCAD's `AcTrBaseView.zoomTo(box, margin)` treats `margin` as a
 * MULTIPLIER on box width and height:
 *   fitWidth = Math.max(Math.abs(size.x) * margin, Number.EPSILON)
 * Passing `0` collapses fitWidth/fitHeight to Number.EPSILON (~2.2e-16),
 * exploding the camera scale and making the drawing vanish!
 */
export const ZOOM_TO_EXACT_MARGIN = 1
export const ZOOM_WINDOW_MARGIN = 1.05

/**
 * Computes a new visible world box scaled by `factor` around `anchor`.
 * - `factor < 1` zooms IN (smaller visible world box).
 * - `factor > 1` zooms OUT (larger visible world box).
 * Returns `null` if the inputs are non-finite or collapse to a degenerate box.
 */
export function computeZoomedViewBox(
  cornerA: Point2D,
  cornerB: Point2D,
  anchor: Point2D,
  factor: number
): BoundingBox2D | null {
  if (
    !Number.isFinite(factor) ||
    factor <= 0 ||
    !Number.isFinite(anchor.x) ||
    !Number.isFinite(anchor.y) ||
    !Number.isFinite(cornerA.x) ||
    !Number.isFinite(cornerA.y) ||
    !Number.isFinite(cornerB.x) ||
    !Number.isFinite(cornerB.y)
  ) {
    return null
  }

  const minX = Math.min(cornerA.x, cornerB.x)
  const maxX = Math.max(cornerA.x, cornerB.x)
  const minY = Math.min(cornerA.y, cornerB.y)
  const maxY = Math.max(cornerA.y, cornerB.y)

  if (maxX <= minX || maxY <= minY) return null

  const nextMinX = anchor.x - (anchor.x - minX) * factor
  const nextMaxX = anchor.x + (maxX - anchor.x) * factor
  const nextMinY = anchor.y - (anchor.y - minY) * factor
  const nextMaxY = anchor.y + (maxY - anchor.y) * factor

  const width = nextMaxX - nextMinX
  const height = nextMaxY - nextMinY
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 1e-6 ||
    height <= 1e-6 ||
    width > 1e12 ||
    height > 1e12
  ) {
    return null
  }

  return { minX: nextMinX, minY: nextMinY, maxX: nextMaxX, maxY: nextMaxY }
}

/**
 * Computes a new visible world box shifted by a screen pixel drag delta.
 */
export function computePannedViewBox(
  topLeftWorld: Point2D,
  bottomRightWorld: Point2D,
  viewportWidthPx: number,
  viewportHeightPx: number,
  dxPx: number,
  dyPx: number
): BoundingBox2D | null {
  if (viewportWidthPx <= 0 || viewportHeightPx <= 0) return null
  if (
    !Number.isFinite(dxPx) ||
    !Number.isFinite(dyPx) ||
    !Number.isFinite(topLeftWorld.x) ||
    !Number.isFinite(topLeftWorld.y) ||
    !Number.isFinite(bottomRightWorld.x) ||
    !Number.isFinite(bottomRightWorld.y)
  ) {
    return null
  }

  const worldPerPxX = (bottomRightWorld.x - topLeftWorld.x) / viewportWidthPx
  const worldPerPxY = (bottomRightWorld.y - topLeftWorld.y) / viewportHeightPx
  const shiftX = -dxPx * worldPerPxX
  const shiftY = -dyPx * worldPerPxY

  const minX = Math.min(topLeftWorld.x, bottomRightWorld.x) + shiftX
  const maxX = Math.max(topLeftWorld.x, bottomRightWorld.x) + shiftX
  const minY = Math.min(topLeftWorld.y, bottomRightWorld.y) + shiftY
  const maxY = Math.max(topLeftWorld.y, bottomRightWorld.y) + shiftY

  if (maxX <= minX || maxY <= minY) return null
  return { minX, minY, maxX, maxY }
}
