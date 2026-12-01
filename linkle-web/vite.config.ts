import { fileURLToPath, URL } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { resolveVendorChunk } from './config/vendorChunks.js'

const backendUrl = process.env.VITE_BACKEND_URL || 'http://localhost:8080'
const apiUrl = process.env.VITE_API_URL || backendUrl
const projectRoot = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  root: projectRoot,
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  define: {
    __VUE_I18N_FULL_INSTALL__: true,
    __VUE_I18N_LEGACY_API__: false,
    __INTLIFY_PROD_DEVTOOLS__: false
  },
  build: {
    outDir: fileURLToPath(new URL('./dist', import.meta.url)),
    rollupOptions: {
      output: {
        manualChunks: resolveVendorChunk
      }
    }
  },
  server: {
    // Temporary browser profiles and acceptance artifacts live here. They can
    // contain locked Chromium files that should never enter the Vite watcher.
    watch: {
      ignored: ['**/.tmp/**']
    },
    proxy: {
      '/api': { target: apiUrl, changeOrigin: true },
      '/ws': { target: backendUrl, ws: true, changeOrigin: true, timeout: 0 },
      '/proxy': { target: backendUrl, changeOrigin: true },
      '/media': { target: backendUrl, changeOrigin: true }
    }
  }
})
