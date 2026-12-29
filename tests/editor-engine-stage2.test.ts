import { describe, expect, it } from 'vitest'
import {
  AcDbCircle,
  AcDbDatabase,
  AcDbDatabaseConverterManager,
  AcDbFileType,
  AcDbLine,
  AcDbNativeDxfConverter,
  AcDbText
} from '@mlightcad/data-model'
import {
  BLANK_METRIC_DXF,
  buildMirrorMatrix,
  buildRotateAboutMatrix,
  buildScaleAboutMatrix,
  buildTranslateMatrix,
  createArcEntity,
  createCircleEntity,
  createLineEntity,
  createMTextEntity,
  createOffsetEntity,
  createPolylineEntity,
  createRectangleEntity,
  createTextEntity,
  makeAppendEntityCommand,
  makeCopyEntitiesCommand,
  makeEraseEntitiesCommand,
  makeExtendLineCommand,
  makePropertyEditCommand,
  makeTransformEntitiesCommand,
  makeTrimLineCommand
} from '../src/modules/cad-engine/entity-ops'
import { UndoRedoService } from '../src/modules/undo-redo'

AcDbDatabaseConverterManager.instance.register(AcDbFileType.DXF, new AcDbNativeDxfConverter())

function countEntities(db: AcDbDatabase): number {
  let n = 0
  for (const _e of db.tables.blockTable.modelSpace.newIterator()) n++
  return n
}

