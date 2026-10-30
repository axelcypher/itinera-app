/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Vite's usual warning threshold, kept for every chunk but the lazily loaded heatmap. */
const CHUNK_WARNING_KB = 500;
/** deck.gl (about 750 kB) only loads when someone opens the map's statistics. */
const LAZY_HEAVY_CHUNKS = ['deckHeatmap'];

/** Vite's chunk size warning, minus the chunks that are big on purpose and only loaded on demand. */
function chunkSizeWarning(): Plugin {
  return {
    name: 'itinera-chunk-size-warning',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk' || LAZY_HEAVY_CHUNKS.includes(chunk.name)) continue;
        const kb = new TextEncoder().encode(chunk.code).length / 1000;
        if (kb > CHUNK_WARNING_KB) this.warn(`${chunk.fileName} is ${Math.round(kb)} kB minified (over ${CHUNK_WARNING_KB} kB)`);
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), chunkSizeWarning()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: false },
      // The MCP endpoint, so the address the app shows for AI assistants works in development too.
      '/mcp': { target: 'http://localhost:8080', changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    // Maps are written for debugging but not referenced from the bundle (and dropped from the image).
    sourcemap: 'hidden',
    // Vite's own warning cannot exempt one chunk; chunkSizeWarning() warns at 500 kB for the others.
    chunkSizeWarningLimit: 4000,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
});
