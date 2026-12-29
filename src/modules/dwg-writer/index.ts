import type { DwgWriterAdapter, DwgWriterStatus } from '../../shared/types'

/**
 * Honest Version 1 (Path 2) placeholder for native DWG writing.
 * DWG Save is intentionally disabled until a genuine licensed DWG writer
 * (e.g., ODA Drawings inWEB or desktop SDK) is integrated and independently verified.
 */
export class UnavailableDwgWriterAdapter implements DwgWriterAdapter {
  readonly id = 'dwg-writer-unavailable'
  readonly displayName = 'Native DWG Writer (Not Integrated in V1)'

  getStatus(): DwgWriterStatus {
    return {
      id: this.id,
      displayName: this.displayName,
      available: false,
      reason:
        'Version 1 supports DWG Open + DXF Save only (Path 2). Native DWG saving requires future ODA Drawings SDK integration.'
    }
  }

  async write(_source: unknown, _targetVersion: string): Promise<never> {
    throw new Error(
      'Native DWG saving is not available in Version 1. Export as DXF instead (DXF files are never renamed to .dwg).'
    )
  }
}
