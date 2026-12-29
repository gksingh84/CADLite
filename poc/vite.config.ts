import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5173,
    headers: {
      // Optional COOP/COEP headers for testing multi-threaded WASM if needed later
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp'
    }
  },
  optimizeDeps: {
    exclude: ['@mlightcad/libredwg-web']
  },
  build: {
    target: 'es2022',
    sourcemap: true
  }
})
