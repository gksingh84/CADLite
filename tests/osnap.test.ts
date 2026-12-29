import { describe, expect, it } from 'vitest'
import { DEFAULT_OSNAP_MODES, OSNAP_MODE_DEFINITIONS, OsnapService } from '../src/modules/osnap'

describe('OsnapService', () => {
  it('initializes with standard CAD engineering snap modes enabled', () => {
    const svc = new OsnapService()
    const s = svc.getSettings()
    expect(s.enabled).toBe(true)
    expect(s.modes).toEqual(DEFAULT_OSNAP_MODES)
    expect(s.aperturePx).toBe(14)
  })

  it('toggles master enable, individual modes, select-all, clear-all, and clamps aperture', () => {
    const svc = new OsnapService()
    expect(svc.toggleEnabled().enabled).toBe(false)
    expect(svc.toggleEnabled().enabled).toBe(true)

    svc.toggleMode('endpoint')
    expect(svc.getSettings().modes).not.toContain('endpoint')
    svc.toggleMode('endpoint')
    expect(svc.getSettings().modes).toContain('endpoint')

    expect(svc.clearAllModes().modes).toEqual([])
    expect(svc.selectAllModes().modes.length).toBe(OSNAP_MODE_DEFINITIONS.length)

    expect(svc.setAperturePx(2).aperturePx).toBe(6)
    expect(svc.setAperturePx(100).aperturePx).toBe(40)
    expect(svc.setAperturePx(18).aperturePx).toBe(18)
  })
})
