import { useEffect, useState } from 'react'
import { Smartphone } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { api } from '../api'

export default function PhoneAccess({ showToast }) {
  const [link, setLink] = useState(null) // { url, address, minutes }
  const [loading, setLoading] = useState(false)

  // Hide the code when it stops working
  useEffect(() => {
    if (!link) return
    const timer = setTimeout(() => setLink(null), link.minutes * 60 * 1000)
    return () => clearTimeout(timer)
  }, [link])

  const createLink = async () => {
    setLoading(true)
    try {
      const { data } = await api.post('/auth/phone-code')
      const port = window.location.port ? `:${window.location.port}` : ''
      const address = `${window.location.protocol}//${data.host}${port}`
      setLink({ address, url: `${address}/phone#code=${data.code}`, minutes: data.expires_in_minutes })
    } catch (error) {
      console.error('Failed to create phone code:', error)
      showToast(error.response?.data?.detail || 'Failed to create the QR code', 'error')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="card mb-6">
      <div className="flex items-center space-x-2 mb-4">
        <Smartphone className="w-6 h-6 text-primary-600" />
        <h2 className="text-xl font-semibold text-gray-900">Open on Phone</h2>
      </div>
      <p className="text-gray-600 mb-4">
        Scan a QR code with your phone's camera to open the dashboard there, already logged in.
        The phone must be on the same Wi-Fi, and this computer must be on with the app running.
        Phone access is off by default: turn it on with <code className="text-xs bg-gray-100 px-1 py-0.5 rounded">PHONE_ACCESS=true</code> in <code className="text-xs bg-gray-100 px-1 py-0.5 rounded">backend/.env</code>.
      </p>

      {link && (
        <div className="mb-4 flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="self-start p-3 bg-white border border-gray-200 rounded-lg">
            <QRCodeSVG value={link.url} size={200} title="QR code to open the dashboard on your phone" />
          </div>
          <div className="text-sm text-gray-600 space-y-2 min-w-0">
            <p>Works once, within {link.minutes} minutes. Anyone who scans it can use your dashboard, so don't share it.</p>
            <p>
              Once logged in, you can bookmark{' '}
              <code className="text-xs bg-gray-100 px-1 py-0.5 rounded break-all">{link.address}</code>
            </p>
          </div>
        </div>
      )}

      <button onClick={createLink} disabled={loading} className="btn btn-primary disabled:opacity-50">
        {link ? 'New QR Code' : 'Show QR Code'}
      </button>
    </div>
  )
}
