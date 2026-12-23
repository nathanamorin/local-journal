import '@testing-library/jest-dom/vitest'
import { afterEach, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import { clearCache } from '../lib/resource'

// Node 22+ ships its own (non-functional without a backing file) global
// localStorage that shadows jsdom's; give tests a working in-memory one.
if (typeof globalThis.localStorage?.clear !== 'function') {
  const data = new Map<string, string>()
  const storage: Storage = {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    getItem: (k) => (data.has(k) ? data.get(k)! : null),
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  }
  // Object.keys(localStorage) is used to enumerate drafts.
  const proxy = new Proxy(storage, {
    ownKeys: () => [...data.keys()],
    getOwnPropertyDescriptor: (_, k) =>
      typeof k === 'string' && data.has(k) ? { enumerable: true, configurable: true, value: data.get(k) } : undefined,
  })
  Object.defineProperty(globalThis, 'localStorage', { value: proxy, configurable: true })
  Object.defineProperty(window, 'localStorage', { value: proxy, configurable: true })
}

afterEach(() => {
  cleanup()
  clearCache()
  localStorage.clear()
  vi.unstubAllGlobals()
})

// jsdom lacks these browser APIs.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
}
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
}
window.scrollTo = () => {}
