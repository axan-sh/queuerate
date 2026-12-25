import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The page is open to the local network, so that it can be used on a phone. The backend only
// listens on this computer: its requests go through here.
const backend = 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': backend,
      '^/auth/(?!callback)': backend, // /auth/callback is a page of the frontend
    }
  }
})
