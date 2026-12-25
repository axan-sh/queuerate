import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// The backend only listens on this computer. Requests of the page go through here, and only
// these addresses are passed on. /auth/callback is not one of them: a login with Google must
// happen on this computer.
const PASSED_ON = /^\/(api\/|auth\/(login|me|phone-code|phone-login|logout)$)/

const proxy = {
  '^/(api/|auth/(login|me|phone-code|phone-login|logout)(\\?|$))': {
    target: 'http://127.0.0.1:8000',
    changeOrigin: true,
    xfwd: true, // The backend limits login attempts per device
    // Checks the final address, so that /api/../auth/callback does not get through
    bypass: (req) => PASSED_ON.test(new URL(req.url, 'http://localhost').pathname) ? undefined : false,
  },
}

export default defineConfig(({ mode }) => {
  // Only reads PHONE_ACCESS, none of the secrets in that file
  const { PHONE_ACCESS = '' } = loadEnv(mode, fileURLToPath(new URL('../backend', import.meta.url)), 'PHONE_ACCESS')
  const phoneAccess = ['true', '1', 'yes', 'on'].includes(PHONE_ACCESS.toLowerCase())
  const apiUrl = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url))).VITE_API_URL || ''

  return {
    plugins: [react()],
    // For development. Never open to the network, because it can also read and open files.
    server: { port: 5173, strictPort: true, proxy },
    // Serves the built pages
    preview: {
      host: phoneAccess ? true : 'localhost',
      port: 5173,
      strictPort: true,
      proxy,
      headers: {
        'Content-Security-Policy': [
          "default-src 'self'",
          `connect-src 'self' ${apiUrl}`.trim(),
          "img-src 'self' data: https://*.ytimg.com https://*.ggpht.com https://*.googleusercontent.com",
          "object-src 'none'",
          "base-uri 'none'",
          "form-action 'none'",
          "frame-ancestors 'none'",
        ].join('; '),
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
      },
    },
  }
})
