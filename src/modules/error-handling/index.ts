import type { CadWarning } from '../../shared/types'

export class ErrorHandlingService {
  private readonly warnings: CadWarning[] = []
  private lastError: string | null = null
  private seq = 0

  createWarning(
    code: string,
    severity: CadWarning['severity'],
    message: string,
    extra?: { entityType?: string; entityHandle?: string }
  ): CadWarning {
    const warning: CadWarning = {
      id: `warn-${++this.seq}`,
      code,
      severity,
      message,
      entityType: extra?.entityType,
      entityHandle: extra?.entityHandle,
      timestamp: Date.now()
    }
    this.warnings.unshift(warning)
    if (this.warnings.length > 200) {
      this.warnings.pop()
    }
    return warning
  }

  captureError(error: unknown, context?: string): string {
    const raw = error instanceof Error ? error.message : String(error)
    const msg = context ? `${context}: ${raw}` : raw
    this.lastError = msg
    this.createWarning('APP_ERROR', 'error', msg)
    return msg
  }

  getWarnings(): CadWarning[] {
    return [...this.warnings]
  }

  getLastError(): string | null {
    return this.lastError
  }

  clearError(): void {
    this.lastError = null
  }

  clearWarnings(): void {
    this.warnings.length = 0
  }
}

export function isUnsupportedEntityType(typeName: string): boolean {
  return /unknown|proxy|custom/i.test(typeName)
}
