<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type {
  CadDocumentSummary,
  CadEngineAdapter,
  CadLineModificationResult,
  DwgWriteProbeResult,
  DxfExportResult
} from './core/contracts'
import { createStage0Engine } from './core/create-engine'
import {
  SAMPLE_RCC_FOOTING_DXF,
  SAMPLE_RCC_FOOTING_DXF_NAME
} from './samples/rcc-footing-sample'

const viewportRef = ref<HTMLElement | null>(null)
const status = ref('Initializing CAD engine adapter…')
const errorMsg = ref('')
const ready = ref(false)
const busy = ref(false)

const summary = ref<CadDocumentSummary | null>(null)
const lastModification = ref<CadLineModificationResult | null>(null)
const lastExport = ref<DxfExportResult | null>(null)
const dwgProbes = ref<DwgWriteProbeResult[]>([])
const dwgReaderInfo = ref({
  id: 'none',
  displayName: 'Not initialized',
  license: 'N/A',
  isEvaluationOnly: false,
  available: false
})

let engine: CadEngineAdapter | null = null

onMounted(async () => {
  if (!viewportRef.value) return
  try {
    engine = createStage0Engine({ enableEvalDwgReader: true })
    await engine.initialize(viewportRef.value)
    dwgReaderInfo.value = engine.getDwgReaderInfo()
    ready.value = true
    status.value = 'Ready — load the built-in RCC footing DXF or open a local .dxf / .dwg file.'
    await runDwgWriterProbes()
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
    status.value = 'Engine initialization failed.'
  }
})

onBeforeUnmount(() => {
  engine?.dispose()
  engine = null
})

async function loadSampleDxf() {
  if (!engine) return
  busy.value = true
  errorMsg.value = ''
  lastModification.value = null
  lastExport.value = null
  try {
    status.value = `Loading ${SAMPLE_RCC_FOOTING_DXF_NAME}…`
    const buffer = new TextEncoder().encode(SAMPLE_RCC_FOOTING_DXF).buffer
    summary.value = await engine.loadFile(SAMPLE_RCC_FOOTING_DXF_NAME, buffer)
    status.value = `Loaded ${summary.value.fileName} (${summary.value.entityCount} entities in ${summary.value.loadTimeMs} ms).`
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
    status.value = 'Sample DXF load failed.'
  } finally {
    busy.value = false
  }
}

async function onFileSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file || !engine) return

  busy.value = true
  errorMsg.value = ''
  lastModification.value = null
  lastExport.value = null
  try {
    status.value = `Loading ${file.name}…`
    const buffer = await file.arrayBuffer()
    summary.value = await engine.loadFile(file.name, buffer)
    status.value = `Loaded ${summary.value.fileName} (${summary.value.entityCount} entities in ${summary.value.loadTimeMs} ms).`
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
    status.value = `Failed to load ${file.name}.`
  } finally {
    busy.value = false
    input.value = ''
  }
}

function handleModifyFirstLine() {
  if (!engine || !summary.value) return
  errorMsg.value = ''
  try {
    const result = engine.modifyFirstLine(250, 150)
    lastModification.value = result
    summary.value.isDirty = true
    status.value = `Modified LINE (${result.modifiedHandle}) on layer "${result.layer}" by (+250, +150) mm.`
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  }
}

