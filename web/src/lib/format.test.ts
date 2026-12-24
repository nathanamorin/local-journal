import { dailyPrompt, entryTitle, initials, moodInfo, plural, snippetParts } from './format'

describe('format', () => {
  it('pluralizes', () => {
    expect(plural(1, 'entry', 'entries')).toBe('1 entry')
    expect(plural(1200, 'word')).toBe('1,200 words')
  })

  it('makes initials', () => {
    expect(initials('Ada Lovelace')).toBe('AL')
    expect(initials('grace@example.com')).toBe('G')
  })

  it('maps moods, rounding averages', () => {
    expect(moodInfo(null)).toBeNull()
    expect(moodInfo(4.4)?.label).toBe('Good')
    expect(moodInfo(5)?.label).toBe('Great')
  })

  it('splits search snippets on highlight markers', () => {
    expect(snippetParts('a \u0002dog\u0003 and a \u0002cat\u0003')).toEqual([
      { text: 'a ', match: false },
      { text: 'dog', match: true },
      { text: ' and a ', match: false },
      { text: 'cat', match: true },
    ])
    expect(snippetParts('plain')).toEqual([{ text: 'plain', match: false }])
  })

  it('defaults an entry title to its date', () => {
    expect(entryTitle({ title: 'Trip', entry_date: '2026-12-23' })).toBe('Trip')
    expect(entryTitle({ title: '  ', entry_date: '2026-12-23' })).toMatch(/December 23, 2026/)
  })

  it('picks a stable daily prompt', () => {
    expect(dailyPrompt('2026-12-23')).toBe(dailyPrompt('2026-12-23'))
  })
})
