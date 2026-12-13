import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// TUBEORA_TUNNEL=1 when the dev server is exposed through the VS Code
// dev tunnel (public live preview): HMR then rides the tunnel's wss/443.
const tunnel = process.env.TUBEORA_TUNNEL === '1'

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    allowedHosts: true,
    proxy: {
      '/api': 'http://127.0.0.1:1421',
    },
    ...(tunnel ? { hmr: { protocol: 'wss', clientPort: 443 } } : {}),
  },
})
