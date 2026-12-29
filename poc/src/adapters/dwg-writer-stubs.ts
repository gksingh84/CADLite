import type { DwgWriteProbeResult, DwgWriterAdapter } from '../core/contracts'

/**
 * Placeholder adapter for ODA Drawings inWEB SDK.
 * NO ODA API functions are invented or mocked here.
 * Actual implementation requires licensed ODA Drawings inWEB SDK artifacts,
 * official JavaScript/WASM API documentation from the ODA member portal,
 * and resolution of the ProtectionServer offline deployment requirement.
 */
export class OdaInWebDwgWriterAdapter implements DwgWriterAdapter {
  readonly id = 'oda-drawings-inweb'
  readonly displayName = 'ODA Drawings inWEB SDK (Not Integrated)'
  readonly license = 'Commercial (ODA Sustaining Membership: $7,500 yr 1 / $4,500 yr 2+)'

  async probe(): Promise<DwgWriteProbeResult> {
    return {
      routeName: this.displayName,
      license: this.license,
      available: false,
      supportsOfflineBrowser: 'Requires verification — ODA docs reference a companion ProtectionServer (.NET) to validate tokens and serve DrawingWeb.js/.wasm.',
      supportsR2018Save: 'Supported by ODA Drawings SDK family (R12–R2025); unverified in our app without licensed SDK binary.',
      details:
        'Commercial SDK not present in workspace. Stage 0 does NOT invent API calls or advertise DWG saving. Obtain 60-day ODA evaluation SDK to validate offline standalone WASM execution and round-trip fidelity in AutoCAD/BricsCAD.'
    }
  }

  async write(_buffer: unknown, _targetVersion: string): Promise<never> {
    throw new Error(
      'Native DWG writing is not integrated. ODA Drawings inWEB SDK requires licensing and technical verification before enabling DWG Save.'
    )
  }
}

/**
 * Runtime probe adapter for GNU LibreDWG WASM (@mlightcad/libredwg-web).
 * Evaluates actual exported methods without inventing write APIs and NEVER renames DXF to DWG.
 */
export class LibreDwgWriterProbeAdapter implements DwgWriterAdapter {
  readonly id = 'libredwg-wasm-probe'
  readonly displayName = 'LibreDWG WASM Write Probe (Evaluation Only)'
  readonly license = 'GPL-3.0 (Copyleft — NOT approved for closed-source distribution)'

  async probe(): Promise<DwgWriteProbeResult> {
    const detectedExports: string[] = []
    let available = false
    let details = ''

    try {
      const mod = (await import('@mlightcad/libredwg-web')) as Record<string, unknown>
      for (const [key, val] of Object.entries(mod)) {
        if (val && typeof val === 'function' && key === 'LibreDwg') {
          const protoProps = Object.getOwnPropertyNames(
            (val as { prototype?: object }).prototype ?? {}
          )
          const staticProps = Object.getOwnPropertyNames(val)
          detectedExports.push(
            ...staticProps
              .filter((p) => /write|save|dxf|dwg|encode/i.test(p))
              .map((p) => `LibreDwg.${p}`),
            ...protoProps
              .filter((p) => /write|save|dxf|dwg|encode/i.test(p))
              .map((p) => `LibreDwg.prototype.${p}`)
          )
        } else if (/write|save|encode/i.test(key)) {
          detectedExports.push(key)
        }
      }

      const hasWriteMethod = detectedExports.some((name) => /write|save|encode/i.test(name))
      available = false // Never advertise production DWG saving via GPL-3.0 experimental writer
      details = hasWriteMethod
        ? `Detected potential write/encode symbols in @mlightcad/libredwg-web (${detectedExports.join(', ')}). Upstream LibreDWG write support is stable only for R2000, beta for R2004, unimplemented for R2007, and experimental for R2010+. Blocked for closed-source distribution due to GPL-3.0.`
        : `No public DWG write/save methods detected on @mlightcad/libredwg-web wrapper (${detectedExports.length ? detectedExports.join(', ') : 'none'}).`
    } catch (err) {
      details = `Could not inspect @mlightcad/libredwg-web at runtime: ${err instanceof Error ? err.message : String(err)}`
    }

    return {
      routeName: this.displayName,
      license: this.license,
      available,
      supportsOfflineBrowser: 'Yes (runs locally in Web Worker / WASM, ~10-13 MB binary).',
      supportsR2018Save: 'No (upstream LibreDWG writer is stable only up to R2000; R2007 unsupported; R2010+ experimental).',
      details,
      detectedExports
    }
  }

  async write(_buffer: unknown, _targetVersion: string): Promise<never> {
    throw new Error(
      'LibreDWG DWG writing is disabled in Stage 0: GPL-3.0 copyleft restrictions and limited version fidelity (no reliable R2018 save).'
    )
  }
}
