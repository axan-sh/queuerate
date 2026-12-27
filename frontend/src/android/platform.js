import { api } from './api.js'
import { saveFile as save } from './native.js'

// Takes the place of ../platform.js in the Android app (see vite.config.js)
export const IS_ANDROID = true

/** Ask where to save a file. Resolves with false if the user cancels. */
export const saveFile = (name, content) => save(name, content)

export async function logInOnDevice() {
  await api.post('/auth/login')
  localStorage.setItem('token', 'on-device') // Only tells App.jsx to ask who is logged in
}
