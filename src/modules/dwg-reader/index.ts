import { AcDbDatabaseConverterManager, AcDbFileType } from '@mlightcad/data-model'
import type { DwgReaderAdapter } from '../../shared/types'

/**
 * GPL-3.0 Web Worker DWG reader adapter backed by @mlightcad/libredwg-converter.
 * Approved for Version 1 Open Source release (Decision 1).
 * Kept behind DwgReaderAdapter so it can be replaced without touching UI or core modules.
 */
export class LibreDwgWorkerReaderAdapter implements DwgReaderAdapter {
  readonly id = 'libredwg-worker'
  readonly displayName = 'LibreDWG WASM Converter (Web Worker)'
  readonly license = 'GPL-3.0'
  readonly workerUrl: string

  private registered = false

  constructor(workerUrl = '/workers/libredwg-parser-worker.js') {
    this.workerUrl = workerUrl
  }

  isAvailable(): boolean {
    return this.registered
  }

  async register(): Promise<void> {
    if (this.registered) return
    const { AcDbLibreDwgConverter } = await import('@mlightcad/libredwg-converter')
    const converter = new AcDbLibreDwgConverter({
      useWorker: true,
      parserWorkerUrl: this.workerUrl,
      timeout: 120000
    })
    AcDbDatabaseConverterManager.instance.register(AcDbFileType.DWG, converter)
    this.registered = true
  }
}
