import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router'
import { Markdown } from './Markdown'
import { MoodPicker } from './MoodPicker'
import { TagInput, normalizeTag } from './TagInput'
import { EntryCard } from './EntryCard'
import type { Mood } from '../lib/types'
import { entry } from '../test/fetchMock'

describe('TagInput', () => {
  function Harness({ initial = [] as string[] }) {
    const [tags, setTags] = useState(initial)
    return (
      <>
        <TagInput value={tags} onChange={setTags} suggestions={['work', 'travel']} />
        <output data-testid="tags">{tags.join(',')}</output>
      </>
    )
  }

  it('adds normalized tags with Enter and comma, without duplicates', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const input = screen.getByLabelText('Add tag')
    await user.type(input, '#Big Ideas{Enter}work,work,')
    expect(screen.getByTestId('tags')).toHaveTextContent('big-ideas,work')
  })

  it('removes with Backspace and the chip button', async () => {
    const user = userEvent.setup()
    render(<Harness initial={['a', 'b', 'c']} />)
    await user.click(screen.getByRole('button', { name: 'Remove tag b' }))
    expect(screen.getByTestId('tags')).toHaveTextContent('a,c')
    await user.type(screen.getByLabelText('Add tag'), '{Backspace}')
    expect(screen.getByTestId('tags')).toHaveTextContent(/^a$/)
  })

  it('normalizes like the server', () => {
    expect(normalizeTag('  #Hello World! ')).toBe('hello-world')
    expect(normalizeTag('---')).toBe('')
  })
})

describe('MoodPicker', () => {
  it('selects and clears a mood as a radio group', async () => {
    const user = userEvent.setup()
    function Harness() {
      const [mood, setMood] = useState<Mood | null>(null)
      return <MoodPicker value={mood} onChange={setMood} />
    }
    render(<Harness />)
    const good = screen.getByRole('radio', { name: 'Good' })
    await user.click(good)
    expect(good).toHaveAttribute('aria-checked', 'true')
    await user.click(good)
    expect(good).toHaveAttribute('aria-checked', 'false')
  })
})

describe('Markdown', () => {
  it('renders GFM safely: no raw HTML, external links isolated', () => {
    render(<Markdown>{'Hello **bold** <img src=x onerror=alert(1)> [link](https://example.com)'}</Markdown>)
    expect(screen.getByText('bold').tagName).toBe('STRONG')
    expect(document.querySelector('img')).toBeNull()
    const link = screen.getByRole('link', { name: 'link' })
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('toggles task checkboxes when editable', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Markdown onChange={onChange}>{'Intro\n\n- [ ] milk\n- [x] eggs'}</Markdown>)
    const boxes = screen.getAllByRole('checkbox')
    expect(boxes).toHaveLength(2)
    expect(boxes[1]).toBeChecked()
    await user.click(boxes[0])
    expect(onChange).toHaveBeenCalledWith('Intro\n\n- [x] milk\n- [x] eggs')
  })

  it('renders read-only checkboxes without onChange', () => {
    render(<Markdown>{'- [ ] milk'}</Markdown>)
    expect(screen.getByRole('checkbox')).toBeDisabled()
  })
})

describe('EntryCard', () => {
  it('titles an untitled entry with its date', () => {
    render(
      <MemoryRouter>
        <EntryCard entry={{ ...entry({ title: '', entry_date: '2026-12-23' }), excerpt: 'x' } as never} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent(/December 23, 2026/)
  })

  it('shows title, highlighted snippet, tags and mood', () => {
    render(
      <MemoryRouter>
        <EntryCard entry={{ ...entry({ title: 'River', tags: ['outdoors'], mood: 5, word_count: 1 }), excerpt: 'x', snippet: 'by the \u0002river\u0003' } as never} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link')).toHaveAttribute('href', '/entries/11111111-1111-4111-8111-111111111111')
    expect(screen.getByText('river').tagName).toBe('MARK')
    expect(screen.getByText('#outdoors')).toBeInTheDocument()
    expect(screen.getByText('Mood: Great')).toBeInTheDocument()
    expect(screen.getByText('1 word')).toBeInTheDocument()
  })
})
