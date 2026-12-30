import { describe, expect, it } from 'vitest'
import {
  AcDbDatabase,
  AcDbDatabaseConverterManager,
  AcDbFileType,
  AcDbLayerTableRecord,
  AcDbNativeDxfConverter
} from '@mlightcad/data-model'
import {
  BLANK_METRIC_DXF,
  createXlineEntity,
  listUserBlocks,
  purgeUnusedResources
} from '../src/modules/cad-engine/entity-ops'
import { ENGINEERING_SAMPLE_DXF } from '../src/samples/engineering-sample-dxf'

AcDbDatabaseConverterManager.instance.register(AcDbFileType.DXF, new AcDbNativeDxfConverter())

describe('PURGE, XLINE, and Block listing', () => {
  it('creates horizontal and vertical AcDbXline construction lines cleanly', async () => {
    const db = new AcDbDatabase()
    await db.read(BLANK_METRIC_DXF, { readOnly: false }, AcDbFileType.DXF)

    const xh = createXlineEntity({ x: 100, y: 250 }, 'H')
    const xv = createXlineEntity({ x: 300, y: 50 }, 'V')
    expect(xh.unitDir.x).toBe(1)
    expect(xh.unitDir.y).toBe(0)
    expect(xv.unitDir.x).toBe(0)
    expect(xv.unitDir.y).toBe(1)

    db.tables.blockTable.modelSpace.appendEntity(xh)
    db.tables.blockTable.modelSpace.appendEntity(xv)

    const dxf = db.dxfOut('xline-test.dxf', 16, undefined, { format: 'ascii' }) as string
    expect(dxf).toContain('XLINE')
  })

  it('purges unused layers while preserving protected and referenced layers/blocks', async () => {
    const db = new AcDbDatabase()
    await db.read(ENGINEERING_SAMPLE_DXF, { readOnly: false }, AcDbFileType.DXF)

    // Add a layer that is not referenced by any entity
    const unused = new AcDbLayerTableRecord()
    unused.name = 'TEMP-UNUSED-LAYER'
    db.tables.layerTable.add(unused)
    expect(db.tables.layerTable.has('TEMP-UNUSED-LAYER')).toBe(true)

    const blocksBefore = listUserBlocks(db)
    expect(blocksBefore.some((b) => b.name === 'REBAR_MARK' && b.referenceCount >= 3)).toBe(true)

    const result = purgeUnusedResources(db)
    expect(result.purgedLayers).toContain('TEMP-UNUSED-LAYER')
    expect(result.purgedLayers).not.toContain('0')
    expect(result.purgedLayers).not.toContain('S-CONCRETE')
    expect(result.purgedBlocks).not.toContain('REBAR_MARK')
    expect(db.tables.layerTable.has('TEMP-UNUSED-LAYER')).toBe(false)
  })
})
