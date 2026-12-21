import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// GitHub Pages 项目站点路径为 /cabinet-studio/；开发、预览、构建保持一致，避免路径不一致导致 404
export default defineConfig(() => ({
  base: '/cabinet-studio/',
  plugins: [react()],
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        // 把体积最大的 Three.js 相关库拆成独立长缓存 chunk；导出库仍保持按需动态加载
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (/[\\/]node_modules[\\/](three|three-stdlib|@react-three|troika-three-text|troika-three-utils|maath|camera-controls|meshline|three-mesh-bvh|@monogrid)[\\/]/.test(id)) return 'three-vendor'
          return undefined
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
}))
