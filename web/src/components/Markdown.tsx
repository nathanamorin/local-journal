import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { toggleTaskAtLine } from '../lib/markdown'

interface Props {
  children: string
  /** When set, task-list checkboxes are interactive and report the new markdown. */
  onChange?: (markdown: string) => void
  className?: string
}

// Renders user Markdown (GFM: tables, task lists, strikethrough). Raw HTML
// is never rendered, and links open in a new tab without a referrer.
export function Markdown({ children, onChange, className = '' }: Props) {
  const components: Components = {
    a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
    // GFM renders a disabled checkbox inside each task item; we draw our
    // own in <li> (which knows its source line) instead.
    input: ({ node: _node, ...props }) => (props.type === 'checkbox' ? null : <input {...props} />),
    li: ({ node, children: kids, className: cls, ...props }) => {
      const isTask = typeof cls === 'string' && cls.includes('task-list-item')
      if (!isTask || !node) return <li className={cls} {...props}>{kids}</li>
      const box = findCheckbox(node)
      const checked = !!box?.properties?.checked
      const line = (node.position?.start.line ?? 0) - 1
      const label = nodeText(node).trim() || 'Task'
      return (
        <li className={`${cls} ${checked ? 'done' : ''}`} {...props}>
          <input
            type="checkbox"
            className="task-checkbox"
            checked={checked}
            disabled={!onChange}
            aria-label={label}
            onChange={(e) => onChange?.(toggleTaskAtLine(children, line, e.target.checked))}
            onClick={(e) => e.stopPropagation()}
          />
          {kids}
        </li>
      )
    },
  }
  return (
    <div className={`markdown ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} skipHtml>
        {children}
      </ReactMarkdown>
    </div>
  )
}

interface HastNode {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

function nodeText(node: HastNode & { value?: string }): string {
  if (node.type === 'text') return node.value ?? ''
  return (node.children ?? []).map((c) => nodeText(c as HastNode & { value?: string })).join('')
}

function findCheckbox(node: HastNode, depth = 0): HastNode | undefined {
  if (depth > 2) return undefined
  for (const child of node.children ?? []) {
    if (child.type === 'element' && child.tagName === 'input') return child
    if (child.type === 'element' && child.tagName === 'p') {
      const found = findCheckbox(child, depth + 1)
      if (found) return found
    }
  }
  return undefined
}