function handleExportDxf() {
  if (!engine || !summary.value) return
  errorMsg.value = ''
  try {
    const result = engine.exportModifiedDxf()
    lastExport.value = result

    // Always download as a new file — never overwrite the original drawing automatically.
    const blob = new Blob([result.content], { type: 'application/dxf' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = result.fileName
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)

    status.value = `Exported ${result.fileName} (${result.byteLength.toLocaleString()} bytes) using native AcDbDatabase.dxfOut.`
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  }
}

function handleZoomExtents() {
  engine?.zoomExtents()
}

async function runDwgWriterProbes() {
  if (!engine) return
  dwgProbes.value = await engine.probeDwgWriters()
}
</script>

<template>
  <div class="layout">
    <header class="topbar">
      <div class="brand">
        <h1>CAD Lite — Stage 0 PoC</h1>
        <span class="badge warn">Eval Only · Offline Local</span>
        <span class="badge">DWG Save: Not Integrated</span>
      </div>

      <div class="actions">
        <button class="primary" :disabled="!ready || busy" @click="loadSampleDxf">
          Load Sample DXF
        </button>

        <label class="file-btn" :aria-disabled="!ready || busy">
          Open DXF / DWG
          <input
            class="sr-only"
            type="file"
            accept=".dxf,.dwg"
            :disabled="!ready || busy"
            @change="onFileSelected"
          />
        </label>

        <button :disabled="!summary || busy" @click="handleZoomExtents">Zoom Extents</button>
        <button :disabled="!summary || busy" @click="handleModifyFirstLine">
          Modify First Line (+250, +150)
        </button>
        <button :disabled="!summary || busy" @click="handleExportDxf">
          Export Modified DXF
        </button>
        <button disabled title="Disabled: no commercially licensed native DWG writer integrated">
          Save DWG (Unavailable)
        </button>
      </div>
    </header>

    <main class="main">
      <section class="viewport-wrap">
        <div ref="viewportRef" class="viewport"></div>
        <div class="overlay-status">{{ status }}</div>
      </section>

      <aside class="sidebar">
        <div v-if="errorMsg" class="notice error">{{ errorMsg }}</div>

        <section class="card">
          <h2>Active DWG Reader Adapter</h2>
          <div class="kv">
            <span class="k">Adapter</span>
            <span class="v">{{ dwgReaderInfo.displayName }}</span>
            <span class="k">License</span>
            <span class="v">{{ dwgReaderInfo.license }}</span>
            <span class="k">Registered</span>
            <span class="v">{{ dwgReaderInfo.available ? 'Yes' : 'No' }}</span>
          </div>
          <div v-if="dwgReaderInfo.isEvaluationOnly" class="notice warning">
            GPL-3.0 evaluation adapter enabled in Web Worker for Stage 0 testing only. Replace
            before closed-source distribution.
          </div>
        </section>

        <section v-if="summary" class="card">
          <h2>Document Summary</h2>
          <div class="kv">
            <span class="k">File</span>
            <span class="v">{{ summary.fileName }}</span>
            <span class="k">Format</span>
            <span class="v">{{ summary.format.toUpperCase() }}</span>
            <span class="k">Units</span>
            <span class="v">{{ summary.units }}</span>
            <span class="k">Entities</span>
            <span class="v">{{ summary.entityCount }}</span>
            <span class="k">Layers</span>
            <span class="v">{{ summary.layers.length }}</span>
            <span class="k">Blocks</span>
            <span class="v">{{ summary.blockNames.length }}</span>
            <span class="k">Load time</span>
            <span class="v">{{ summary.loadTimeMs }} ms</span>
            <span class="k">Modified</span>
            <span class="v">{{ summary.isDirty ? 'Yes (unsaved)' : 'No' }}</span>
          </div>

          <div style="margin-top: 8px">
            <div class="muted" style="margin-bottom: 4px">Entities by type:</div>
            <div class="pill-list">
              <span
                v-for="(count, type) in summary.entityCountsByType"
                :key="type"
                class="pill"
              >
                {{ type }}: {{ count }}
              </span>
            </div>
          </div>

          <div style="margin-top: 8px">
            <div class="muted" style="margin-bottom: 4px">Layers:</div>
            <table class="table-mini">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>ACI</th>
                  <th>State</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="layer in summary.layers" :key="layer.name">
                  <td>{{ layer.name }}</td>
                  <td>{{ layer.colorIndex }}</td>
                  <td>
                    {{ layer.isOff ? 'OFF' : 'ON' }}
                    {{ layer.isFrozen ? '/ FRZ' : '' }}
                    {{ layer.isLocked ? '/ LCK' : '' }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div v-for="(w, idx) in summary.warnings" :key="idx" :class="['notice', w.severity]">
            [{{ w.code }}] {{ w.message }}
          </div>
        </section>

        <section v-if="lastModification" class="card">
          <h2>Last Line Modification</h2>
          <div class="notice ok">
            Handle <code>{{ lastModification.modifiedHandle }}</code> on layer
            <code>{{ lastModification.layer }}</code> moved in memory.
          </div>
          <div class="kv" style="margin-top: 6px">
            <span class="k">Before Start</span>
            <span class="v">
              ({{ lastModification.beforeStart.x.toFixed(1) }},
              {{ lastModification.beforeStart.y.toFixed(1) }})
            </span>
            <span class="k">Before End</span>
            <span class="v">
              ({{ lastModification.beforeEnd.x.toFixed(1) }},
              {{ lastModification.beforeEnd.y.toFixed(1) }})
            </span>
            <span class="k">After Start</span>
            <span class="v">
              ({{ lastModification.afterStart.x.toFixed(1) }},
              {{ lastModification.afterStart.y.toFixed(1) }})
            </span>
            <span class="k">After End</span>
            <span class="v">
              ({{ lastModification.afterEnd.x.toFixed(1) }},
              {{ lastModification.afterEnd.y.toFixed(1) }})
            </span>
          </div>
        </section>

        <section v-if="lastExport" class="card">
          <h2>Last DXF Export</h2>
          <div class="kv">
            <span class="k">Output File</span>
            <span class="v">{{ lastExport.fileName }}</span>
            <span class="k">Size</span>
            <span class="v">{{ lastExport.byteLength.toLocaleString() }} bytes</span>
            <span class="k">Entities</span>
            <span class="v">{{ lastExport.exportedEntityCount }}</span>
          </div>
          <div v-for="(w, idx) in lastExport.warnings" :key="idx" :class="['notice', w.severity]">
            {{ w.message }}
          </div>
        </section>

        <section class="card">
          <h2>Native DWG Writer Routes (Honest Probe)</h2>
          <div v-for="probe in dwgProbes" :key="probe.routeName" class="probe-item">
            <div class="probe-title">
              {{ probe.routeName }} —
              <span :style="{ color: probe.available ? '#22c55e' : '#f59e0b' }">
                {{ probe.available ? 'Available' : 'Unavailable' }}
              </span>
            </div>
            <div class="muted"><strong>License:</strong> {{ probe.license }}</div>
            <div class="muted"><strong>Offline browser:</strong> {{ probe.supportsOfflineBrowser }}</div>
            <div class="muted"><strong>R2018 save:</strong> {{ probe.supportsR2018Save }}</div>
            <div class="muted" style="margin-top: 3px">{{ probe.details }}</div>
            <div v-if="probe.detectedExports?.length" class="pill-list" style="margin-top: 4px">
              <span v-for="exp in probe.detectedExports" :key="exp" class="pill">{{ exp }}</span>
            </div>
          </div>
        </section>
      </aside>
    </main>
  </div>
</template>
