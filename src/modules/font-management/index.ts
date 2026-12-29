export interface LocalFontCatalogEntry {
  name: string[]
  file: string
}

export class FontManagementService {
  readonly baseUrl = `${import.meta.env.BASE_URL || '/'}cad-data/`
  private catalog: LocalFontCatalogEntry[] = []
  private readonly missingFonts = new Set<string>()

  async loadLocalCatalog(): Promise<LocalFontCatalogEntry[]> {
    try {
      const res = await fetch(`${this.baseUrl}fonts.json`)
      if (!res.ok) return []
      const data = (await res.json()) as unknown
      if (Array.isArray(data)) {
        this.catalog = data as LocalFontCatalogEntry[]
      }
      return this.catalog
    } catch {
      return []
    }
  }

  recordMissingFont(fontName: string): void {
    if (fontName.trim()) {
      this.missingFonts.add(fontName.trim())
    }
  }

  getMissingFonts(): string[] {
    return [...this.missingFonts]
  }

  getCatalog(): LocalFontCatalogEntry[] {
    return [...this.catalog]
  }
}