describe('Stage 2 entity operations & Undo/Redo on AcDbDatabase', () => {
  it('draws all 7 entity types, supports undo/redo, and round-trips cleanly via dxfOut', async () => {
    const db = new AcDbDatabase()
    await db.read(BLANK_METRIC_DXF, { readOnly: false }, AcDbFileType.DXF)
    const history = new UndoRedoService(50)

    const line = createLineEntity({ x: 0, y: 0 }, { x: 1000, y: 0 })
    const pl = createPolylineEntity([{ x: 0, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 300 }])
    const circle = createCircleEntity({ x: 500, y: 500 }, 150)
    const arc = createArcEntity({ x: 500, y: 500 }, 200, 0, Math.PI / 2)
    const rect = createRectangleEntity({ x: 0, y: 400 }, { x: 300, y: 700 })
    const text = createTextEntity({ x: 50, y: 50 }, 'BEAM B1', 100)
    const mtext = createMTextEntity({ x: 600, y: 100 }, 'M25 / Fe500', 80)

    for (const [e, label] of [
      [line, 'Draw LINE'],
      [pl, 'Draw POLYLINE'],
      [circle, 'Draw CIRCLE'],
      [arc, 'Draw ARC'],
      [rect, 'Draw RECTANGLE'],
      [text, 'Draw TEXT'],
      [mtext, 'Draw MTEXT']
    ] as const) {
      history.execute(makeAppendEntityCommand(db, e, label))
    }

    expect(countEntities(db)).toBe(7)

    // Undo and redo last entity
    history.undo()
    expect(countEntities(db)).toBe(6)
    history.redo()
    expect(countEntities(db)).toBe(7)

    // Export and re-parse to prove zero database corruption
    const dxf = db.dxfOut('stage2-test.dxf', 16, undefined, { format: 'ascii' })
    expect(typeof dxf).toBe('string')
    const db2 = new AcDbDatabase()
    await db2.read(dxf as string, { readOnly: true }, AcDbFileType.DXF)
    expect(countEntities(db2)).toBe(7)
    expect(db2.insunits).toBe(4)
  })

  it('executes MOVE, COPY, ROTATE, MIRROR, SCALE, OFFSET, TRIM, EXTEND, DELETE & property edits with Undo/Redo', async () => {
    const db = new AcDbDatabase()
    await db.read(BLANK_METRIC_DXF, { readOnly: false }, AcDbFileType.DXF)
    const history = new UndoRedoService(50)

    const line = createLineEntity({ x: 0, y: 0 }, { x: 100, y: 0 })
    const cutter = createLineEntity({ x: 50, y: -50 }, { x: 50, y: 50 })
    const circle = createCircleEntity({ x: 0, y: 0 }, 40)
    const text = createTextEntity({ x: 10, y: 10 }, 'OLD', 20)

    history.execute(makeAppendEntityCommand(db, line, 'LINE'))
    history.execute(makeAppendEntityCommand(db, cutter, 'CUTTER'))
    history.execute(makeAppendEntityCommand(db, circle, 'CIRCLE'))
    history.execute(makeAppendEntityCommand(db, text, 'TEXT'))

    // MOVE + Undo
    history.execute(makeTransformEntitiesCommand(db, [line], buildTranslateMatrix(20, 30), 'MOVE'))
    expect(line.startPoint.x).toBeCloseTo(20, 4)
    expect(line.startPoint.y).toBeCloseTo(30, 4)
    history.undo()
    expect(line.startPoint.x).toBeCloseTo(0, 4)
    expect(line.startPoint.y).toBeCloseTo(0, 4)

    // COPY
    const copied = line.getTransformedCopy(buildTranslateMatrix(0, 100))
    history.execute(makeCopyEntitiesCommand(db, [copied], 'COPY'))
    expect(countEntities(db)).toBe(5)

    // ROTATE 90° + Undo
    history.execute(makeTransformEntitiesCommand(db, [line], buildRotateAboutMatrix({ x: 0, y: 0 }, 90), 'ROTATE'))
    expect(line.endPoint.x).toBeCloseTo(0, 4)
    expect(line.endPoint.y).toBeCloseTo(100, 4)
    history.undo()
    expect(line.endPoint.x).toBeCloseTo(100, 4)

    // MIRROR
    const mirrorMat = buildMirrorMatrix({ x: 0, y: 0 }, { x: 0, y: 100 })!
    const mirrored = line.getTransformedCopy(mirrorMat) as AcDbLine
    expect(mirrored.endPoint.x).toBeCloseTo(-100, 4)

    // SCALE 2× + Undo
    history.execute(makeTransformEntitiesCommand(db, [circle], buildScaleAboutMatrix({ x: 0, y: 0 }, 2), 'SCALE'))
    expect((circle as AcDbCircle).radius).toBeCloseTo(80, 4)
    history.undo()
    expect((circle as AcDbCircle).radius).toBeCloseTo(40, 4)

    // OFFSET
    const off = createOffsetEntity(line, { x: 50, y: 20 }, 15) as AcDbLine
    expect(off.startPoint.y).toBeCloseTo(15, 4)

    // TRIM + Undo
    const trimCmd = makeTrimLineCommand(db, line, { x: 20, y: 0 })!
    history.execute(trimCmd)
    expect(line.endPoint.x).toBeCloseTo(50, 4)
    history.undo()
    expect(line.endPoint.x).toBeCloseTo(100, 4)

    // EXTEND + Undo
    const shortLine = createLineEntity({ x: 0, y: 0 }, { x: 20, y: 0 })
    history.execute(makeAppendEntityCommand(db, shortLine, 'SHORT'))
    const extCmd = makeExtendLineCommand(db, shortLine, { x: 18, y: 0 })!
    history.execute(extCmd)
    expect(shortLine.endPoint.x).toBeCloseTo(50, 4)
    history.undo()
    expect(shortLine.endPoint.x).toBeCloseTo(20, 4)

    // Property edit + Undo
    history.execute(makePropertyEditCommand(db, text, { textContent: 'NEW', textHeight: 50 }))
    expect((text as AcDbText).textString).toBe('NEW')
    expect((text as AcDbText).height).toBe(50)
    history.undo()
    expect((text as AcDbText).textString).toBe('OLD')
    expect((text as AcDbText).height).toBe(20)

    // DELETE + Undo
    const beforeDel = countEntities(db)
    history.execute(makeEraseEntitiesCommand(db, [shortLine]))
    expect(countEntities(db)).toBe(beforeDel - 1)
    history.undo()
    expect(countEntities(db)).toBe(beforeDel)
  })
})
