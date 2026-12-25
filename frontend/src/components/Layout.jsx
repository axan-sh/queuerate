import { Outlet, Link, useLocation } from 'react-router-dom'
import { Home, Settings } from 'lucide-react'
import Logo from './Logo'
import ProfileDropdown from './ProfileDropdown'

export default function Layout({ user, onLogout }) {
  const location = useLocation()

  const isActive = (path) => {
    return location.pathname === path || (path !== '/' && location.pathname.startsWith(`${path}/`))
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white shadow-sm border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16">
            <div className="flex items-center space-x-2 sm:space-x-8">
              <Link to="/" aria-label="Queuerate" className="flex items-center space-x-2">
                <Logo className="w-8 h-8 text-primary-600" />
                <span className="hidden md:inline text-xl font-bold text-gray-900">Queuerate</span>
              </Link>
              
              <nav className="flex space-x-1 sm:space-x-4">
                <Link
                  to="/"
                  className={`flex items-center space-x-1.5 sm:space-x-2 px-2 sm:px-3 py-2 rounded-lg transition-colors ${
                    isActive('/') 
                      ? 'bg-primary-50 text-primary-600' 
                      : 'text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  <Home className="w-5 h-5" />
                  <span>Dashboard</span>
                </Link>
                
                <Link
                  to="/channels"
                  className={`flex items-center space-x-1.5 sm:space-x-2 px-2 sm:px-3 py-2 rounded-lg transition-colors ${
                    isActive('/channels') 
                      ? 'bg-primary-50 text-primary-600' 
                      : 'text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  <Settings className="w-5 h-5" />
                  <span>Channels</span>
                </Link>
              </nav>
            </div>
            
            <ProfileDropdown user={user} onLogout={onLogout} />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-8">
        <Outlet />
      </main>
    </div>
  )
}

