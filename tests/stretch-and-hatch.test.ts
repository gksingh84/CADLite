import { AcDbDatabase, AcDbHatch, AcDbHatchPatternType } from '@mlightcad/data-model'
import { AcGePolyline2d } from '@mlightcad/geometry-engine'
import { describe, expect, it } from 'vitest'
import {
  BLANK_METRIC_DXF,
  createHatchFromEntity,
  createLineEntity,
  createRectangleEntity,
  makeDirectStretchCommand,
  makeStretchCommand,
  selectDirectStretchVertexIndices
} from '../src/modules/cad-engine/entity-ops'

function createDb(): AcDbDatabase {
  const db = new AcDbDatabase()
  db.read(new TextEncoder().encode(BLANK_METRIC_DXF).buffer)
  return db
}

describe('STRETCH command (geometry & hatches)', () => {
  it('stretches LINE, RECTANGLE, and AcGeLoop2d HATCH boundaries and restores cleanly on Undo', () => {
    const db = createDb()
    const ms = db.tables.blockTable.modelSpace

    const line = createLineEntity({ x: 0, y: 0 }, { x: 1000, y: 0 })
    const rect = createRectangleEntity({ x: 0, y: 0 }, { x: 1000, y: 500 })
    ms.appendEntity(line)
    ms.appendEntity(rect)

    const hatch = createHatchFromEntity(rect, { patternName: 'ANSI31', scale: 10, colorIndex: 8 })!
    ms.appendEntity(hatch)
    const origArea = hatch.area
    expect(origArea).toBeCloseTo(500000)

    // Crossing window captures right side (x from 800..1200)
    const box = { minX: 800, minY: -100, maxX: 1200, maxY: 600 }
    const { command, count } = makeStretchCommand(db, box, 350, 0, ms)
    expect(count).toBe(3)

    command.execute()
    // Left ends remain anchored at x = 0, right ends stretched to x = 1350
    expect(line.startPoint.x).toBeCloseTo(0)
    expect(line.endPoint.x).toBeCloseTo(1350)
    expect(rect.getPoint2dAt(0).x).toBeCloseTo(0)
    expect(rect.getPoint2dAt(1).x).toBeCloseTo(1350)
    expect(hatch.geometricExtents.min.x).toBeCloseTo(0)
    expect(hatch.geometricExtents.max.x).toBeCloseTo(1350)
    expect(hatch.area).toBeCloseTo(675000)

    command.undo()
    expect(line.endPoint.x).toBeCloseTo(1000)
    expect(rect.getPoint2dAt(1).x).toBeCloseTo(1000)
    expect(hatch.geometricExtents.max.x).toBeCloseTo(1000)
    expect(hatch.area).toBeCloseTo(500000)
  })

  it('stretches AcDbHatch using AcGePolyline2d loops (AutoCAD imported hatch style)', () => {
    const db = createDb()
    const ms = db.tables.blockTable.modelSpace

    const h = new AcDbHatch()
    h.patternType = AcDbHatchPatternType.Predefined
    h.patternName = 'SOLID'
    h.isSolidFill = true
    const pl = new AcGePolyline2d(
      [
        { x: 0, y: 0 },
        { x: 400, y: 0 },
        { x: 400, y: 200 },
        { x: 0, y: 200 }
      ],
      true
    )
    h.add(pl)
    ms.appendEntity(h)

    const { command, count } = makeStretchCommand(
      db,
      { minX: 300, minY: -50, maxX: 500, maxY: 250 },
      200,
      0,
      ms
    )
    expect(count).toBe(1)
    command.execute()
    expect(h.geometricExtents.min.x).toBeCloseTo(0)
    expect(h.geometricExtents.max.x).toBeCloseTo(600)
    expect(h.area).toBeCloseTo(120000)

    command.undo()
    expect(h.geometricExtents.max.x).toBeCloseTo(400)
    expect(h.area).toBeCloseTo(80000)
  })

  it('selects corner, whole edge, or all vertices cleanly for simplified direct drag-stretch', () => {
    const rectPts = [
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
      { x: 1000, y: 500 },
      { x: 0, y: 500 }
    ]
    // Grab near middle of right edge -> moves both right corners [1, 2]
    expect(selectDirectStretchVertexIndices(rectPts, { x: 1000, y: 250 }).sort()).toEqual([1, 2])
    // Grab near top-right corner -> moves just corner [2]
    expect(selectDirectStretchVertexIndices(rectPts, { x: 990, y: 490 })).toEqual([2])
    // Grab dead center -> moves all vertices together
    expect(selectDirectStretchVertexIndices(rectPts, { x: 500, y: 250 }).sort()).toEqual([0, 1, 2, 3])
    // Thin bar: grabbing middle of short right edge still stretches the whole short edge [1, 2]
    const barPts = [
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
      { x: 1000, y: 100 },
      { x: 0, y: 100 }
    ]
    expect(selectDirectStretchVertexIndices(barPts, { x: 1000, y: 50 }).sort()).toEqual([1, 2])
  })

  it('direct drag-stretch widens RECTANGLE, HATCH, and stretches one end of a LINE with Undo', () => {
    const db = createDb()
    const ms = db.tables.blockTable.modelSpace

    const line = createLineEntity({ x: 0, y: 0 }, { x: 1000, y: 0 })
    const rect = createRectangleEntity({ x: 0, y: 0 }, { x: 1000, y: 500 })
    ms.appendEntity(line)
    ms.appendEntity(rect)
    const hatch = createHatchFromEntity(rect, { patternName: 'ANSI31', scale: 10, colorIndex: 8 })!
    ms.appendEntity(hatch)

    const { command, count } = makeDirectStretchCommand(
      db,
      [line.objectId, rect.objectId, hatch.objectId],
      { x: 1000, y: 250 },
      400,
      0,
      ms
    )
    expect(count).toBe(3)
    command.execute()

    expect(line.startPoint.x).toBeCloseTo(0)
    expect(line.endPoint.x).toBeCloseTo(1400)
    expect(rect.getPoint2dAt(0).x).toBeCloseTo(0)
    expect(rect.getPoint2dAt(1).x).toBeCloseTo(1400)
    expect(rect.getPoint2dAt(2).x).toBeCloseTo(1400)
    expect(hatch.geometricExtents.min.x).toBeCloseTo(0)
    expect(hatch.geometricExtents.max.x).toBeCloseTo(1400)
    expect(hatch.area).toBeCloseTo(700000)

    command.undo()
    expect(line.endPoint.x).toBeCloseTo(1000)
    expect(rect.getPoint2dAt(1).x).toBeCloseTo(1000)
    expect(hatch.geometricExtents.max.x).toBeCloseTo(1000)
    expect(hatch.area).toBeCloseTo(500000)
  })
})
