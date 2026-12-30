import { AcCmColor } from '@mlightcad/common'
import { AcDbDatabase, AcDbMLeader } from '@mlightcad/data-model'
import { describe, expect, it } from 'vitest'
import {
  BLANK_METRIC_DXF,
  createLineEntity,
  createLinearDimensionEntity,
  createMLeaderEntity,
  createTextEntity,
  getEntityEditableFields,
  makeAppendDimensionCommand,
  makeMatchPropertiesCommand,
  makePropertyEditCommand
} from '../src/modules/cad-engine/entity-ops'

function createDb(): AcDbDatabase {
  const db = new AcDbDatabase()
  db.read(new TextEncoder().encode(BLANK_METRIC_DXF).buffer)
  return db
}

describe('MATCHPROP, MLEADER, and Arrow/Text Properties', () => {
  it('matches layer, color, linetype, lineweight and text height with Undo/Redo', () => {
    const db = createDb()
    const ms = db.tables.blockTable.modelSpace
    const src = createLineEntity({ x: 0, y: 0 }, { x: 100, y: 0 }, '0')
    const red = new AcCmColor()
    red.colorIndex = 1
    src.color = red
    src.lineType = 'DASHED'
    src.lineWeight = 50
    ms.appendEntity(src)

    const dst = createLineEntity({ x: 0, y: 50 }, { x: 100, y: 50 }, '0')
    ms.appendEntity(dst)

    const cmd = makeMatchPropertiesCommand(db, src, dst)
    cmd.execute()
    expect(dst.color.colorIndex).toBe(1)
    expect(dst.lineType).toBe('DASHED')
    expect(dst.lineWeight).toBe(50)

    cmd.undo()
    expect(dst.lineType).toBe('ByLayer')
    expect(dst.lineWeight).toBe(-1)

    // TEXT -> TEXT also matches height
    const tSrc = createTextEntity({ x: 0, y: 0 }, 'A', 250)
    const tDst = createTextEntity({ x: 100, y: 0 }, 'B', 100)
    ms.appendEntity(tSrc)
    ms.appendEntity(tDst)
    const tCmd = makeMatchPropertiesCommand(db, tSrc, tDst)
    tCmd.execute()
    expect(tDst.height).toBeCloseTo(250)
    tCmd.undo()
    expect(tDst.height).toBeCloseTo(100)
  })

  it('edits dimension arrow size, dim scale, text height & override via DSTYLE overrides', () => {
    const db = createDb()
    const ms = db.tables.blockTable.modelSpace
    const dim = createLinearDimensionEntity(db, { x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 500, y: -200 })
    const appendCmd = makeAppendDimensionCommand(db, dim, 'Dim', ms)
    appendCmd.execute()

    const before = getEntityEditableFields(dim)
    expect(before.arrowSize).toBeGreaterThan(0)
    expect(before.dimTextHeight).toBeGreaterThan(0)
    expect(before.dimScale).toBeGreaterThan(0)

    const editCmd = makePropertyEditCommand(db, dim, {
      arrowSize: 60,
      dimTextHeight: 80,
      dimScale: 2,
      dimTextOverride: '1000 TYP'
    })
    editCmd.execute()

    const after = getEntityEditableFields(dim)
    expect(after.arrowSize).toBeCloseTo(60)
    expect(after.dimTextHeight).toBeCloseTo(80)
    expect(after.dimScale).toBeCloseTo(2)
    expect(after.dimTextOverride).toBe('1000 TYP')

    editCmd.undo()
    const reverted = getEntityEditableFields(dim)
    expect(reverted.arrowSize).toBeCloseTo(before.arrowSize!)
    expect(reverted.dimTextHeight).toBeCloseTo(before.dimTextHeight!)
    expect(reverted.dimScale).toBeCloseTo(before.dimScale!)
  })

  it('creates native AcDbMLeader callout and supports editing text/arrow sizes', () => {
    const db = createDb()
    const ms = db.tables.blockTable.modelSpace
    const ml = createMLeaderEntity({ x: 0, y: 0 }, { x: 200, y: 150 }, 'RC BEAM 230x450')
    ms.appendEntity(ml)

    expect(ml).toBeInstanceOf(AcDbMLeader)
    expect(ml.contents).toBe('RC BEAM 230x450')
    expect(ml.numberOfLeaders).toBe(1)
    expect(ml.textHeight).toBeGreaterThan(0)
    expect(ml.arrowheadSize).toBeGreaterThan(0)

    const editCmd = makePropertyEditCommand(db, ml, {
      textContent: 'BEAM B1',
      textHeight: 45,
      arrowSize: 35
    })
    editCmd.execute()
    expect(ml.contents).toBe('BEAM B1')
    expect(ml.textHeight).toBeCloseTo(45)
    expect(ml.arrowheadSize).toBeCloseTo(35)

    editCmd.undo()
    expect(ml.contents).toBe('RC BEAM 230x450')
  })
})
