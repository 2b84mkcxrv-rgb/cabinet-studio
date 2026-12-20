import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// GitHub Pages 项目站点路径为 /cabinet-studio/；开发、预览、构建保持一致，避免路径不一致导致 404
export default defineConfig(() => ({
  base: '/cabinet-studio/',
  plugins: [react()],
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1500,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
}))
