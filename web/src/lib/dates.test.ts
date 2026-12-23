import { addDays, addMonths, isValidISODate, monthEnd, monthGrid, parseISODate, relativeDay, toISODate, weekdayLabels } from './dates'

describe('dates', () => {
  it('round-trips local dates without timezone drift', () => {
    expect(toISODate(parseISODate('2026-03-08'))).toBe('2026-03-08')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29')
  })

  it('validates dates', () => {
    expect(isValidISODate('2026-02-28')).toBe(true)
    expect(isValidISODate('2026-02-30')).toBe(false)
    expect(isValidISODate('26-1-1')).toBe(false)
  })

  it('handles months', () => {
    expect(monthEnd('2026-02-10')).toBe('2026-02-28')
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-01')
    expect(addMonths('2026-01-31', -1)).toBe('2025-12-01')
  })

  it('builds a Sunday-first month grid of full weeks', () => {
    const weeks = monthGrid('2026-12-01') // Dec 1, 2026 is a Tuesday
    expect(weeks[0].slice(0, 3)).toEqual([null, null, '2026-12-01'])
    expect(weeks.every((w) => w.length === 7)).toBe(true)
    expect(weeks.flat().filter(Boolean)).toHaveLength(31)
    expect(weekdayLabels()).toHaveLength(7)
  })

  it('describes nearby days relatively', () => {
    const now = new Date(2026, 11, 23, 12)
    expect(relativeDay('2026-12-23', now)).toBe('Today')
    expect(relativeDay('2026-12-22', now)).toBe('Yesterday')
    expect(relativeDay('2026-12-01', now)).toMatch(/Dec/)
  })
})
