/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// Emits dist/sw.js from src/sw.js with the list of files to precache and a
// version derived from them, so every deploy gets a fresh app-shell cache
// and stale hashed assets are cleaned up.
function serviceWorker(): Plugin {
  const publicFiles = (dir: string, prefix = ''): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? publicFiles(join(dir, e.name), `${prefix}/${e.name}`) : [`${prefix}/${e.name}`],
    )
  return {
    name: 'journal-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const built = Object.keys(bundle)
        .filter((f) => !f.endsWith('.map') && f !== 'index.html')
        .map((f) => `/${f}`)
      const precache = ['/', ...built, ...publicFiles('public').filter((f) => f !== '/robots.txt')].sort()
      const version = createHash('sha256').update(precache.join('\n')).digest('hex').slice(0, 12)
      const source = readFileSync('src/sw.js', 'utf8')
        .replace("const VERSION = '__VERSION__'", `const VERSION = ${JSON.stringify(version)}`)
        .replace('const PRECACHE = __PRECACHE__', `const PRECACHE = ${JSON.stringify(precache)}`)
      if (/const (VERSION|PRECACHE) = .*__(VERSION|PRECACHE)__/.test(source)) {
        this.error('sw.js placeholders were not substituted')
      }
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

// In production the Go server serves dist/ (embedded) and the API from the
// same origin behind the SSO gate. The dev server proxies /api to the Go
// backend and injects the identity header the gate would add.
const apiTarget = process.env.API_PROXY_TARGET || 'http://localhost:8080'
const devUser = process.env.DEV_USER || 'dev-user'

export default defineConfig({
  plugins: [react(), serviceWorker()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-dom/client', 'react-router'],
          markdown: ['react-markdown', 'remark-gfm'],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        headers: { 'X-Auth-Request-User': devUser, 'X-Auth-Request-Email': `${devUser}@example.com` },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
    restoreMocks: true,
  },
})
