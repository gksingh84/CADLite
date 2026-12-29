import type { LayerInfo } from '../../shared/types'

export class LayerService {
  private layers: LayerInfo[] = []

  setLayers(layers: LayerInfo[]): void {
    this.layers = [...layers]
  }

  getLayers(): LayerInfo[] {
    return [...this.layers]
  }

  setLocalVisibility(layerName: string, visible: boolean): void {
    const target = this.layers.find((l) => l.name === layerName)
    if (target) {
      target.isOff = !visible
    }
  }

  getVisibleCount(): number {
    return this.layers.filter((l) => !l.isOff).length
  }
}
