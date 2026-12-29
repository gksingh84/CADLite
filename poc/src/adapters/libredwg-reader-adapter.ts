import { AcDbDatabaseConverterManager, AcDbFileType } from '@mlightcad/data-model'
import type { DwgReaderAdapter } from '../core/contracts'

/**
 * Stage 0 evaluation-only DWG reader adapter backed by @mlightcad/libredwg-converter.
 *
 * LICENSE NOTICE:
 * @mlightcad/libredwg-converter and @mlightcad/libredwg-web are GPL-3.0.
 * This adapter is isolated inside a Web Worker purely for Stage 0 feasibility evaluation
 * and MUST NOT be included in a closed-source commercial distribution without resolving
 * GPL-3.0 license obligations or replacing it with a commercially licensed adapter
 * (e.g. @mlightcad/dwg-converter or ODA Drawings inWEB SDK).
 */
export class LibreDwgEvaluationReaderAdapter implements DwgReaderAdapter {
  readonly id = 'libredwg-converter-eval'
  readonly displayName = 'LibreDWG WASM Converter (Web Worker)'
  readonly license = 'GPL-3.0 (Evaluation Only)'
  readonly isEvaluationOnly = true

  private registered = false
  private readonly workerUrl: string

  constructor(workerUrl = '/workers/libredwg-parser-worker.js') {
    this.workerUrl = workerUrl
  }

  isAvailable(): boolean {
    return this.registered
  }

  async registerWithEngine(): Promise<void> {
    if (this.registered) return

    // Dynamic import keeps GPL-3.0 code decoupled from core app modules.
    const { AcDbLibreDwgConverter } = await import('@mlightcad/libredwg-converter')
    const converter = new AcDbLibreDwgConverter({
      useWorker: true,
      parserWorkerUrl: this.workerUrl,
      timeout: 60000
    })

    AcDbDatabaseConverterManager.instance.register(AcDbFileType.DWG, converter)
    this.registered = true
  }
}
