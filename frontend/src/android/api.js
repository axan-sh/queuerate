import { auth, db, http, state } from './native.js'
import { createServer } from './server.js'

export const server = createServer({ db, http, auth, state })

// Takes the place of ../api.js in the Android app (see vite.config.js)
const request = (method, url, options) => server.request(method, url, options).catch((error) => {
  if (error.response?.status === 401) localStorage.removeItem('token')
  throw error
})

export const api = {
  get: (url, options) => request('GET', url, options),
  delete: (url, options) => request('DELETE', url, options),
  post: (url, data, options) => request('POST', url, { ...options, data }),
  put: (url, data, options) => request('PUT', url, { ...options, data }),
}

export default api
