import type { OsnapModeKey, OsnapSettings } from '../../shared/types'

export interface OsnapModeDefinition {
  key: OsnapModeKey
  label: string
  shortCode: string
  color: string
  description: string
}

export const OSNAP_MODE_DEFINITIONS: OsnapModeDefinition[] = [
  {
    key: 'endpoint',
    label: 'Endpoint',
    shortCode: 'END',
    color: '#22c55e',
    description: 'Endpoints of lines, polylines, and arcs'
  },
  {
    key: 'midpoint',
    label: 'Midpoint',
    shortCode: 'MID',
    color: '#4ade80',
    description: 'Midpoints of lines, segments, and arcs'
  },
  {
    key: 'center',
    label: 'Center',
    shortCode: 'CEN',
    color: '#38bdf8',
    description: 'Center of circles, arcs, and ellipses'
  },
  {
    key: 'quadrant',
    label: 'Quadrant',
    shortCode: 'QUA',
    color: '#f59e0b',
    description: '0°, 90°, 180°, 270° points on circles/ellipses'
  },
  {
    key: 'intersection',
    label: 'Intersection',
    shortCode: 'INT',
    color: '#facc15',
    description: 'Intersection between two curves'
  },
  {
    key: 'insertion',
    label: 'Insertion',
    shortCode: 'INS',
    color: '#c084fc',
    description: 'Insertion point of blocks, text, and mtext'
  },
  {
    key: 'node',
    label: 'Node',
    shortCode: 'NOD',
    color: '#fb923c',
    description: 'Point entities and nodes'
  },
  {
    key: 'perpendicular',
    label: 'Perpendicular',
    shortCode: 'PER',
    color: '#2dd4bf',
    description: 'Perpendicular projection from last point'
  },
  {
    key: 'tangent',
    label: 'Tangent',
    shortCode: 'TAN',
    color: '#f472b6',
    description: 'Tangent point on circle or arc from last point'
  },
  {
    key: 'nearest',
    label: 'Nearest',
    shortCode: 'NEA',
    color: '#cbd5e1',
    description: 'Nearest point on curve geometry'
  }
]

export const DEFAULT_OSNAP_MODES: OsnapModeKey[] = [
  'endpoint',
  'midpoint',
  'center',
  'quadrant',
  'intersection',
  'insertion'
]

export const OSNAP_MODE_MAP: Record<OsnapModeKey, OsnapModeDefinition> =
  OSNAP_MODE_DEFINITIONS.reduce(
    (acc, def) => {
      acc[def.key] = def
      return acc
    },
    {} as Record<OsnapModeKey, OsnapModeDefinition>
  )

export class OsnapService {
  private settings: OsnapSettings = {
    enabled: true,
    modes: [...DEFAULT_OSNAP_MODES],
    aperturePx: 14
  }

  getSettings(): OsnapSettings {
    return {
      enabled: this.settings.enabled,
      modes: [...this.settings.modes],
      aperturePx: this.settings.aperturePx
    }
  }

  setEnabled(enabled: boolean): OsnapSettings {
    this.settings.enabled = enabled
    return this.getSettings()
  }

  toggleEnabled(): OsnapSettings {
    return this.setEnabled(!this.settings.enabled)
  }

  toggleMode(mode: OsnapModeKey): OsnapSettings {
    const idx = this.settings.modes.indexOf(mode)
    if (idx >= 0) {
      this.settings.modes.splice(idx, 1)
    } else {
      this.settings.modes.push(mode)
    }
    return this.getSettings()
  }

  setModes(modes: OsnapModeKey[]): OsnapSettings {
    this.settings.modes = [...new Set(modes)]
    return this.getSettings()
  }

  selectAllModes(): OsnapSettings {
    return this.setModes(OSNAP_MODE_DEFINITIONS.map((d) => d.key))
  }

  clearAllModes(): OsnapSettings {
    return this.setModes([])
  }

  setAperturePx(px: number): OsnapSettings {
    this.settings.aperturePx = Math.max(6, Math.min(40, Math.round(px)))
    return this.getSettings()
  }

  getModeDefinition(mode: OsnapModeKey): OsnapModeDefinition {
    return OSNAP_MODE_MAP[mode]
  }
}
