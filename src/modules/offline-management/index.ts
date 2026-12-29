export interface OfflineStatus {
  isOnline: boolean
  serviceWorkerActive: boolean
  offlineReady: boolean
}

export class OfflineManagementService {
  private readonly listeners = new Set<(status: OfflineStatus) => void>()
  private status: OfflineStatus = {
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    serviceWorkerActive: false,
    offlineReady: false
  }

  initialize(): () => void {
    const onOnline = () => this.update({ isOnline: true })
    const onOffline = () => this.update({ isOnline: false })

    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready
        .then((reg) => {
          this.update({
            serviceWorkerActive: Boolean(reg.active),
            offlineReady: Boolean(reg.active)
          })
        })
        .catch(() => {
          this.update({ serviceWorkerActive: false, offlineReady: false })
        })
    }

    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }

  getStatus(): OfflineStatus {
    return { ...this.status }
  }

  subscribe(listener: (status: OfflineStatus) => void): () => void {
    this.listeners.add(listener)
    listener(this.getStatus())
    return () => this.listeners.delete(listener)
  }

  private update(patch: Partial<OfflineStatus>): void {
    this.status = { ...this.status, ...patch }
    for (const cb of this.listeners) {
      cb(this.getStatus())
    }
  }
}
