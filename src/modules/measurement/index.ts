import type { Point2D } from '../../shared/types'
import { angleDegrees2D, distance2D, formatCoord, polygonArea2D } from '../geometry-operations'

export interface DistanceMeasurement {
  p1: Point2D
  p2: Point2D
  distance: number
  deltaX: number
  deltaY: number
  angleDeg: number
  units: string
}

export class MeasurementService {
  private firstPoint: Point2D | null = null
  private lastMeasurement: DistanceMeasurement | null = null

  reset(): void {
    this.firstPoint = null
    this.lastMeasurement = null
  }

  hasPendingPoint(): boolean {
    return this.firstPoint !== null
  }

  getFirstPoint(): Point2D | null {
    return this.firstPoint
  }

  getLastMeasurement(): DistanceMeasurement | null {
    return this.lastMeasurement
  }

  pickPoint(point: Point2D, units = 'mm'): DistanceMeasurement | null {
    if (!this.firstPoint) {
      this.firstPoint = { x: point.x, y: point.y }
      return null
    }

    const p1 = this.firstPoint
    const p2 = { x: point.x, y: point.y }
    const result: DistanceMeasurement = {
      p1,
      p2,
      distance: distance2D(p1, p2),
      deltaX: p2.x - p1.x,
      deltaY: p2.y - p1.y,
      angleDeg: angleDegrees2D(p1, p2),
      units
    }
    this.lastMeasurement = result
    this.firstPoint = null
    return result
  }

  measureArea(points: Point2D[]): number {
    return polygonArea2D(points)
  }

  formatMeasurement(m: DistanceMeasurement): string {
    return `Dist = ${formatCoord(m.distance)} ${m.units} | ΔX = ${formatCoord(m.deltaX)}, ΔY = ${formatCoord(m.deltaY)} | ∠ = ${formatCoord(m.angleDeg, 1)}°`
  }
}
