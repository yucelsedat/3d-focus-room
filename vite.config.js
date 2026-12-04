import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Ajanların yazdığı oda projeleri (ve worktree'leri) uygulamanın kaynağı değil; izlenirse
    // bir odanın sanal ortamı/node_modules'u inotify sınırını doldurup Vite'ı çökertir
    // (2026-12-01: rembg .venv'i, ENOSPC).
    watch: {
      ignored: [
        '**/room-projects/**', '**/graphify-out/**', '**/.venv/**',
        '**/public/uploads/gif-frames/**',
      ],
    },
    proxy: {
      '/api': {
        target: 'http://localhost:5001',
        changeOrigin: true,
      },
    },
  },
})
