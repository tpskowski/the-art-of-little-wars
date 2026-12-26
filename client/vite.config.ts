import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, normalizePath } from 'vite'

const root = fileURLToPath(new URL('.', import.meta.url))
const modules = normalizePath(resolve(root, '../modules')) + '/'

export default defineConfig({
  root,
  base: './',
  plugins: [
    {
      name: 'keep-games-out-of-host',
      enforce: 'pre',
      load(id) {
        if (normalizePath(id).toLowerCase().startsWith(modules.toLowerCase())) {
          this.error('Game source cannot be bundled in the host. Load a release through the registry.')
        }
      },
    },
    react(),
  ],
  server: {
    host: '127.0.0.1',
    fs: { allow: [root, resolve(root, '../sdk'), resolve(root, '../node_modules')] },
    proxy: { '/api/v1': 'http://' + (process.env.LW_ADDR || '127.0.0.1:4370') },
  },
})
