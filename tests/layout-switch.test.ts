import { describe, expect, it } from 'vitest'
import {
  AcDbDatabase,
  AcDbDatabaseConverterManager,
  AcDbFileType,
  AcDbNativeDxfConverter
} from '@mlightcad/data-model'
import { BLANK_METRIC_DXF } from '../src/modules/cad-engine/entity-ops'

AcDbDatabaseConverterManager.instance.register(AcDbFileType.DXF, new AcDbNativeDxfConverter())

describe('Model and Layout switching on AcDbDatabase', () => {
  it('lists layouts and toggles currentSpaceId and TILEMODE accurately', async () => {
    const db = new AcDbDatabase()
    await db.read(BLANK_METRIC_DXF, { readOnly: false }, AcDbFileType.DXF)

    const layouts: Array<{ name: string; btrId: string }> = []
    for (const layout of db.objects.layout.newIterator()) {
      layouts.push({ name: layout.layoutName, btrId: layout.blockTableRecordId })
    }

    const model = layouts.find((l) => l.name.toLowerCase() === 'model')
    expect(model).toBeDefined()

    const paper = layouts.find((l) => l.name.toLowerCase() !== 'model')
    if (paper) {
      db.currentSpaceId = paper.btrId
      db.alignTilemodeToCurrentSpace()
      expect(db.tilemode).toBe(0)

      db.currentSpaceId = model!.btrId
      db.alignTilemodeToCurrentSpace()
      expect(db.tilemode).toBe(1)
    } else {
      expect(db.tilemode).toBe(1)
    }
  })
})
