import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api'

export default function AuthCallback({ setUser }) {
  const navigate = useNavigate()

  useEffect(() => {
    const token = new URLSearchParams(window.location.hash.slice(1)).get('token')
    if (!token) {
      navigate('/login', { replace: true })
      return
    }

    localStorage.setItem('token', token)
    api.get('/auth/me')
      .then(response => {
        setUser(response.data)
        navigate('/', { replace: true })
      })
      .catch(error => {
        console.error('Failed to fetch user:', error)
        navigate('/login', { replace: true })
      })
  }, [navigate, setUser])

  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="text-center">
        <div className="w-16 h-16 border-4 border-primary-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
        <p className="text-gray-600">Completing login...</p>
      </div>
    </div>
  )
}

