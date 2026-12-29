import { describe, expect, it } from 'vitest'
import { UnavailableDwgWriterAdapter } from '../src/modules/dwg-writer'

describe('UnavailableDwgWriterAdapter (V1 Path 2)', () => {
  it('honestly reports unavailable and rejects write attempts', async () => {
    const adapter = new UnavailableDwgWriterAdapter()
    const status = adapter.getStatus()
    expect(status.available).toBe(false)
    await expect(adapter.write({}, 'AC1032')).rejects.toThrow(/not available in Version 1/)
  })
})
