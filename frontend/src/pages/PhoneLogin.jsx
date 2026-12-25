import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api'

// Opened by the QR code in Settings
export default function PhoneLogin({ setUser }) {
  const navigate = useNavigate()
  const started = useRef(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (started.current) return // The code works only once, and effects run twice in development
    started.current = true

    const login = async () => {
      const code = new URLSearchParams(window.location.hash.slice(1)).get('code')
      try {
        const { data } = await api.post('/auth/phone-login', { code: code || '' })
        localStorage.setItem('token', data.access_token)
        const response = await api.get('/auth/me')
        setUser(response.data)
        navigate('/', { replace: true })
      } catch (err) {
        console.error('Phone login failed:', err)
        setError(err.response?.status === 400
          ? 'This QR code has expired or was already used.'
          : 'Could not reach the dashboard.')
      }
    }
    login()
  }, [navigate, setUser])

  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      {error ? (
        <div className="text-center">
          <p className="font-semibold text-gray-900">{error}</p>
          <p className="text-gray-600 mt-2">On your computer, open Settings → Open on Phone and scan a new code.</p>
        </div>
      ) : (
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-primary-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-gray-600">Logging in...</p>
        </div>
      )}
    </div>
  )
}
