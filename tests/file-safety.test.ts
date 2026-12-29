import { describe, expect, it } from 'vitest'
import {
  assertNotRenamingDxfToDwg,
  buildSafeDxfSaveName,
  detectCadFormat
} from '../src/modules/file-management'

describe('file-management safety rules', () => {
  it('accepts only .dwg and .dxf extensions', () => {
    expect(detectCadFormat('plan.dwg')).toBe('dwg')
    expect(detectCadFormat('PLAN.DXF')).toBe('dxf')
    expect(() => detectCadFormat('plan.pdf')).toThrow(/Unsupported/)
  })

  it('never overwrites the original filename automatically', () => {
    expect(buildSafeDxfSaveName('footing.dwg')).toBe('footing-export.dxf')
    expect(buildSafeDxfSaveName('footing.dxf')).toBe('footing-export.dxf')
    expect(buildSafeDxfSaveName('footing.dxf')).not.toBe('footing.dxf')
  })

  it('refuses to rename DXF content to .dwg', () => {
    expect(() => assertNotRenamingDxfToDwg('output.dwg', 'dxf')).toThrow(/Refusing/)
    expect(() => assertNotRenamingDxfToDwg('output.dxf', 'dxf')).not.toThrow()
  })
})
