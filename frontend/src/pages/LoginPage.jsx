import { useState } from 'react'
import { LogIn, Play } from 'lucide-react'
import Logo from '../components/Logo'
import { api } from '../api'
import { IS_ANDROID, logInOnDevice } from '../platform'

// Google only allows logging in on localhost or an https address
const onNetworkAddress = window.location.protocol === 'http:' &&
  !['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

export default function LoginPage() {
  const [loading, setLoading] = useState(false)

  const handleLogin = async () => {
    // Google returns to localhost, and the login must end on the address where it started
    if (['127.0.0.1', '[::1]'].includes(window.location.hostname)) {
      window.location.hostname = 'localhost'
      return
    }
    setLoading(true)
    if (IS_ANDROID) {
      try {
        await logInOnDevice()
        window.location.replace('/')
      } catch (error) {
        alert(error.response?.data?.detail || 'Could not log in. Please try again.')
        setLoading(false)
      }
      return
    }
    try {
      const response = await api.get('/auth/login', { withCredentials: true })
      sessionStorage.setItem('loginStarted', 'true')
      // Redirect to Google OAuth
      window.location.href = response.data.authorization_url
    } catch (error) {
      console.error('Login failed:', error)
      alert('Failed to initiate login. Please try again.')
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-primary-50 via-white to-primary-50 flex items-center justify-center px-4">
      <div className="max-w-md w-full">
        <div className="text-center mb-8">
          <div className="flex justify-center mb-4">
            <div className="bg-primary-600 p-4 rounded-2xl shadow-lg">
              <Logo className="w-16 h-16 text-white" />
            </div>
          </div>
          <h1 className="text-4xl font-bold text-gray-900 mb-2">Queuerate</h1>
          <p className="text-lg text-gray-600">
            Turn your subscriptions into a queue worth watching
          </p>
        </div>

        <div className="card p-8 shadow-lg">
          <div className="space-y-4 mb-6">
            <div className="flex items-start space-x-3">
              <div className="bg-primary-100 p-2 rounded-lg mt-1">
                <Play className="w-5 h-5 text-primary-600" />
              </div>
              <div>
                <h3 className="font-semibold text-gray-900">Smart Video Filtering</h3>
                <p className="text-sm text-gray-600">Prioritize videos by channel and keywords</p>
              </div>
            </div>
            
            <div className="flex items-start space-x-3">
              <div className="bg-primary-100 p-2 rounded-lg mt-1">
                <Play className="w-5 h-5 text-primary-600" />
              </div>
              <div>
                <h3 className="font-semibold text-gray-900">Channel Management</h3>
                <p className="text-sm text-gray-600">Configure priorities and keywords per channel</p>
              </div>
            </div>
            
            <div className="flex items-start space-x-3">
              <div className="bg-primary-100 p-2 rounded-lg mt-1">
                <Play className="w-5 h-5 text-primary-600" />
              </div>
              <div>
                <h3 className="font-semibold text-gray-900">Automatic Sync</h3>
                <p className="text-sm text-gray-600">New videos are fetched every few hours, or with one click</p>
              </div>
            </div>
          </div>

          {onNetworkAddress ? (
            <p className="text-center text-gray-700">
              To log in here, open <strong>Settings → Open on Phone</strong> in the dashboard on your
              computer and scan the QR code.
            </p>
          ) : (
            <>
            <button
              onClick={handleLogin}
              disabled={loading}
              className="w-full btn btn-primary py-3 text-lg flex items-center justify-center space-x-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? (
                <>
                  <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                  <span>Connecting...</span>
                </>
              ) : (
                <>
                  <LogIn className="w-6 h-6" />
                  <span>Login with Google</span>
                </>
              )}
            </button>

            <p className="text-xs text-gray-500 text-center mt-4">
              We'll request access to view your YouTube subscriptions and to unsubscribe when you ask
            </p>
            </>
          )}
        </div>

        <p className="text-center text-sm text-gray-500 mt-6">
          Your data is stored {IS_ANDROID ? 'on this phone' : 'locally'} and never shared with third parties
        </p>
      </div>
    </div>
  )
}

