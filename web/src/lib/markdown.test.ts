import { countWords, prefixLines, taskProgress, toggleTask, toggleTaskAtLine, wrapSelection } from './markdown'

describe('task lists', () => {
  const md = '# List\n- [ ] one\n- [x] two\n```\n- [ ] not a task\n```\n1. [ ] three'

  it('toggles the n-th task, skipping code fences', () => {
    expect(toggleTask(md, 0)).toContain('- [x] one')
    expect(toggleTask(md, 1)).toContain('- [ ] two')
    expect(toggleTask(md, 2)).toContain('1. [x] three')
    expect(toggleTask(md, 2)).toContain('- [ ] not a task')
    expect(toggleTask(md, 9)).toBe(md)
  })

  it('sets an explicit state', () => {
    expect(toggleTask(md, 1, true)).toContain('- [x] two')
  })

  it('toggles by source line', () => {
    expect(toggleTaskAtLine(md, 1, true)).toContain('- [x] one')
    expect(toggleTaskAtLine(md, 0, true)).toBe(md)
  })

  it('counts progress', () => {
    expect(taskProgress(md)).toEqual({ done: 1, total: 3 })
    expect(taskProgress('no tasks')).toEqual({ done: 0, total: 0 })
  })
})

describe('editing helpers', () => {
  it('wraps a selection or inserts a placeholder', () => {
    expect(wrapSelection({ value: 'say hi now', start: 4, end: 6 }, '**')).toEqual({ value: 'say **hi** now', start: 6, end: 8 })
    const empty = wrapSelection({ value: 'ab', start: 1, end: 1 }, '_')
    expect(empty.value).toBe('a_text_b')
    expect(empty.value.slice(empty.start, empty.end)).toBe('text')
  })

  it('toggles line prefixes across the selection', () => {
    const on = prefixLines({ value: 'one\ntwo\nthree', start: 0, end: 7 }, '- ')
    expect(on.value).toBe('- one\n- two\nthree')
    const off = prefixLines({ value: on.value, start: 0, end: 11 }, '- ')
    expect(off.value).toBe('one\ntwo\nthree')
  })

  it('counts words with letters or numbers only', () => {
    expect(countWords('# Hello - world', '2026 ✓')).toBe(3)
    expect(countWords('')).toBe(0)
  })
})
