// A tiny stale-while-revalidate cache. Pages read through useResource so
// revisiting a page renders cached data instantly while a fresh copy loads
// in the background; mutations call invalidate()/setCached() so every view
// of the same data stays consistent without a global store.
import { useCallback, useEffect, useSyncExternalStore } from 'react'

interface Entry {
  data?: unknown
  error?: unknown
  promise?: Promise<unknown> | null
  at?: number
}

const cache = new Map<string, Entry>()
const listeners = new Set<() => void>()
let version = 0

function emit() {
  version++
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function load<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const entry = cache.get(key) || {}
  if (entry.promise) return entry.promise as Promise<T>
  const promise = fetcher()
    .then((data) => {
      cache.set(key, { data, error: null, promise: null, at: Date.now() })
      emit()
      return data
    })
    .catch((error) => {
      cache.set(key, { ...cache.get(key), error, promise: null, at: Date.now() })
      emit()
      throw error
    })
  cache.set(key, { ...entry, promise })
  return promise
}

export function setCached<T>(key: string, updater: T | ((prev: T | undefined) => T)) {
  const entry = cache.get(key)
  const data =
    typeof updater === 'function' ? (updater as (prev: T | undefined) => T)(entry?.data as T | undefined) : updater
  cache.set(key, { ...(entry || {}), data, error: null, at: Date.now() })
  emit()
}

export function getCached<T>(key: string): T | undefined {
  return cache.get(key)?.data as T | undefined
}

/** Marks every entry whose key starts with prefix stale; mounted readers refetch. */
export function invalidate(...prefixes: string[]) {
  for (const [key, entry] of cache) {
    if (prefixes.some((p) => key.startsWith(p))) cache.set(key, { ...entry, at: 0 })
  }
  emit()
}

/** Test helper. */
export function clearCache() {
  cache.clear()
  emit()
}

const STALE_MS = 15_000

export interface Resource<T> {
  data: T | undefined
  error: unknown
  loading: boolean
  refreshing: boolean
  reload: () => Promise<T | undefined>
}

export function useResource<T>(key: string | null, fetcher: () => Promise<T>): Resource<T> {
  useSyncExternalStore(subscribe, () => version)
  const entry = key ? cache.get(key) : undefined

  useEffect(() => {
    if (!key) return
    const e = cache.get(key)
    if (!e || (!e.promise && Date.now() - (e.at || 0) > STALE_MS)) {
      load(key, fetcher).catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, entry?.at])

  const reload = useCallback(() => {
    if (!key) return Promise.resolve(undefined)
    const e = cache.get(key)
    if (e) cache.set(key, { ...e, at: 0, error: null, promise: null })
    return load(key, fetcher)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return {
    data: entry?.data as T | undefined,
    error: entry && entry.data === undefined ? entry.error : null,
    loading: !!key && (!entry || (entry.data === undefined && !entry.error)),
    refreshing: !!(entry?.promise && entry.data !== undefined),
    reload,
  }
}
