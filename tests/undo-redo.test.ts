import { describe, expect, it } from 'vitest'
import { UndoRedoService } from '../src/modules/undo-redo'

describe('UndoRedoService', () => {
  it('supports bounded execute, undo, redo, and redo clearing', () => {
    let value = 0
    const svc = new UndoRedoService(2)

    const add = (delta: number) => ({
      label: `add ${delta}`,
      execute: () => {
        value += delta
      },
      undo: () => {
        value -= delta
      }
    })

    svc.execute(add(10))
    svc.execute(add(5))
    expect(value).toBe(15)
    expect(svc.undo()?.label).toBe('add 5')
    expect(value).toBe(10)
    expect(svc.redo()?.label).toBe('add 5')
    expect(value).toBe(15)

    // Pushing 3rd item drops oldest due to maxDepth=2
    svc.execute(add(2))
    expect(value).toBe(17)
    expect(svc.getDepth()).toEqual({ undo: 2, redo: 0 })
  })
})
