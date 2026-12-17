import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

import { cloudflare } from "@cloudflare/vite-plugin";

const buildTimestamp = new Date().toISOString().replace(/[-:T]/g, '').replace(/\.\d{3}Z$/, '')
const appVersion = `${process.env.npm_package_version || '0.1.0'}+${buildTimestamp}`

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  build: {
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (id.includes('@supabase/')) return 'vendor-supabase'
          if (id.includes('@sentry/')) return 'vendor-sentry'
          if (id.includes('@tanstack/react-query') || id.includes('zustand')) return 'vendor-state'
          if (id.includes('react-router') || id.includes('react-dom') || /[\\/]react[\\/]/.test(id)) {
            return 'vendor-react'
          }
          return undefined
        },
      },
    },
  },
  plugins: [react(), VitePWA({
    registerType: 'prompt',
    strategies: 'injectManifest',
    srcDir: 'src',
    filename: 'sw.js',
    injectManifest: {
      globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,woff2}'],
    },
    manifest: {
      name: 'WorkBills',
      short_name: 'WorkBills',
      description: 'Construction expense tracker',
      theme_color: '#0d7a5f',
      background_color: '#f6f8f9',
      display: 'standalone',
      id: '/',
      orientation: 'portrait',
      start_url: '/',
      scope: '/',
      screenshots: [
        { src: '/screenshot-mobile.png', sizes: '390x844', type: 'image/png', form_factor: 'narrow', label: 'WorkBills mobile dashboard' },
        { src: '/screenshot-wide.png', sizes: '1280x720', type: 'image/png', form_factor: 'wide', label: 'WorkBills desktop dashboard' }
      ],
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
      ]
    },
    workbox: {
      navigateFallback: '/index.html',
      navigateFallbackAllowlist: [/^\/(app|admin|login|register)?\/?$/],
    }
  }), cloudflare()]
})