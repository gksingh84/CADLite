import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'

const base = process.env.GITHUB_PAGES_BASE || '/'

export default defineConfig({
  base,
  plugins: [
    vue(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      manifest: {
        name: 'CAD Lite',
        short_name: 'CAD Lite',
        description: 'Offline browser-based 2D engineering CAD (DWG Open + DXF Save)',
        theme_color: '#0f141b',
        background_color: '#0f141b',
        display: 'standalone',
        start_url: base,
        scope: base,
        icons: []
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,json,wasm,svg,png,woff2,ttf,shx}'],
        maximumFileSizeToCacheInBytes: 15 * 1024 * 1024,
        navigateFallback: `${base}index.html`,
        runtimeCaching: []
      }
    })
  ],
  server: {
    port: 5174,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp'
    }
  },
  preview: {
    port: 4174,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp'
    }
  },
  optimizeDeps: {
    exclude: ['@mlightcad/libredwg-web']
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three/')) {
            return 'vendor-three'
          }
          if (id.includes('node_modules/vue/')) {
            return 'vendor-vue'
          }
          if (id.includes('node_modules/@mlightcad/')) {
            // Keep MLightCAD core packages together to avoid circular chunk warnings (KI-006).
            if (id.includes('libredwg')) {
              return 'dwg-libredwg'
            }
            return 'cad-mlightcad'
          }
          return undefined
        }
      }
    }
  }
})
