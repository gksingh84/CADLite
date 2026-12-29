import type { CadFileFormat } from '../../shared/types'

export interface OpenedLocalFile {
  fileName: string
  format: CadFileFormat
  sizeBytes: number
  buffer: ArrayBuffer
}

interface FilePickerAcceptType {
  description: string
  accept: Record<string, string[]>
}

interface SaveFilePickerOptions {
  suggestedName?: string
  types?: FilePickerAcceptType[]
}

interface FileSystemWritable {
  write(data: Blob | ArrayBuffer | string): Promise<void>
  close(): Promise<void>
}

interface FileSystemFileHandleLike {
  getFile(): Promise<File>
  createWritable(): Promise<FileSystemWritable>
}

interface WindowWithFsApi extends Window {
  showOpenFilePicker?: (opts: {
    multiple?: boolean
    types?: FilePickerAcceptType[]
  }) => Promise<FileSystemFileHandleLike[]>
  showSaveFilePicker?: (opts: SaveFilePickerOptions) => Promise<FileSystemFileHandleLike>
}

export function detectCadFormat(fileName: string): CadFileFormat {
  const ext = fileName.split('.').pop()?.toLowerCase()
  if (ext === 'dxf' || ext === 'dwg') {
    return ext
  }
  throw new Error(`Unsupported file format ".${ext ?? ''}". Only .dwg and .dxf files are supported.`)
}

/**
 * Guarantees we NEVER overwrite the original filename automatically
 * and NEVER rename a DXF export to .dwg.
 */
export function buildSafeDxfSaveName(originalFileName: string): string {
  const cleaned = originalFileName.trim().replace(/\.(dxf|dwg)$/i, '') || 'drawing'
  return `${cleaned}-export.dxf`
}

export function assertNotRenamingDxfToDwg(targetFileName: string, contentFormat: CadFileFormat): void {
  if (contentFormat === 'dxf' && /\.dwg$/i.test(targetFileName.trim())) {
    throw new Error(
      'Refusing to save DXF content with a .dwg extension. Native DWG writing is not integrated in Version 1.'
    )
  }
}

export function supportsFileSystemAccessApi(): boolean {
  return typeof window !== 'undefined' && typeof (window as WindowWithFsApi).showOpenFilePicker === 'function'
}

export async function pickLocalCadFilesViaFsApi(): Promise<OpenedLocalFile[] | null> {
  const w = window as WindowWithFsApi
  if (!w.showOpenFilePicker) {
    return null
  }
  const handles = await w.showOpenFilePicker({
    multiple: true,
    types: [
      {
        description: 'CAD Drawings (DWG, DXF)',
        accept: {
          'application/acad': ['.dwg'],
          'application/dxf': ['.dxf'],
          'image/vnd.dxf': ['.dxf']
        }
      }
    ]
  })
  const files: OpenedLocalFile[] = []
  for (const handle of handles) {
    const file = await handle.getFile()
    files.push(await readFileObject(file))
  }
  return files
}

export async function readFileObject(file: File): Promise<OpenedLocalFile> {
  const format = detectCadFormat(file.name)
  const buffer = await file.arrayBuffer()
  return {
    fileName: file.name,
    format,
    sizeBytes: file.size,
    buffer
  }
}

export async function saveDxfBlob(suggestedName: string, dxfText: string): Promise<string> {
  assertNotRenamingDxfToDwg(suggestedName, 'dxf')
  const safeName = /\.dxf$/i.test(suggestedName) ? suggestedName : `${suggestedName}.dxf`
  const blob = new Blob([dxfText], { type: 'application/dxf' })

  const w = window as WindowWithFsApi
  if (w.showSaveFilePicker) {
    const handle = await w.showSaveFilePicker({
      suggestedName: safeName,
      types: [
        {
          description: 'AutoCAD DXF Drawing',
          accept: { 'application/dxf': ['.dxf'] }
        }
      ]
    })
    const writable = await handle.createWritable()
    await writable.write(blob)
    await writable.close()
    return safeName
  }

  // Browser-compatible fallback download
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = safeName
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
  return safeName
}
