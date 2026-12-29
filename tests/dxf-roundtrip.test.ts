import { describe, expect, it } from 'vitest'
import {
  AcDbDatabase,
  AcDbDatabaseConverterManager,
  AcDbFileType,
  AcDbNativeDxfConverter
} from '@mlightcad/data-model'
import { DxfWriterAdapter } from '../src/modules/dxf-writer'
import { isUnsupportedEntityType } from '../src/modules/error-handling'
import { ENGINEERING_SAMPLE_DXF, ENGINEERING_SAMPLE_NAME } from '../src/samples/engineering-sample-dxf'

AcDbDatabaseConverterManager.instance.register(AcDbFileType.DXF, new AcDbNativeDxfConverter())

describe('DXF all-entities viewer & KI-010 export guard', () => {
  it('reads all 12 required Stage 1 entity types and flags unsupported proxy entity', async () => {
    const db = new AcDbDatabase()
    await db.read(ENGINEERING_SAMPLE_DXF, { readOnly: true }, AcDbFileType.DXF)

    expect(db.insunits).toBe(4)

    const counts: Record<string, number> = {}
    const unsupported: Array<{ type: string; count: number; handles: string[] }> = []

    for (const entity of db.tables.blockTable.modelSpace.newIterator()) {
      const t = entity.dxfTypeName || entity.type
      counts[t] = (counts[t] ?? 0) + 1
      if (isUnsupportedEntityType(t)) {
        unsupported.push({ type: t, count: 1, handles: [entity.objectId] })
      }
    }

    const blocks: string[] = []
    for (const blk of db.tables.blockTable.newIterator()) {
      if (blk.name && !blk.name.startsWith('*')) blocks.push(blk.name)
    }

    expect(blocks).toContain('REBAR_MARK')
    expect(counts.LINE).toBeGreaterThanOrEqual(2)
    expect(counts.LWPOLYLINE).toBeGreaterThanOrEqual(2)
    expect(counts.CIRCLE).toBeGreaterThanOrEqual(1)
    expect(counts.ARC).toBeGreaterThanOrEqual(1)
    expect(counts.ELLIPSE).toBeGreaterThanOrEqual(1)
    expect(counts.SPLINE).toBeGreaterThanOrEqual(1)
    expect(counts.HATCH).toBeGreaterThanOrEqual(1)
    expect(counts.TEXT).toBeGreaterThanOrEqual(1)
    expect(counts.MTEXT).toBeGreaterThanOrEqual(1)
    expect(counts.INSERT).toBeGreaterThanOrEqual(3)
    expect(counts.DIMENSION).toBeGreaterThanOrEqual(1)
    expect(unsupported.some((u) => u.type === 'CUSTOM_STRUCT_PROXY')).toBe(true)

    const writer = new DxfWriterAdapter()
    const exported = writer.exportDatabase(db, ENGINEERING_SAMPLE_NAME, unsupported)
    expect(exported.fileName).toBe('rcc-footing-F1-all-entities-export.dxf')
    expect(exported.fileName).not.toBe(ENGINEERING_SAMPLE_NAME)
    expect(exported.warnings.some((w) => w.code === 'KI-010_UNSUPPORTED_ENTITY_DROP_RISK')).toBe(true)

    // Verify re-import preserves units, block table, and core entities.
    const db2 = new AcDbDatabase()
    await db2.read(exported.content, { readOnly: true }, AcDbFileType.DXF)
    expect(db2.insunits).toBe(4)

    const countsAfter: Record<string, number> = {}
    for (const entity of db2.tables.blockTable.modelSpace.newIterator()) {
      const t = entity.dxfTypeName || entity.type
      countsAfter[t] = (countsAfter[t] ?? 0) + 1
    }
    expect(countsAfter.LINE).toBe(counts.LINE)
    expect(countsAfter.CIRCLE).toBe(counts.CIRCLE)
    expect(countsAfter.INSERT).toBe(counts.INSERT)
    expect(countsAfter.DIMENSION).toBe(counts.DIMENSION)
  })
})
