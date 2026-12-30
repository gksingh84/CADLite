import { describe, expect, it } from 'vitest'
import { suggestCommands } from '../src/modules/command-catalog'

describe('AutoCAD-style command autocomplete catalog', () => {
  it('ranks exact alias matches first', () => {
    expect(suggestCommands('L')[0]?.command).toBe('LINE')
    expect(suggestCommands('PL')[0]?.command).toBe('POLYLINE')
    expect(suggestCommands('CO')[0]?.command).toBe('COPY')
    expect(suggestCommands('PU')[0]?.command).toBe('PURGE')
    expect(suggestCommands('TR')[0]?.command).toBe('TRIM')
    expect(suggestCommands('BE')[0]?.command).toBe('BEDIT')
  })

  it('finds prefix and substring matches across draw/modify/view commands', () => {
    const xl = suggestCommands('XL')
    expect(xl.some((c) => c.command === 'XLINE H')).toBe(true)
    expect(xl.some((c) => c.command === 'XLINE V')).toBe(true)

    const off = suggestCommands('off')
    expect(off[0]?.command).toBe('OFFSET')
  })

  it('suppresses suggestions during numeric or coordinate entry', () => {
    expect(suggestCommands('100,200')).toEqual([])
    expect(suggestCommands('@50,0')).toEqual([])
    expect(suggestCommands('45')).toEqual([])
    expect(suggestCommands('')).toEqual([])
  })
})
