export default function LoadingSpinner({ message }) {
  return (
    <div className="text-center py-12" role="status">
      <div className="w-16 h-16 border-4 border-primary-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
      <p className="text-gray-600">{message}</p>
    </div>
  )
}
