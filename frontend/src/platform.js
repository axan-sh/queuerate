// The Android app uses android/platform.js instead (see vite.config.js)
export const IS_ANDROID = false

/** Download a file */
export async function saveFile(name, content) {
  const url = window.URL.createObjectURL(new Blob([content], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.URL.revokeObjectURL(url)
  return true
}

export const logInOnDevice = null
