import { describe, expect, it } from 'vitest'
import { MeasurementService } from '../src/modules/measurement'

describe('MeasurementService', () => {
  it('computes 2-point distance, deltas, angle, and area', () => {
    const svc = new MeasurementService()
    expect(svc.pickPoint({ x: 0, y: 0 }, 'mm')).toBeNull()
    const m = svc.pickPoint({ x: 300, y: 400 }, 'mm')
    expect(m).not.toBeNull()
    expect(m?.distance).toBeCloseTo(500, 4)
    expect(m?.deltaX).toBe(300)
    expect(m?.deltaY).toBe(400)
    expect(m?.angleDeg).toBeCloseTo(53.13, 1)

    const area = svc.measureArea([
      { x: 0, y: 0 },
      { x: 2000, y: 0 },
      { x: 2000, y: 2000 },
      { x: 0, y: 2000 }
    ])
    expect(area).toBe(4_000_000)
  })
})
