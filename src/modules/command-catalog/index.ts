export interface CommandCatalogEntry {
  command: string
  aliases: string[]
  category: 'Draw' | 'Modify' | 'Blocks' | 'View' | 'Measure' | 'Edit' | 'File' | 'Tools'
  description: string
}

export const COMMAND_CATALOG: CommandCatalogEntry[] = [
  // Draw
  { command: 'LINE', aliases: ['L'], category: 'Draw', description: 'Draw straight line segments' },
  { command: 'POLYLINE', aliases: ['PL', 'PLINE'], category: 'Draw', description: 'Draw connected 2D polyline (C to close)' },
  { command: 'CIRCLE', aliases: ['C'], category: 'Draw', description: 'Draw circle by center and radius' },
  { command: 'ARC', aliases: ['A'], category: 'Draw', description: 'Draw 3-point arc' },
  { command: 'RECTANGLE', aliases: ['REC', 'RECT'], category: 'Draw', description: 'Draw rectangle by opposite corners' },
  { command: 'XLINE H', aliases: ['XLH', 'XL H', 'XL', 'XLINE'], category: 'Draw', description: 'Draw horizontal infinite construction line' },
  { command: 'XLINE V', aliases: ['XLV', 'XL V'], category: 'Draw', description: 'Draw vertical infinite construction line' },
  { command: 'ARROW', aliases: ['AR'], category: 'Draw', description: 'Draw standalone arrow with editable arrowhead size' },
  { command: 'HATCH', aliases: ['H', 'BH', 'BHATCH'], category: 'Draw', description: 'Fill closed boundary with hatch pattern (scale & color editable)' },
  { command: 'TEXT', aliases: ['T', 'DT'], category: 'Draw', description: 'Create single-line text annotation' },
  { command: 'MTEXT', aliases: ['MT'], category: 'Draw', description: 'Create multi-line text annotation' },

  // Modify
  { command: 'MOVE', aliases: ['M'], category: 'Modify', description: 'Move selected objects by base & destination' },
  { command: 'COPY', aliases: ['CO', 'CP'], category: 'Modify', description: 'Copy selected objects' },
  { command: 'ROTATE', aliases: ['RO'], category: 'Modify', description: 'Rotate selected objects around a base point' },
  { command: 'MIRROR', aliases: ['MI'], category: 'Modify', description: 'Create mirrored copy across a line' },
  { command: 'SCALE', aliases: ['SC'], category: 'Modify', description: 'Scale selected objects by factor' },
  { command: 'OFFSET', aliases: ['O'], category: 'Modify', description: 'Create parallel offset of LINE, CIRCLE, or ARC' },
  { command: 'TRIM', aliases: ['TR'], category: 'Modify', description: 'Trim a LINE against cutting edges' },
  { command: 'EXTEND', aliases: ['EX'], category: 'Modify', description: 'Extend a LINE to a boundary edge' },
  { command: 'FILLET', aliases: ['F'], category: 'Modify', description: 'Fillet corner between two LINEs with radius R' },
  { command: 'STRETCH', aliases: ['S', 'STR'], category: 'Modify', description: 'Stretch objects & hatch boundaries inside crossing window' },
  { command: 'MATCHPROP', aliases: ['MA', 'MATCH'], category: 'Modify', description: 'Copy layer, color, linetype, lineweight & text/dim styles' },
  { command: 'DELETE', aliases: ['E', 'ERASE', 'DEL'], category: 'Modify', description: 'Delete selected objects' },
  { command: 'HOLDMOVE', aliases: ['HM'], category: 'Modify', description: 'Click, hold & drag an item to move it' },
  { command: 'HOLDCOPY', aliases: ['HC'], category: 'Modify', description: 'Click, hold & drag an item to place a copy' },

  // Annotations & Dimensions
  { command: 'MLEADER', aliases: ['MLD', 'LEADER', 'LE'], category: 'Measure', description: 'Create AutoCAD-style arrow callout annotation (leader + text)' },
  { command: 'DIMLINEAR', aliases: ['DLI', 'DIMLIN', 'LINEAR'], category: 'Measure', description: 'Create linear horizontal/vertical dimension' },
  { command: 'DIMALIGNED', aliases: ['DAL', 'ALIGNED'], category: 'Measure', description: 'Create aligned dimension between two points' },
  { command: 'DIMANGULAR', aliases: ['DAN', 'ANGULAR'], category: 'Measure', description: 'Create 3-point angular dimension' },
  { command: 'DIMRADIUS', aliases: ['DRA', 'RADIUS'], category: 'Measure', description: 'Create radius dimension on circle or arc' },
  { command: 'DIMDIAMETER', aliases: ['DDI', 'DIAMETER'], category: 'Measure', description: 'Create diameter dimension on circle or arc' },

  // Blocks & Cleanup
  { command: 'BEDIT', aliases: ['BE'], category: 'Blocks', description: 'Open a block definition in the Block Editor' },
  { command: 'BCLOSE', aliases: ['BC'], category: 'Blocks', description: 'Close Block Editor & refresh references' },
  { command: 'PURGE', aliases: ['PU'], category: 'Tools', description: 'Delete unused layers and block definitions' },

  // Edit
  { command: 'UNDO', aliases: ['U'], category: 'Edit', description: 'Undo last modification (Ctrl+Z)' },
  { command: 'REDO', aliases: ['R'], category: 'Edit', description: 'Redo undone modification (Ctrl+Y)' },
  { command: 'SELECT', aliases: ['SEL'], category: 'Edit', description: 'Switch to selection mode' },
  { command: 'CLEAR', aliases: ['CL'], category: 'Edit', description: 'Clear active selection' },

  // View & Navigation
  { command: 'ZE', aliases: ['Z', 'EXTENTS', 'ZOOM E'], category: 'View', description: 'Zoom to full drawing extents' },
  { command: 'ZI', aliases: ['ZOOM IN'], category: 'View', description: 'Zoom in' },
  { command: 'ZO', aliases: ['ZOOM OUT'], category: 'View', description: 'Zoom out' },
  { command: 'ZW', aliases: ['ZOOM WINDOW'], category: 'View', description: 'Zoom to dragged window rectangle' },
  { command: 'PAN', aliases: ['P'], category: 'View', description: 'Switch to Pan mode' },
  { command: 'RESET', aliases: ['RV'], category: 'View', description: 'Reset view & fit extents' },
  { command: 'MODEL', aliases: ['MS'], category: 'View', description: 'Switch to Model space tab' },
  { command: 'LAYOUT', aliases: ['PS'], category: 'View', description: 'Switch to named paper layout (LAYOUT <name>)' },
  { command: 'BG', aliases: ['SWITCHBG'], category: 'View', description: 'Toggle background between Black and White' },
  { command: 'GRID', aliases: ['G'], category: 'View', description: 'Toggle grid overlay visibility' },
  { command: 'ORTHO', aliases: ['F8'], category: 'Tools', description: 'Toggle orthogonal constraint (F8)' },
  { command: 'OSNAP', aliases: ['OS', 'F3'], category: 'Tools', description: 'Toggle Object Snap (F3)' },

  // Measure & Panels
  { command: 'DIST', aliases: ['DI', 'MEASURE'], category: 'Measure', description: 'Measure distance between two points' },
  { command: 'LAYERS', aliases: ['LA'], category: 'Tools', description: 'Toggle Layers panel (Ctrl+2)' },
  { command: 'BLOCKS', aliases: ['BL'], category: 'Blocks', description: 'Show Blocks panel' },
  { command: 'PROPERTIES', aliases: ['PR', 'PROPS'], category: 'Tools', description: 'Toggle Properties panel (Ctrl+1)' },
  { command: 'INFO', aliases: ['DWGINFO'], category: 'Tools', description: 'Show drawing metadata summary' },
  { command: 'HELP', aliases: ['?'], category: 'Tools', description: 'List available commands' },

  // File
  { command: 'NEW', aliases: ['N'], category: 'File', description: 'Create blank metric DXF drawing' },
  { command: 'OPEN', aliases: ['OP'], category: 'File', description: 'Open local DWG or DXF file (Ctrl+O)' },
  { command: 'SAVE', aliases: ['SAVEAS', 'DXF'], category: 'File', description: 'Save As DXF copy (Ctrl+S)' }
]

