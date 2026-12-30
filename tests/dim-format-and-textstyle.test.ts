import { AcDbDatabase } from '@mlightcad/data-model'
import { describe, expect, it } from 'vitest'
import {
  BLANK_METRIC_DXF,
  createLinearDimensionEntity,
  createTextEntity,
  ensureTextStyleExists,
  getEntityEditableFields,
  makeAppendDimensionCommand,
  makePropertyEditCommand
} from '../src/modules/cad-engine/entity-ops'
import { formatDimensionValueMm } from '../src/modules/geometry-operations'

function createDb(): AcDbDatabase {
  const db = new AcDbDatabase()
  db.read(new TextEncoder().encode(BLANK_METRIC_DXF).buffer)
  return db
}

describe('Dimension mm precision & Text Style editing', () => {
  it('formats dimensions without decimals for integers and max 2 decimals otherwise', () => {
    expect(formatDimensionValueMm(1000)).toBe('1000')
    expect(formatDimensionValueMm(1000.0)).toBe('1000')
    expect(formatDimensionValueMm(1000.5)).toBe('1000.5')
    expect(formatDimensionValueMm(1000.456)).toBe('1000.46')

    const db = createDb()
    const ms = db.tables.blockTable.modelSpace
    const cases: Array<[number, string]> = [
      [1000, '1000'],
      [1000.5, '1000.5'],
      [1000.456, '1000.46']
    ]
    for (const [len, expected] of cases) {
      const dim = createLinearDimensionEntity(db, { x: 0, y: 0 }, { x: len, y: 0 }, { x: len / 2, y: -200 })
      const cmd = makeAppendDimensionCommand(db, dim, 'Dim', ms)
      cmd.execute()
      const blk = db.tables.blockTable.getAt(dim.dimBlockId!)
      const mtext = [...blk!.newIterator()].find((e) => e.dxfTypeName === 'MTEXT') as
        | { contents?: string }
        | undefined
      expect(mtext?.contents).toBe(expected)
    }
  })

  it('registers and applies text styles (ROMANC, Times New Roman, S3, SIMPLEX, COMPLEX) with Undo/Redo', () => {
    const db = createDb()
    const ms = db.tables.blockTable.modelSpace
    const text = createTextEntity({ x: 0, y: 0 }, 'BEAM B1', 200)
    ms.appendEntity(text)

    for (const style of ['ROMANC', 'Times New Roman', 'S3', 'SIMPLEX', 'COMPLEX']) {
      const resolved = ensureTextStyleExists(db, style)
      expect(resolved.toUpperCase()).toBe(style.toUpperCase())
      expect(db.tables.textStyleTable.getAt(resolved)).toBeDefined()
    }

    const before = getEntityEditableFields(text).textStyle
    const cmd = makePropertyEditCommand(db, text, { textStyle: 'ROMANC' })
    cmd.execute()
    expect(text.styleName.toUpperCase()).toBe('ROMANC')
    expect(getEntityEditableFields(text).textStyle?.toUpperCase()).toBe('ROMANC')

    cmd.undo()
    expect(getEntityEditableFields(text).textStyle).toBe(before)
  })
})
