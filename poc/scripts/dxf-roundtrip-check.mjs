import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  AcDbDatabase,
  AcDbFileType,
  AcDbLine,
  AcDbDatabaseConverterManager,
  AcDbNativeDxfConverter
} from '@mlightcad/data-model'

AcDbDatabaseConverterManager.instance.register(AcDbFileType.DXF, new AcDbNativeDxfConverter())

// Extended AC1015 engineering test fixture:
// layers, LINE, LWPOLYLINE, ARC, CIRCLE, TEXT, BLOCK + INSERT, ALIGNED/LINEAR DIMENSION, and unknown entity.
const SAMPLE_EXTENDED_DXF = `  0
SECTION
  2
HEADER
  9
$ACADVER
  1
AC1015
  9
$INSUNITS
 70
4
  0
ENDSEC
  0
SECTION
  2
TABLES
  0
TABLE
  2
LAYER
 70
6
  0
LAYER
  2
0
 70
0
 62
7
  6
CONTINUOUS
  0
LAYER
  2
S-GRID
 70
0
 62
8
  6
CONTINUOUS
  0
LAYER
  2
S-CONCRETE
 70
0
 62
3
  6
CONTINUOUS
  0
LAYER
  2
S-COLUMN
 70
0
 62
1
  6
CONTINUOUS
  0
LAYER
  2
S-REBAR
 70
0
 62
5
  6
CONTINUOUS
  0
LAYER
  2
S-DIM
 70
0
 62
6
  6
CONTINUOUS
  0
LAYER
  2
S-TEXT
 70
0
 62
2
  6
CONTINUOUS
  0
ENDTAB
  0
ENDSEC
  0
SECTION
  2
BLOCKS
  0
BLOCK
  5
200
  8
0
  2
REBAR_MARK
 70
0
 10
0.0
 20
0.0
 30
0.0
  3
REBAR_MARK
  1

  0
CIRCLE
  5
201
  8
S-REBAR
 10
0.0
 20
0.0
 30
0.0
 40
12.0
  0
LINE
  5
202
  8
S-REBAR
 10
-15.0
 20
0.0
 30
0.0
 11
15.0
 21
0.0
 31
0.0
  0
ENDBLK
  5
203
  8
0
  0
ENDSEC
  0
SECTION
  2
ENTITIES
  0
LINE
  5
100
  8
S-CONCRETE
 10
0.0
 20
0.0
 30
0.0
 11
2000.0
 21
0.0
 31
0.0
  0
LWPOLYLINE
  5
105
  8
S-COLUMN
 90
4
 70
1
 10
800.0
 20
800.0
 10
1200.0
 20
800.0
 10
1200.0
 20
1200.0
 10
800.0
 20
1200.0
  0
ARC
  5
106
  8
S-REBAR
 10
1000.0
 20
1000.0
 30
0.0
 40
150.0
 50
0.0
 51
90.0
  0
CIRCLE
  5
130
  8
S-REBAR
 10
880.0
 20
880.0
 30
0.0
 40
12.0
  0
TEXT
  5
140
  8
S-TEXT
 10
120.0
 20
2120.0
 30
0.0
 40
120.0
  1
RCC FOOTING F1 (2000 x 2000 mm)
  0
INSERT
  5
150
  8
S-REBAR
  2
REBAR_MARK
 10
1120.0
 20
880.0
 30
0.0
 41
1.0
 42
1.0
 43
1.0
 50
0.0
  0
DIMENSION
  5
160
  8
S-DIM
 10
1000.0
 20
-300.0
 30
0.0
 11
1000.0
 20
-300.0
 30
0.0
 70
0
 13
0.0
 23
0.0
 33
0.0
 14
2000.0
 24
0.0
 34
0.0
  1
2000
  0
CUSTOM_STRUCT_PROXY
  5
199
  8
S-COLUMN
 10
500.0
 20
500.0
 30
0.0
 40
99.0
  0
ENDSEC
  0
EOF
`

function summarize(db) {
  const layers = []
  for (const l of db.tables.layerTable.newIterator()) layers.push(l.name)

  const blocks = []
  for (const b of db.tables.blockTable.newIterator()) {
    if (b.name && !b.name.startsWith('*')) blocks.push(b.name)
  }

  const counts = {}
  let total = 0
  let firstLine = null
  for (const e of db.tables.blockTable.modelSpace.newIterator()) {
    total++
    const t = e.dxfTypeName || e.type || 'UNKNOWN'
    counts[t] = (counts[t] ?? 0) + 1
    if (!firstLine && e instanceof AcDbLine) firstLine = e
  }
  return { insunits: db.insunits, layers, blocks, total, counts, firstLine }
}

async function main() {
  const db = new AcDbDatabase()
  await db.read(SAMPLE_EXTENDED_DXF, { readOnly: false }, AcDbFileType.DXF)

  const before = summarize(db)
  if (!before.firstLine) throw new Error('No LINE entity found.')

  const lineBefore = {
    start: { x: before.firstLine.startPoint.x, y: before.firstLine.startPoint.y },
    end: { x: before.firstLine.endPoint.x, y: before.firstLine.endPoint.y }
  }

  before.firstLine.startPoint = { x: lineBefore.start.x + 250, y: lineBefore.start.y + 150, z: 0 }
  before.firstLine.endPoint = { x: lineBefore.end.x + 250, y: lineBefore.end.y + 150, z: 0 }

  const dxfOutStr = db.dxfOut('sample-rcc-footing-F1-modified.dxf', 16, undefined, {
    saveThumbnailImage: false,
    format: 'ascii'
  })

  if (typeof dxfOutStr !== 'string') {
    throw new Error('Expected ASCII DXF string from dxfOut.')
  }

  const outDir = resolve('test-output')
  mkdirSync(outDir, { recursive: true })
  const outPath = resolve(outDir, 'sample-rcc-footing-F1-modified.dxf')
  writeFileSync(outPath, dxfOutStr, 'utf8')

  const db2 = new AcDbDatabase()
  await db2.read(dxfOutStr, { readOnly: true }, AcDbFileType.DXF)
  const after = summarize(db2)

  const rawContainsCustomProxy = dxfOutStr.includes('CUSTOM_STRUCT_PROXY')

  const report = {
    status: 'PASS',
    insunitsBefore: before.insunits,
    insunitsAfter: after.insunits,
    layersBefore: before.layers,
    layersAfter: after.layers,
    blocksBefore: before.blocks,
    blocksAfter: after.blocks,
    entityCountBefore: before.total,
    entityCountAfter: after.total,
    entityCountsBefore: before.counts,
    entityCountsAfter: after.counts,
    customProxyPreservedInExportedDxf: rawContainsCustomProxy,
    firstLineBefore: lineBefore,
    firstLineAfter: after.firstLine
      ? {
          start: { x: after.firstLine.startPoint.x, y: after.firstLine.startPoint.y },
          end: { x: after.firstLine.endPoint.x, y: after.firstLine.endPoint.y }
        }
      : null,
    exportedBytes: Buffer.byteLength(dxfOutStr, 'utf8'),
    outputPath: outPath
  }

  console.log(JSON.stringify(report, null, 2))

  if (
    before.insunits !== after.insunits ||
    !after.firstLine ||
    after.firstLine.startPoint.x !== lineBefore.start.x + 250 ||
    after.firstLine.startPoint.y !== lineBefore.start.y + 150
  ) {
    process.exit(1)
  }
}

main().catch((err) => {
  console.error('ROUNDTRIP FAILED:', err)
  process.exit(1)
})
