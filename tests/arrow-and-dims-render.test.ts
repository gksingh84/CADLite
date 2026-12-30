import { AcDbDatabase, AcDbMLeader, AcDbMLeaderContentType } from '@mlightcad/data-model'
import { describe, expect, it } from 'vitest'
import {
  BLANK_METRIC_DXF,
  createArrowEntity,
  createLinearDimensionEntity,
  ensureDimArrowResources,
  getEntityEditableFields,
  makeAppendDimensionCommand,
  makePropertyEditCommand
} from '../src/modules/cad-engine/entity-ops'

function createDb(): AcDbDatabase {
  const db = new AcDbDatabase()
  db.read(new TextEncoder().encode(BLANK_METRIC_DXF).buffer)
  return db
}

describe('ARROW command & Dimension arrow resource generation', () => {
  it('ensures arrowhead block and generates populated *D block for dimensions', () => {
    const db = createDb()
    const ms = db.tables.blockTable.modelSpace
    ensureDimArrowResources(db)

    const dim = createLinearDimensionEntity(db, { x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 500, y: -200 })
    const cmd = makeAppendDimensionCommand(db, dim, 'Dim', ms)
    cmd.execute()

    expect(dim.dimBlockId).toBeTruthy()
    const blk = db.tables.blockTable.getAt(dim.dimBlockId!)
    expect(blk).toBeDefined()
    const types = [...blk!.newIterator()].map((e) => e.dxfTypeName || e.type)
    expect(types).toContain('LINE')
    expect(types).toContain('MTEXT')
    expect(types).toContain('INSERT')
  })

  it('creates standalone native ARROW (AcDbMLeader NoneContent) with editable Arrow Size', () => {
    const db = createDb()
    const ms = db.tables.blockTable.modelSpace
    ensureDimArrowResources(db)

    const arrow = createArrowEntity({ x: 0, y: 0 }, { x: 200, y: 0 })
    ms.appendEntity(arrow)

    expect(arrow).toBeInstanceOf(AcDbMLeader)
    expect(arrow.contentType).toBe(AcDbMLeaderContentType.NoneContent)
    const fields = getEntityEditableFields(arrow)
    expect(fields.isArrowOnly).toBe(true)
    expect(fields.arrowSize).toBeGreaterThan(0)

    const editCmd = makePropertyEditCommand(db, arrow, { arrowSize: 55 })
    editCmd.execute()
    expect(arrow.arrowheadSize).toBeCloseTo(55)
    editCmd.undo()
    expect(arrow.arrowheadSize).toBeCloseTo(fields.arrowSize!)
  })
})
