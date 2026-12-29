import { LibreDwgEvaluationReaderAdapter } from '../adapters/libredwg-reader-adapter'
import { LibreDwgWriterProbeAdapter, OdaInWebDwgWriterAdapter } from '../adapters/dwg-writer-stubs'
import { MLightCadEngineAdapter } from '../adapters/mlightcad-engine-adapter'
import type { CadEngineAdapter } from './contracts'

export function createStage0Engine(options?: { enableEvalDwgReader?: boolean }): CadEngineAdapter {
  const enableEvalDwgReader = options?.enableEvalDwgReader ?? true

  return new MLightCadEngineAdapter({
    dwgReader: enableEvalDwgReader ? new LibreDwgEvaluationReaderAdapter() : null,
    dwgWriters: [new OdaInWebDwgWriterAdapter(), new LibreDwgWriterProbeAdapter()]
  })
}
