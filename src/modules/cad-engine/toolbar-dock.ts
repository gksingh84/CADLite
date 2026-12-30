export type FloatingToolbarDock = 'right' | 'left' | 'top' | 'bottom' | 'float'

export interface FloatingToolbarState {
  dock: FloatingToolbarDock
  x: number
  y: number
  visible: boolean
}

const STORAGE_KEY = 'cad-lite-ml-toolbar-pos-v1'
const SNAP_THRESHOLD_PX = 76
const EDGE_GAP_PX = 10
const SIDE_TOGGLE_CLEARANCE_PX = 28

const DEFAULT_STATE: FloatingToolbarState = {
  dock: 'right',
  x: 100,
  y: 60,
  visible: true
}

export function loadFloatingToolbarState(): FloatingToolbarState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_STATE }
    const parsed = JSON.parse(raw) as Partial<FloatingToolbarState>
    const dock: FloatingToolbarDock =
      parsed.dock === 'left' ||
      parsed.dock === 'right' ||
      parsed.dock === 'top' ||
      parsed.dock === 'bottom' ||
      parsed.dock === 'float'
        ? parsed.dock
        : 'right'
    return {
      dock,
      x: typeof parsed.x === 'number' && Number.isFinite(parsed.x) ? parsed.x : 100,
      y: typeof parsed.y === 'number' && Number.isFinite(parsed.y) ? parsed.y : 60,
      visible: parsed.visible !== false
    }
  } catch {
    return { ...DEFAULT_STATE }
  }
}

export function saveFloatingToolbarState(state: FloatingToolbarState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // ignore storage errors
  }
}

export function detectToolbarSnapDock(
  leftPx: number,
  topPx: number,
  tbWidth: number,
  tbHeight: number,
  hostWidth: number,
  hostHeight: number
): FloatingToolbarDock {
  const rightDist = hostWidth - (leftPx + tbWidth)
  const bottomDist = hostHeight - (topPx + tbHeight)
  const distances: Array<{ dock: FloatingToolbarDock; dist: number }> = [
    { dock: 'left', dist: leftPx },
    { dock: 'right', dist: rightDist },
    { dock: 'top', dist: topPx },
    { dock: 'bottom', dist: bottomDist }
  ]
  distances.sort((a, b) => a.dist - b.dist)
  if (distances[0].dist <= SNAP_THRESHOLD_PX) {
    return distances[0].dock
  }
  return 'float'
}

/**
 * Enhances MLightCAD's built-in floating `.ml-ex-ui-toolbar` inside `container`
 * so users can drag it anywhere, dock it vertically (Left/Right) or horizontally
 * (Top/Bottom), toggle visibility, and persist placement across page refreshes.
 */
