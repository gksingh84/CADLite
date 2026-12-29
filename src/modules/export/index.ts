import type { CadEngineAdapter, DxfExportResult } from '../../shared/types'
import { saveDxfBlob } from '../file-management'

export class ExportService {
  async saveAsDxf(engine: CadEngineAdapter): Promise<{ savedName: string; result: DxfExportResult }> {
    const result = engine.exportActiveDxf()
    const savedName = await saveDxfBlob(result.fileName, result.content)
    return { savedName, result }
  }

  getDwgExportStatus(engine: CadEngineAdapter) {
    return engine.getDwgWriterStatus()
  }
}
