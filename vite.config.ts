import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Cross-origin isolation lets the multi-threaded Stockfish build use SharedArrayBuffer.
// "credentialless" keeps chess.com avatars loading. Without these headers the app
// falls back to the single-threaded engine automatically.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
}

export default defineConfig({
  base: './',
  plugins: [react()],
  server: { headers: isolation, host: true },
  preview: { headers: isolation, host: true },
})
