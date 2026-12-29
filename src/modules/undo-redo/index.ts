export interface UndoableCommand {
  readonly label: string
  execute(): void
  undo(): void
}

/**
 * Bounded command-pattern Undo/Redo stack.
 * Ready for Stage 2 geometry editing; Stage 1 is view/inspect only so history stays empty.
 */
export class UndoRedoService {
  private readonly undoStack: UndoableCommand[] = []
  private readonly redoStack: UndoableCommand[] = []
  private readonly maxDepth: number

  constructor(maxDepth = 100) {
    this.maxDepth = Math.max(1, maxDepth)
  }

  execute(command: UndoableCommand): void {
    command.execute()
    this.undoStack.push(command)
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.shift()
    }
    this.redoStack.length = 0
  }

  undo(): UndoableCommand | null {
    const cmd = this.undoStack.pop()
    if (!cmd) return null
    cmd.undo()
    this.redoStack.push(cmd)
    return cmd
  }

  redo(): UndoableCommand | null {
    const cmd = this.redoStack.pop()
    if (!cmd) return null
    cmd.execute()
    this.undoStack.push(cmd)
    return cmd
  }

  canUndo(): boolean {
    return this.undoStack.length > 0
  }

  canRedo(): boolean {
    return this.redoStack.length > 0
  }

  getDepth(): { undo: number; redo: number } {
    return { undo: this.undoStack.length, redo: this.redoStack.length }
  }

  getState(): {
    canUndo: boolean
    canRedo: boolean
    undoLabel: string | null
    redoLabel: string | null
  } {
    return {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      undoLabel: this.undoStack.length > 0 ? this.undoStack[this.undoStack.length - 1].label : null,
      redoLabel: this.redoStack.length > 0 ? this.redoStack[this.redoStack.length - 1].label : null
    }
  }

  clear(): void {
    this.undoStack.length = 0
    this.redoStack.length = 0
  }
}
