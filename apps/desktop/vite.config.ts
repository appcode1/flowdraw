import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { excalidrawPatches } from './build/excalidraw-patches'

export default defineConfig({
  plugins: [excalidrawPatches(), react()],
  base: './',
  optimizeDeps: {
    // Excalidraw's dist must pass through excalidrawPatches(); pre-bundling would bypass it.
    exclude: ['@excalidraw/excalidraw']
  },
  server: { port: 5173, strictPort: true, fs: { allow: ['../..'] } },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 4000,
    sourcemap: false
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts']
  }
} as any)
