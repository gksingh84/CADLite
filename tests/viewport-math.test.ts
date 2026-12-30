import { describe, expect, it } from 'vitest'
import {
  ZOOM_TO_EXACT_MARGIN,
  ZOOM_WINDOW_MARGIN,
  computePannedViewBox,
  computeZoomedViewBox
} from '../src/modules/cad-engine/viewport-math'

describe('viewport-math', () => {
  it('uses multiplier margins compatible with AcTrBaseView.zoomTo (never 0)', () => {
    expect(ZOOM_TO_EXACT_MARGIN).toBe(1)
    expect(ZOOM_WINDOW_MARGIN).toBeGreaterThanOrEqual(1)
    expect(ZOOM_WINDOW_MARGIN).toBeLessThan(1.2)
  })

  it('zooms in and out reversibly while keeping the cursor anchor fixed', () => {
    const p1 = { x: 0, y: 100 }
    const p2 = { x: 200, y: 0 }
    const anchor = { x: 50, y: 25 } // 25% from left, 25% from bottom

    const zoomedIn = computeZoomedViewBox(p1, p2, anchor, 0.5)
    expect(zoomedIn).not.toBeNull()
    expect(zoomedIn!.maxX - zoomedIn!.minX).toBeCloseTo(100)
    expect(zoomedIn!.maxY - zoomedIn!.minY).toBeCloseTo(50)
    // Anchor relative position in box stays identical (25% from left/bottom)
    expect((anchor.x - zoomedIn!.minX) / (zoomedIn!.maxX - zoomedIn!.minX)).toBeCloseTo(0.25)
    expect((anchor.y - zoomedIn!.minY) / (zoomedIn!.maxY - zoomedIn!.minY)).toBeCloseTo(0.25)

    const zoomedBack = computeZoomedViewBox(
      { x: zoomedIn!.minX, y: zoomedIn!.minY },
      { x: zoomedIn!.maxX, y: zoomedIn!.maxY },
      anchor,
      2
    )
    expect(zoomedBack).toEqual({ minX: 0, minY: 0, maxX: 200, maxY: 100 })
  })

  it('rejects degenerate, non-finite, or runaway zoom boxes', () => {
    expect(computeZoomedViewBox({ x: 0, y: 10 }, { x: 10, y: 0 }, { x: 5, y: 5 }, 0)).toBeNull()
    expect(computeZoomedViewBox({ x: 0, y: 10 }, { x: 10, y: 0 }, { x: 5, y: 5 }, -1)).toBeNull()
    expect(computeZoomedViewBox({ x: 0, y: 10 }, { x: 10, y: 0 }, { x: 5, y: 5 }, 1e-12)).toBeNull()
    expect(computeZoomedViewBox({ x: 0, y: 10 }, { x: 10, y: 0 }, { x: 5, y: 5 }, 1e15)).toBeNull()
  })

  it('pans opposite to screen drag direction in world space', () => {
    // Top-left (0, 100), bottom-right (200, 0) over 200x100 px => 1 world unit / px
    const next = computePannedViewBox({ x: 0, y: 100 }, { x: 200, y: 0 }, 200, 100, 20, 10)
    expect(next).toEqual({ minX: -20, minY: 10, maxX: 180, maxY: 110 })
  })
})
