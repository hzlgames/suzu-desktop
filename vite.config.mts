import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
export default defineConfig({
  base: './',
  plugins:[vue()],
  define:{'process.env.NODE_ENV':JSON.stringify('production')},
  build:{target:'chrome140',sourcemap:false,chunkSizeWarningLimit:1250,assetsInlineLimit:1024},
})
