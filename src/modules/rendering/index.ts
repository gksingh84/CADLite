import type { ViewInteractionMode } from '../../shared/types'

export class RenderingStateService {
  mode: ViewInteractionMode = 'select'
  gridVisible = true
  crosshairVisible = true
  osnapEnabled = false
  orthoEnabled = false

  async toggleFullscreen(element: HTMLElement): Promise<boolean> {
    if (document.fullscreenElement) {
      await document.exitFullscreen()
      return false
    }
    await element.requestFullscreen()
    return true
  }
}
