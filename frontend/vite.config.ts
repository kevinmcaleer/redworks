import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Same-origin API in dev, exactly as the deployed proxy serves it: no
    // CORS, cookies stay first-party, and it no longer matters which
    // loopback family (IPv4 vs IPv6) each server happened to bind — the
    // browser only ever talks to Vite. 127.0.0.1 explicitly, because
    // uvicorn's default bind is IPv4-only and "localhost" may resolve to
    // ::1 first.
    proxy: {
      '/api': { target: 'http://127.0.0.1:8000', ws: true },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    coverage: {
      include: ['src/**/*.ts', 'src/**/*.tsx'],
      // main.tsx is the ReactDOM bootstrap — nothing to assert that rendering
      // App in a test does not already cover.
      exclude: ['src/main.tsx', 'src/**/*.test.{ts,tsx}'],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
    },
  },
})
