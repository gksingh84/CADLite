import { AcDbDatabase, AcDbLeader, AcGePoint3d } from '@mlightcad/data-model'
import { describe, expect, it } from 'vitest'
import {
  BLANK_METRIC_DXF,
  createArrowEntity,
  createLinearDimensionEntity,
  createMLeaderEntity,
  getEntityEditableFields,
  makePropertyEditCommand,
  makeScaleArrowsAndLeadersCommand
} from '../src/modules/cad-engine/entity-ops'

function createDb(): AcDbDatabase {
  const db = new AcDbDatabase()
  db.read(new TextEncoder().encode(BLANK_METRIC_DXF).buffer)
  return db
}

describe('Arrow & Leader resizing', () => {
  it('edits MLeader arrowSize, doglegLength (shifting text), and textHeight with Undo/Redo', () => {
    const db = createDb()
    const ms = db.tables.blockTable.modelSpace

    const ml = createMLeaderEntity({ x: 0, y: 0 }, { x: 100, y: 100 }, 'COLUMN C1', 20)
    ms.appendEntity(ml)

    const origArrow = ml.arrowheadSize
    const origDogleg = ml.doglegLength
    const origTextH = ml.textHeight
    const origTextX = ml.textLocation!.x

    const fields = getEntityEditableFields(ml)
    expect(fields.doglegLength).toBeCloseTo(origDogleg, 3)

    const cmd = makePropertyEditCommand(db, ml, {
      arrowSize: origArrow * 1.5,
      doglegLength: origDogleg + 30,
      textHeight: origTextH * 1.25
    })
    cmd.execute()
    expect(ml.arrowheadSize).toBeCloseTo(origArrow * 1.5, 3)
    expect(ml.doglegLength).toBeCloseTo(origDogleg + 30, 3)
    expect(ml.leaders[0].doglegLength).toBeCloseTo(origDogleg + 30, 3)
    expect(ml.textHeight).toBeCloseTo(origTextH * 1.25, 3)
    expect(ml.textLocation!.x).toBeCloseTo(origTextX + 30, 3)

    cmd.undo()
    expect(ml.arrowheadSize).toBeCloseTo(origArrow, 3)
    expect(ml.doglegLength).toBeCloseTo(origDogleg, 3)
    expect(ml.textHeight).toBeCloseTo(origTextH, 3)
    expect(ml.textLocation!.x).toBeCloseTo(origTextX, 3)
  })

  it('edits classic AcDbLeader arrowSize and textHeight via DSTYLE overrides with Undo', () => {
    const db = createDb()
    const ms = db.tables.blockTable.modelSpace

    const leader = new AcDbLeader()
    leader.dimensionStyle = 'Standard'
    leader.appendVertex(new AcGePoint3d(0, 0, 0))
    leader.appendVertex(new AcGePoint3d(100, 100, 0))
    ms.appendEntity(leader)

    const before = getEntityEditableFields(leader)
    expect(before.arrowSize).toBeGreaterThan(0)

    const cmd = makePropertyEditCommand(db, leader, {
      arrowSize: 18,
      dimScale: 2,
      dimTextHeight: 12
    })
    cmd.execute()
    const after = getEntityEditableFields(leader)
    expect(after.arrowSize).toBeCloseTo(18, 3)
    expect(after.dimScale).toBeCloseTo(2, 3)
    expect(after.dimTextHeight).toBeCloseTo(12, 3)
    expect(leader.resolveArrowHeadSize()).toBeCloseTo(36, 3)

    cmd.undo()
    const undone = getEntityEditableFields(leader)
    expect(undone.arrowSize).toBeCloseTo(before.arrowSize!, 3)
  })

  it('scales ARROW, MLEADER, classic LEADER, and DIMENSION together atomically (+25% / Undo)', () => {
    const db = createDb()
    const ms = db.tables.blockTable.modelSpace

    const arrow = createArrowEntity({ x: 0, y: 0 }, { x: 100, y: 0 }, 10)
    const ml = createMLeaderEntity({ x: 0, y: 20 }, { x: 100, y: 80 }, 'NOTE', 20)
    const leader = new AcDbLeader()
    leader.dimensionStyle = 'Standard'
    leader.appendVertex(new AcGePoint3d(0, 100, 0))
    leader.appendVertex(new AcGePoint3d(80, 140, 0))
    const dim = createLinearDimensionEntity(db, { x: 0, y: 0 }, { x: 500, y: 0 }, { x: 250, y: -60 }, 'H')

    ms.appendEntity(arrow)
    ms.appendEntity(ml)
    ms.appendEntity(leader)
    ms.appendEntity(dim)

    const arrow0 = arrow.arrowheadSize
    const mlArrow0 = ml.arrowheadSize
    const mlDogleg0 = ml.doglegLength
    const leaderArrow0 = getEntityEditableFields(leader).arrowSize!
    const dimArrow0 = getEntityEditableFields(dim).arrowSize!

    const { command, count } = makeScaleArrowsAndLeadersCommand(db, [arrow, ml, leader, dim], 1.25)
    expect(count).toBe(4)

    command.execute()
    expect(arrow.arrowheadSize).toBeCloseTo(arrow0 * 1.25, 3)
    expect(ml.arrowheadSize).toBeCloseTo(mlArrow0 * 1.25, 3)
    expect(ml.doglegLength).toBeCloseTo(mlDogleg0 * 1.25, 3)
    expect(getEntityEditableFields(leader).arrowSize).toBeCloseTo(leaderArrow0 * 1.25, 3)
    expect(getEntityEditableFields(dim).arrowSize).toBeCloseTo(dimArrow0 * 1.25, 3)

    command.undo()
    expect(arrow.arrowheadSize).toBeCloseTo(arrow0, 3)
    expect(ml.arrowheadSize).toBeCloseTo(mlArrow0, 3)
    expect(ml.doglegLength).toBeCloseTo(mlDogleg0, 3)
    expect(getEntityEditableFields(leader).arrowSize).toBeCloseTo(leaderArrow0, 3)
    expect(getEntityEditableFields(dim).arrowSize).toBeCloseTo(dimArrow0, 3)
  })
})
