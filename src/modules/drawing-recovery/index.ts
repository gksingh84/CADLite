import { openDB, type IDBPDatabase } from 'idb'
import type { CadFileFormat, RecentFileEntry } from '../../shared/types'

export interface RecoverySnapshot {
  id: string
  fileName: string
  format: CadFileFormat
  savedAt: number
  sizeBytes: number
  buffer: ArrayBuffer
}

export interface PersistedSessionTab {
  fileName: string
  format: CadFileFormat
  sizeBytes: number
  activeLayout: string
  isDirty: boolean
  savedAt: number
}

export interface PersistedSessionState {
  id: 'active-session'
  activeFileName: string | null
  tabs: PersistedSessionTab[]
  updatedAt: number
}

const DB_NAME = 'cad-lite-local-db'
const DB_VERSION = 2
export const MAX_SNAPSHOT_BYTES = 50 * 1024 * 1024

export class DrawingRecoveryService {
  private dbPromise: Promise<IDBPDatabase> | null = null

  private getDb(): Promise<IDBPDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = openDB(DB_NAME, DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains('recentFiles')) {
            db.createObjectStore('recentFiles', { keyPath: 'id' })
          }
          if (!db.objectStoreNames.contains('snapshots')) {
            db.createObjectStore('snapshots', { keyPath: 'id' })
          }
          if (!db.objectStoreNames.contains('session')) {
            db.createObjectStore('session', { keyPath: 'id' })
          }
        }
      })
    }
    return this.dbPromise
  }

  async recordRecentFile(
    fileName: string,
    format: CadFileFormat,
    sizeBytes: number
  ): Promise<RecentFileEntry[]> {
    try {
      const db = await this.getDb()
      const entry: RecentFileEntry = {
        id: `${fileName}::${sizeBytes}`,
        fileName,
        format,
        sizeBytes,
        lastOpenedAt: Date.now()
      }
      await db.put('recentFiles', entry)
      return this.listRecentFiles()
    } catch {
      return []
    }
  }

  async listRecentFiles(limit = 10): Promise<RecentFileEntry[]> {
    try {
      const db = await this.getDb()
      const all = (await db.getAll('recentFiles')) as RecentFileEntry[]
      return all.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt).slice(0, limit)
    } catch {
      return []
    }
  }

  async saveSnapshot(
    fileName: string,
    format: CadFileFormat,
    buffer: ArrayBuffer
  ): Promise<boolean> {
    try {
      if (buffer.byteLength === 0) {
        console.warn(`[CAD Lite] Refused to snapshot empty/detached buffer for "${fileName}".`)
        return false
      }
      // Avoid bloating IndexedDB with extremely large files.
      if (buffer.byteLength > MAX_SNAPSHOT_BYTES) {
        console.warn(
          `[CAD Lite] "${fileName}" (${buffer.byteLength} bytes) exceeds ${MAX_SNAPSHOT_BYTES} byte local session cap.`
        )
        return false
      }
      const db = await this.getDb()
      const snap: RecoverySnapshot = {
        id: fileName,
        fileName,
        format,
        savedAt: Date.now(),
        sizeBytes: buffer.byteLength,
        buffer: buffer.slice(0)
      }
      await db.put('snapshots', snap)
      return true
    } catch (err) {
      console.warn(`[CAD Lite] Failed to save snapshot for "${fileName}":`, err)
      return false
    }
  }

  async getSnapshot(fileName: string): Promise<RecoverySnapshot | null> {
    try {
      const db = await this.getDb()
      return ((await db.get('snapshots', fileName)) as RecoverySnapshot | undefined) ?? null
    } catch {
      return null
    }
  }

  async listSnapshots(): Promise<RecoverySnapshot[]> {
    try {
      const db = await this.getDb()
      return (await db.getAll('snapshots')) as RecoverySnapshot[]
    } catch {
      return []
    }
  }

  async clearSnapshot(id: string): Promise<void> {
    try {
      const db = await this.getDb()
      await db.delete('snapshots', id)
    } catch {
      // ignore
    }
  }

  async saveSession(
    tabs: PersistedSessionTab[],
    activeFileName: string | null
  ): Promise<boolean> {
    try {
      const db = await this.getDb()
      const record: PersistedSessionState = {
        id: 'active-session',
        activeFileName,
        tabs,
        updatedAt: Date.now()
      }
      await db.put('session', record)
      return true
    } catch (err) {
      console.warn('[CAD Lite] Failed to save session metadata:', err)
      return false
    }
  }

  async loadSession(): Promise<PersistedSessionState | null> {
    try {
      const db = await this.getDb()
      return ((await db.get('session', 'active-session')) as PersistedSessionState | undefined) ?? null
    } catch {
      return null
    }
  }
}
