import type { CadEngineAdapter } from '../../shared/types'
import { LibreDwgWorkerReaderAdapter } from '../dwg-reader'
import { UnavailableDwgWriterAdapter } from '../dwg-writer'
import { MLightCadEngineAdapter } from './mlightcad-engine-adapter'

export function createCadEngineAdapter(): CadEngineAdapter {
  const baseUrl = import.meta.env.BASE_URL || '/'
  return new MLightCadEngineAdapter({
    dwgReader: new LibreDwgWorkerReaderAdapter(`${baseUrl}workers/libredwg-parser-worker.js`),
    dwgWriter: new UnavailableDwgWriterAdapter()
  })
}