export function attachDraggableToolbarController(
  container: HTMLElement,
  onStateChange?: (state: FloatingToolbarState) => void
): {
  applyState: (patch: Partial<FloatingToolbarState>) => void
  getState: () => FloatingToolbarState
  dispose: () => void
} {
  let state: FloatingToolbarState = loadFloatingToolbarState()
  let attachedEl: HTMLElement | null = null
  let handleEl: HTMLElement | null = null
  let dragging: { pointerId: number; offsetX: number; offsetY: number } | null = null

  const applyLayout = (tb: HTMLElement) => {
    tb.hidden = !state.visible
    tb.style.position = 'absolute'
    tb.style.zIndex = '24'
    tb.style.margin = '0'
    tb.style.maxWidth = 'calc(100% - 20px)'
    tb.style.maxHeight = 'calc(100% - 20px)'
    tb.style.overflow = 'auto'

    const isHorizontal = state.dock === 'top' || state.dock === 'bottom'
    tb.classList.remove('is-vertical', 'is-horizontal', 'is-left', 'is-right', 'is-top', 'is-bottom')
    tb.classList.add(isHorizontal ? 'is-horizontal' : 'is-vertical')
    tb.dataset.cadliteDock = state.dock

    // Reset all edge anchors first
    tb.style.left = 'auto'
    tb.style.right = 'auto'
    tb.style.top = 'auto'
    tb.style.bottom = 'auto'
    tb.style.transform = 'none'

    switch (state.dock) {
      case 'left':
        tb.classList.add('is-left')
        tb.style.left = `${SIDE_TOGGLE_CLEARANCE_PX}px`
        tb.style.top = '50%'
        tb.style.transform = 'translateY(-50%)'
        break
      case 'right':
        tb.classList.add('is-right')
        tb.style.right = `${SIDE_TOGGLE_CLEARANCE_PX}px`
        tb.style.top = '50%'
        tb.style.transform = 'translateY(-50%)'
        break
      case 'top':
        tb.classList.add('is-top')
        tb.style.top = `${EDGE_GAP_PX}px`
        tb.style.left = '50%'
        tb.style.transform = 'translateX(-50%)'
        break
      case 'bottom':
        tb.classList.add('is-bottom')
        tb.style.bottom = `${EDGE_GAP_PX}px`
        tb.style.left = '50%'
        tb.style.transform = 'translateX(-50%)'
        break
      case 'float': {
        tb.classList.add('is-right')
        const rect = container.getBoundingClientRect()
        const maxLeft = Math.max(8, (rect.width || 800) - 56)
        const maxTop = Math.max(8, (rect.height || 600) - 56)
        const clampedX = Math.max(8, Math.min(maxLeft, state.x))
        const clampedY = Math.max(8, Math.min(maxTop, state.y))
        tb.style.left = `${clampedX}px`
        tb.style.top = `${clampedY}px`
        break
      }
    }

    if (handleEl) {
      handleEl.dataset.dock = state.dock
      handleEl.querySelectorAll<HTMLButtonElement>('[data-dock-btn]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.dockBtn === state.dock)
      })
    }
  }

  const updateState = (patch: Partial<FloatingToolbarState>) => {
    state = { ...state, ...patch }
    saveFloatingToolbarState(state)
    if (attachedEl) applyLayout(attachedEl)
    onStateChange?.({ ...state })
  }

  const onPointerMove = (e: PointerEvent) => {
    if (!dragging || !attachedEl || e.pointerId !== dragging.pointerId) return
    const hostRect = container.getBoundingClientRect()
    const tbRect = attachedEl.getBoundingClientRect()
    const nextLeft = Math.max(0, Math.min(hostRect.width - tbRect.width, e.clientX - hostRect.left - dragging.offsetX))
    const nextTop = Math.max(0, Math.min(hostRect.height - tbRect.height, e.clientY - hostRect.top - dragging.offsetY))

    attachedEl.style.right = 'auto'
    attachedEl.style.bottom = 'auto'
    attachedEl.style.transform = 'none'
    attachedEl.style.left = `${nextLeft}px`
    attachedEl.style.top = `${nextTop}px`
  }

  const onPointerUp = (e: PointerEvent) => {
    if (!dragging || !attachedEl || e.pointerId !== dragging.pointerId) return
    const hostRect = container.getBoundingClientRect()
    const tbRect = attachedEl.getBoundingClientRect()
    const leftPx = tbRect.left - hostRect.left
    const topPx = tbRect.top - hostRect.top
    const snapped = detectToolbarSnapDock(
      leftPx,
      topPx,
      tbRect.width,
      tbRect.height,
      hostRect.width,
      hostRect.height
    )
    dragging = null
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerUp)
    updateState({
      dock: snapped,
      x: Math.round(leftPx),
      y: Math.round(topPx)
    })
  }

  const buildHandle = (tb: HTMLElement): HTMLElement => {
    const bar = document.createElement('div')
    bar.className = 'cadlite-tb-drag-bar'
    bar.title = 'Drag to move toolbar — drop near Left, Right, Top, or Bottom edge to dock'

    const grip = document.createElement('span')
    grip.className = 'cadlite-tb-grip'
    grip.textContent = '⋮⋮'
    bar.appendChild(grip)

    const docks: Array<{ id: FloatingToolbarDock; label: string; title: string }> = [
      { id: 'left', label: 'L', title: 'Dock vertically on Left edge' },
      { id: 'right', label: 'R', title: 'Dock vertically on Right edge' },
      { id: 'top', label: 'T', title: 'Dock horizontally on Top edge' },
      { id: 'bottom', label: 'B', title: 'Dock horizontally on Bottom edge' }
    ]
    const btnWrap = document.createElement('div')
    btnWrap.className = 'cadlite-tb-dock-btns'
    for (const d of docks) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'cadlite-tb-dock-btn'
      btn.dataset.dockBtn = d.id
      btn.textContent = d.label
      btn.title = d.title
      btn.addEventListener('pointerdown', (ev) => ev.stopPropagation())
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation()
        updateState({ dock: d.id })
      })
      btnWrap.appendChild(btn)
    }
    bar.appendChild(btnWrap)

    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      const hostRect = container.getBoundingClientRect()
      const tbRect = tb.getBoundingClientRect()
      dragging = {
        pointerId: e.pointerId,
        offsetX: e.clientX - tbRect.left,
        offsetY: e.clientY - tbRect.top
      }
      // Switch to absolute px positioning immediately so drag feels locked to cursor
      tb.style.right = 'auto'
      tb.style.bottom = 'auto'
      tb.style.transform = 'none'
      tb.style.left = `${tbRect.left - hostRect.left}px`
      tb.style.top = `${tbRect.top - hostRect.top}px`

      window.addEventListener('pointermove', onPointerMove)
      window.addEventListener('pointerup', onPointerUp)
      window.addEventListener('pointercancel', onPointerUp)
    })

    return bar
  }

  const tryAttach = () => {
    const tb = container.querySelector('.ml-ex-ui-toolbar') as HTMLElement | null
    if (!tb || tb === attachedEl) return
    attachedEl = tb
    tb.classList.add('cadlite-draggable-ml-toolbar')
    if (!tb.querySelector('.cadlite-tb-drag-bar')) {
      handleEl = buildHandle(tb)
      tb.insertBefore(handleEl, tb.firstChild)
    } else {
      handleEl = tb.querySelector('.cadlite-tb-drag-bar') as HTMLElement
    }
    applyLayout(tb)
  }

  const observer = new MutationObserver(() => tryAttach())
  observer.observe(container, { childList: true, subtree: true })
  tryAttach()

  return {
    applyState: updateState,
    getState: () => ({ ...state }),
    dispose() {
      observer.disconnect()
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
    }
  }
}
