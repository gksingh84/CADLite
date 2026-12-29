import type { AcDbDatabase } from '@mlightcad/data-model'
import type { CadWarning, DxfExportResult } from '../core/contracts'

/**
 * Native MIT-licensed DXF writer backed directly by @mlightcad/data-model's AcDbDatabase.dxfOut().
 *
 * Preserves HEADER extras, TABLES (layers, linetypes, text/dim styles), BLOCKS,
 * ENTITIES (including AcDbUnknownEntity where preserved), OBJECTS (AcDbUnknownObject),
 * XData (with AppId registration), and optional THUMBNAILIMAGE.
 */
export class MLightCadNativeDxfWriter {
  readonly id = 'mlightcad-native-dxfout'
  readonly displayName = 'MLightCAD Native AcDbDatabase.dxfOut (MIT)'
  readonly license = 'MIT'

  exportDatabase(
    database: AcDbDatabase,
    originalFileName: string,
    entityCountsByType: Record<string, number>
  ): DxfExportResult {
    const warnings: CadWarning[] = []
    const skippedEntities: Record<string, number> = {}

    const baseName = originalFileName.replace(/\.(dxf|dwg)$/i, '') || 'drawing'
    const outputFileName = `${baseName}-modified.dxf`

    const raw = database.dxfOut(outputFileName, 16, undefined, {
      saveThumbnailImage: false,
      format: 'ascii'
    })

    const content = typeof raw === 'string' ? raw : new TextDecoder().decode(raw)
    const byteLength = new TextEncoder().encode(content).byteLength

    // Flag proxy/unknown entities explicitly so engineers know what may not round-trip natively.
    for (const [type, count] of Object.entries(entityCountsByType)) {
      if (/unknown|proxy/i.test(type)) {
        warnings.push({
          code: 'DXF_EXPORT_UNSUPPORTED_ENTITY',
          severity: 'warning',
          entityType: type,
          message: `Drawing contains ${count} "${type}" entity/entities. Preserved where raw DXF tags exist; verify in AutoCAD/BricsCAD.`
        })
      }
    }

    warnings.push({
      code: 'DXF_EXPORT_VERIFY_REQUIRED',
      severity: 'info',
      message:
        'Exported DXF must be verified in an independent CAD application (e.g., AutoCAD, BricsCAD, or QCAD) before claiming production compatibility.'
    })

    const exportedEntityCount = Object.values(entityCountsByType).reduce((a, b) => a + b, 0)

    return {
      fileName: outputFileName,
      byteLength,
      content,
      warnings,
      exportedEntityCount,
      skippedEntities
    }
  }
}
