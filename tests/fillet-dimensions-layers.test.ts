import { AcCmColor } from '@mlightcad/common'
import {
  AcDb3PointAngularDimension,
  AcDbAlignedDimension,
  AcDbArc,
  AcDbDatabase,
  AcDbDiametricDimension,
  AcDbLayerTableRecord,
  AcDbRadialDimension,
  AcDbRotatedDimension
} from '@mlightcad/data-model'
import { describe, expect, it } from 'vitest'
import {
  BLANK_METRIC_DXF,
  createAlignedDimensionEntity,
  createAngularDimensionEntity,
  createCircleEntity,
  createDiametricDimensionEntity,
  createLineEntity,
  createLinearDimensionEntity,
  createRadialDimensionEntity,
  ensureLinetypeExists,
  makeAppendDimensionCommand,
  makeFilletLinesCommand
} from '../src/modules/cad-engine/entity-ops'
import { computeFilletLines } from '../src/modules/geometry-operations'

function createDb(): AcDbDatabase {
  const db = new AcDbDatabase()
  db.read(new TextEncoder().encode(BLANK_METRIC_DXF).buffer)
  return db
}

describe('FILLET geometry & Undo/Redo', () => {
  it('computes a sharp corner (R=0) and a tangent arc (R=10) on perpendicular lines', () => {
    const segA = { start: { x: 0, y: 0 }, end: { x: 120, y: 0 } }
    const segB = { start: { x: 100, y: -20 }, end: { x: 100, y: 100 } }

    const sharp = computeFilletLines(segA, { x: 50, y: 0 }, segB, { x: 100, y: 50 }, 0)
    expect(sharp.ok).toBe(true)
    expect(sharp.arc).toBeNull()
    expect(sharp.lineA?.end).toEqual({ x: 100, y: 0 })
    expect(sharp.lineB?.end).toEqual({ x: 100, y: 0 })

    const rounded = computeFilletLines(segA, { x: 50, y: 0 }, segB, { x: 100, y: 50 }, 10)
    expect(rounded.ok).toBe(true)
    expect(rounded.arc?.radius).toBeCloseTo(10)
    expect(rounded.arc?.center.x).toBeCloseTo(90)
    expect(rounded.arc?.center.y).toBeCloseTo(10)
    expect(rounded.lineA?.end.x).toBeCloseTo(90)
    expect(rounded.lineA?.end.y).toBeCloseTo(0)
    expect(rounded.lineB?.end.x).toBeCloseTo(100)
    expect(rounded.lineB?.end.y).toBeCloseTo(10)

    const parallel = computeFilletLines(
      { start: { x: 0, y: 0 }, end: { x: 100, y: 0 } },
      { x: 50, y: 0 },
      { start: { x: 0, y: 20 }, end: { x: 100, y: 20 } },
      { x: 50, y: 20 },
      5
    )
    expect(parallel.ok).toBe(false)
  })

  it('executes and undoes fillet on real AcDbLine entities', () => {
    const db = createDb()
    const ms = db.tables.blockTable.modelSpace
    const l1 = createLineEntity({ x: 0, y: 0 }, { x: 100, y: 0 })
    const l2 = createLineEntity({ x: 100, y: 0 }, { x: 100, y: 100 })
    ms.appendEntity(l1)
    ms.appendEntity(l2)

    const res = makeFilletLinesCommand(db, l1, { x: 20, y: 0 }, l2, { x: 100, y: 80 }, 15, ms)
    expect(res.ok).toBe(true)
    expect(res.command).toBeDefined()
    res.command!.execute()

    expect(l1.endPoint.x).toBeCloseTo(85)
    expect(l2.endPoint.y).toBeCloseTo(15)
    const arcs = [...ms.newIterator()].filter((e) => e instanceof AcDbArc)
    expect(arcs.length).toBe(1)

    res.command!.undo()
    expect(l1.endPoint.x).toBeCloseTo(100)
    expect(l2.startPoint.y).toBeCloseTo(0)
    expect(l2.endPoint.y).toBeCloseTo(100)
    expect([...ms.newIterator()].filter((e) => e instanceof AcDbArc).length).toBe(0)
  })
})

describe('Native Dimensions & Layer styling', () => {
  it('creates all 5 native dimension entities with anonymous dim blocks', () => {
    const db = createDb()
    const ms = db.tables.blockTable.modelSpace
    const circle = createCircleEntity({ x: 500, y: 500 }, 150)
    ms.appendEntity(circle)

    const dLin = createLinearDimensionEntity(db, { x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 500, y: -200 }, 'auto')
    const dAli = createAlignedDimensionEntity(db, { x: 0, y: 0 }, { x: 300, y: 400 }, { x: 100, y: 260 })
    const dAng = createAngularDimensionEntity(db, { x: 0, y: 0 }, { x: 300, y: 0 }, { x: 0, y: 300 }, { x: 150, y: 150 })
    const dRad = createRadialDimensionEntity(db, circle, { x: 650, y: 500 })
    const dDia = createDiametricDimensionEntity(db, circle, { x: 650, y: 650 })

    expect(dLin).toBeInstanceOf(AcDbRotatedDimension)
    expect(dAli).toBeInstanceOf(AcDbAlignedDimension)
    expect(dAng).toBeInstanceOf(AcDb3PointAngularDimension)
    expect(dRad).toBeInstanceOf(AcDbRadialDimension)
    expect(dDia).toBeInstanceOf(AcDbDiametricDimension)

    for (const dim of [dLin, dAli, dAng, dRad!, dDia!]) {
      const cmd = makeAppendDimensionCommand(db, dim, 'Test dim', ms)
      cmd.execute()
      expect(dim.dimBlockId).toBeTruthy()
    }
    expect(dLin.measurement).toBeCloseTo(1000)
    expect(dAli.measurement).toBeCloseTo(500)
    expect(dRad!.measurement).toBeCloseTo(150)
    expect(dDia!.measurement).toBeCloseTo(300)
  })

  it('registers standard linetypes and updates layer color/linetype/lineweight', () => {
    const db = createDb()
    const layer = new AcDbLayerTableRecord({ name: 'BEAMS' })
    db.tables.layerTable.add(layer)

    const lt = ensureLinetypeExists(db, 'DASHED')
    expect(lt.toUpperCase()).toBe('DASHED')
    expect(db.tables.linetypeTable.getAt(lt)).toBeDefined()

    const c = new AcCmColor()
    c.colorIndex = 1
    layer.color = c
    layer.linetype = lt
    layer.lineWeight = 35

    expect(layer.color.colorIndex).toBe(1)
    expect(layer.linetype.toUpperCase()).toBe('DASHED')
    expect(layer.lineWeight).toBe(35)
  })
})
