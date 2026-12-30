import { AcDbDatabase, AcDbHatch, AcDbMText } from '@mlightcad/data-model'
import { describe, expect, it } from 'vitest'
import {
  BLANK_METRIC_DXF,
  createCircleEntity,
  createHatchFromEntity,
  createHatchFromPoints,
  createLinearDimensionEntity,
  createRectangleEntity,
  getEntityEditableFields,
  makeAppendDimensionCommand,
  makePropertyEditCommand
} from '../src/modules/cad-engine/entity-ops'

function createDb(): AcDbDatabase {
  const db = new AcDbDatabase()
  db.read(new TextEncoder().encode(BLANK_METRIC_DXF).buffer)
  return db
}

describe('Dimension text above line & HATCH command', () => {
  it('places dimension text above the dimension line (DIMTAD=1) and strips trailing decimal zeros', () => {
    const db = createDb()
    const ms = db.tables.blockTable.modelSpace
    const dim = createLinearDimensionEntity(db, { x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 500, y: -200 })
    const cmd = makeAppendDimensionCommand(db, dim, 'Linear Dim', ms)
    cmd.execute()

    expect(dim.dimensionStyle.dimtad).toBe(1)
    expect(dim.dimensionStyle.dimtih).toBe(0)
    expect(dim.dimensionStyle.dimdec).toBe(2)
    expect(dim.dimensionStyle.dimzin).toBe(8)

    const blk = db.tables.blockTable.getAt(dim.dimBlockId!)
    const mt = [...blk!.newIterator()].find((e) => e instanceof AcDbMText) as AcDbMText | undefined
    expect(mt).toBeDefined()
    expect(mt!.contents).toBe('1000')
    // Text center must sit strictly ABOVE y = -200
    expect(mt!.location.y).toBeGreaterThan(-200)
  })

  it('creates native AcDbHatch from closed rectangle, circle, or polygon and edits pattern/scale/color with Undo/Redo', () => {
    const db = createDb()
    const ms = db.tables.blockTable.modelSpace
    const rect = createRectangleEntity({ x: 0, y: 0 }, { x: 1000, y: 500 })
    const circle = createCircleEntity({ x: 2000, y: 250 }, 200)
    ms.appendEntity(rect)
    ms.appendEntity(circle)

    const hRect = createHatchFromEntity(rect, { patternName: 'AR-CONC', scale: 12, colorIndex: 8 })
    const hCirc = createHatchFromEntity(circle, { patternName: 'SOLID', scale: 1, colorIndex: 1 })
    const hPoly = createHatchFromPoints(
      [
        { x: 0, y: 0 },
        { x: 500, y: 0 },
        { x: 250, y: 400 }
      ],
      { patternName: 'ANSI31', scale: 10, colorIndex: 3 }
    )

    expect(hRect).toBeInstanceOf(AcDbHatch)
    expect(hCirc).toBeInstanceOf(AcDbHatch)
    expect(hPoly).toBeInstanceOf(AcDbHatch)
    expect(hRect!.definitionLines.length).toBeGreaterThan(0)
    expect(hCirc!.isSolidFill).toBe(true)

    ms.appendEntity(hRect!)
    const edit = makePropertyEditCommand(db, hRect!, {
      hatchPattern: 'BRICK',
      hatchScale: 25,
      colorIndex: 1
    })
    edit.execute()
    expect(getEntityEditableFields(hRect!).hatchPattern).toBe('BRICK')
    expect(getEntityEditableFields(hRect!).hatchScale).toBeCloseTo(25)
    expect(hRect!.color.colorIndex).toBe(1)

    edit.undo()
    expect(getEntityEditableFields(hRect!).hatchPattern).toBe('AR-CONC')
    expect(getEntityEditableFields(hRect!).hatchScale).toBeCloseTo(12)
    expect(hRect!.color.colorIndex).toBe(8)
  })
})
