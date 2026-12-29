import {
  AcDbDatabaseConverterManager,
  AcDbFileType,
  AcDbNativeDxfConverter
} from '@mlightcad/data-model'

/**
 * Ensures MLightCAD's built-in MIT DXF parser is registered for DXF files.
 */
export class DxfReaderAdapter {
  readonly id = 'mlightcad-native-dxf-reader'
  readonly license = 'MIT'
  private registered = false

  ensureRegistered(): void {
    if (this.registered) return
    if (!AcDbDatabaseConverterManager.instance.get(AcDbFileType.DXF)) {
      AcDbDatabaseConverterManager.instance.register(
        AcDbFileType.DXF,
        new AcDbNativeDxfConverter()
      )
    }
    this.registered = true
  }

  validateBuffer(buffer: ArrayBuffer): void {
    if (buffer.byteLength === 0) {
      throw new Error('Selected DXF file is empty (0 bytes).')
    }
  }
}
