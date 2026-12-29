import type { DocumentTabItem, DrawingInfo } from '../../shared/types'

export class DocumentManagementService {
  private tabs: DocumentTabItem[] = []
  private activeInfo: DrawingInfo | null = null

  setTabs(tabs: DocumentTabItem[]): void {
    this.tabs = [...tabs]
  }

  getTabs(): DocumentTabItem[] {
    return [...this.tabs]
  }

  setActiveInfo(info: DrawingInfo | null): void {
    this.activeInfo = info
  }

  getActiveInfo(): DrawingInfo | null {
    return this.activeInfo
  }
}
