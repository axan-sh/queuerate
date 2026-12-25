import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router'
import { useState, useEffect } from 'react'
import LoginPage from './pages/LoginPage'
import DashboardPage from './pages/DashboardPage'
import ChannelsPage from './pages/ChannelsPage'
import CleanupPage from './pages/CleanupPage'
import SettingsPage from './pages/SettingsPage'
import AuthCallback from './pages/AuthCallback'
import PhoneLogin from './pages/PhoneLogin'
import Layout from './components/Layout'
import { api } from './api'

function App() {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    checkAuth()
  }, [])

  const checkAuth = async () => {
    const token = localStorage.getItem('token')
    if (token) {
      try {
        const response = await api.get('/auth/me')
        setUser(response.data)
      } catch (error) {
        // The api client already drops the token if the server rejects it (401).
        // Keep it otherwise, so a stopped backend does not log the user out.
        console.error('Auth check failed:', error)
      }
    }
    setLoading(false)
  }

  const handleLogout = async () => {
    try {
      await api.post('/auth/logout') // Makes the token useless, also for anyone who copied it
    } catch (error) {
      console.error('The server could not end the login:', error)
    }
    localStorage.removeItem('token')
    setUser(null)
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-primary-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-gray-600">Loading...</p>
        </div>
      </div>
    )
  }

  return (
    <Router>
      <Routes>
        <Route path="/login" element={user ? <Navigate to="/" /> : <LoginPage />} />
        <Route path="/auth/callback" element={<AuthCallback setUser={setUser} />} />
        <Route path="/phone" element={<PhoneLogin setUser={setUser} />} />
        
        {user ? (
          <Route path="/" element={<Layout user={user} onLogout={handleLogout} />}>
            <Route index element={<DashboardPage />} />
            <Route path="channels" element={<ChannelsPage />} />
            <Route path="channels/cleanup" element={<CleanupPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        ) : (
          <Route path="*" element={<Navigate to="/login" />} />
        )}
      </Routes>
    </Router>
  )
}

export default App