/**
 * Suggests matching CAD commands ranked by:
 * 1) Exact alias or command match
 * 2) Prefix match on command or alias
 * 3) Substring match on command, alias, or description
 * Returns empty array for coordinate/numeric entries like "100,200" or "@50,0".
 */
export function suggestCommands(query: string, limit = 8): CommandCatalogEntry[] {
  const q = query.trim().toUpperCase()
  if (!q) return []
  // Do not clutter coordinate or numeric input prompts
  if (/^[@+-]?\d/.test(q)) return []

  const scored: Array<{ entry: CommandCatalogEntry; score: number }> = []

  for (const entry of COMMAND_CATALOG) {
    const cmd = entry.command.toUpperCase()
    const aliases = entry.aliases.map((a) => a.toUpperCase())

    let score = 0
    if (cmd === q || aliases.includes(q)) {
      score = 100
    } else if (aliases.some((a) => a.startsWith(q))) {
      score = 80
    } else if (cmd.startsWith(q)) {
      score = 70
    } else if (cmd.includes(q) || aliases.some((a) => a.includes(q))) {
      score = 40
    } else if (entry.description.toUpperCase().includes(q)) {
      score = 15
    }

    if (score > 0) {
      scored.push({ entry, score })
    }
  }

  scored.sort((a, b) => b.score - a.score || a.entry.command.localeCompare(b.entry.command))
  return scored.slice(0, limit).map((s) => s.entry)
}
