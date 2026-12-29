import type { SelectedEntityInfo } from '../../shared/types'

export class SelectionService {
  private selected: SelectedEntityInfo[] = []

  setSelection(entities: SelectedEntityInfo[]): void {
    this.selected = [...entities]
  }

  getSelection(): SelectedEntityInfo[] {
    return [...this.selected]
  }

  getCount(): number {
    return this.selected.length
  }

  clear(): void {
    this.selected = []
  }
}
