import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: '/uroflow_patientt/',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'masked-icon.svg'],
      manifest: {
        name: 'UroFlow Collect',
        short_name: 'UroFlow',
        description: 'Collecte audio/vidéo synchronisée pour étude uroflowmétrique',
        theme_color: '#0284c7',
        background_color: '#020617',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/uroflow_collect_pwa/',
        scope: '/uroflow_collect_pwa/',
        icons: [
          {
            src: 'https://cdn-icons-png.flaticon.com/512/2966/2966327.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,json,woff2}'],
        navigateFallback: '/uroflow_collect_pwa/index.html',
        cleanupOutdatedCaches: true
      }
    })
  ]
});
