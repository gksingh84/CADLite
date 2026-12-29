import { describe, expect, it } from 'vitest'
import {
  applyOrthoConstraint,
  arcFromThreePoints,
  computeExtendedLine,
  computeTrimmedLine,
  offsetLinePoints,
  parseCoordinateInput
} from '../src/modules/geometry-operations'

describe('Stage 2 geometry operations', () => {
  it('parses absolute, relative Cartesian, and polar coordinate inputs', () => {
    expect(parseCoordinateInput('100,200', null)).toEqual({ x: 100, y: 200 })
    expect(parseCoordinateInput('@50,-25', { x: 100, y: 200 })).toEqual({ x: 150, y: 175 })
    const polar = parseCoordinateInput('@100<90', { x: 10, y: 20 })
    expect(polar?.x).toBeCloseTo(10, 5)
    expect(polar?.y).toBeCloseTo(120, 5)
    expect(parseCoordinateInput('bad', null)).toBeNull()
  })

  it('applies ORTHO constraint cleanly', () => {
    expect(applyOrthoConstraint({ x: 0, y: 0 }, { x: 100, y: 20 })).toEqual({ x: 100, y: 0 })
    expect(applyOrthoConstraint({ x: 0, y: 0 }, { x: 15, y: 80 })).toEqual({ x: 0, y: 80 })
  })

  it('computes 3-point arc geometry and rejects collinear points', () => {
    const arc = arcFromThreePoints({ x: 10, y: 0 }, { x: 0, y: 10 }, { x: -10, y: 0 })
    expect(arc).not.toBeNull()
    expect(arc?.center.x).toBeCloseTo(0, 5)
    expect(arc?.center.y).toBeCloseTo(0, 5)
    expect(arc?.radius).toBeCloseTo(10, 5)
    expect(arcFromThreePoints({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 })).toBeNull()
  })

  it('offsets a line toward the chosen side', () => {
    const off = offsetLinePoints({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 50 }, 25)
    expect(off).toEqual({
      start: { x: 0, y: 25 },
      end: { x: 100, y: 25 }
    })
  })

  it('trims and extends lines accurately against cutting/boundary segments', () => {
    const trimmed = computeTrimmedLine(
      { start: { x: 0, y: 0 }, end: { x: 100, y: 0 } },
      { x: 20, y: 0 },
      [{ start: { x: 50, y: -50 }, end: { x: 50, y: 50 } }]
    )
    expect(trimmed).toEqual({
      start: { x: 0, y: 0 },
      end: { x: 50, y: 0 }
    })

    const extended = computeExtendedLine(
      { start: { x: 0, y: 0 }, end: { x: 40, y: 0 } },
      { x: 38, y: 0 },
      [{ start: { x: 100, y: -50 }, end: { x: 100, y: 50 } }]
    )
    expect(extended).toEqual({
      start: { x: 0, y: 0 },
      end: { x: 100, y: 0 }
    })
  })
})
