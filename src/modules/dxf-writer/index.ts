import type { AcDbDatabase } from '@mlightcad/data-model'
import type { CadWarning, DxfExportResult } from '../../shared/types'
import { ErrorHandlingService } from '../error-handling'
import { assertNotRenamingDxfToDwg, buildSafeDxfSaveName } from '../file-management'

/**
 * Native MIT-licensed DXF writer wrapping @mlightcad/data-model's AcDbDatabase.dxfOut().
 *
 * Includes KI-010 mitigation: reports any unsupported/unknown entities detected in the
 * loaded drawing so users are explicitly warned before saving (never silent removal).
 */
export class DxfWriterAdapter {
  readonly id = 'mlightcad-native-dxfout'
  readonly license = 'MIT'
  private readonly errors: ErrorHandlingService

  constructor(errors = new ErrorHandlingService()) {
    this.errors = errors
  }

  exportDatabase(
    database: AcDbDatabase,
    originalFileName: string,
    unsupportedEntities: Array<{ type: string; count: number; handles: string[] }>
  ): DxfExportResult {
    const outputFileName = buildSafeDxfSaveName(originalFileName)
    assertNotRenamingDxfToDwg(outputFileName, 'dxf')

    const warnings: CadWarning[] = []
    if (unsupportedEntities.length > 0) {
      const summary = unsupportedEntities.map((u) => `${u.type} (${u.count})`).join(', ')
      warnings.push(
        this.errors.createWarning(
          'KI-010_UNSUPPORTED_ENTITY_DROP_RISK',
          'warning',
          `Drawing contains unsupported/proxy entities that dxfOut() may omit: ${summary}. Original file is NOT overwritten — inspect the exported DXF in AutoCAD, BricsCAD, or QCAD.`
        )
      )
    }

    const raw = database.dxfOut(outputFileName, 16, undefined, {
      saveThumbnailImage: false,
      format: 'ascii'
    })
    const content = typeof raw === 'string' ? raw : new TextDecoder().decode(raw)
    const byteLength = new TextEncoder().encode(content).byteLength

    warnings.push(
      this.errors.createWarning(
        'DXF_VERIFY_IN_EXTERNAL_CAD',
        'info',
        'Verify exported DXF drawings in an independent CAD application (AutoCAD, BricsCAD, or QCAD) before production issue.'
      )
    )

    return {
      fileName: outputFileName,
      byteLength,
      content,
      droppedUnsupportedEntities: unsupportedEntities,
      warnings
    }
  }
}
