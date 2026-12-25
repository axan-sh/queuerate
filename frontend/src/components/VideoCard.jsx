import { memo } from 'react'
import { Link } from 'react-router-dom'
import { ExternalLink, Clock, CheckCircle, XCircle, VolumeX } from 'lucide-react'
import { formatDuration, formatPublishedDate } from '../utils/videoUtils'

/**
 * Keep the callbacks stable, so that changing one video does not re-render every card.
 *
 * @param {(itemId: number, status: number) => void} onStatusChange
 * @param {(item: object) => void} onWatch Called when the video is opened
 * @param {(item: object) => void} [onMuteShorts] Shows a button to mute the channel's Shorts
 */
function VideoCard({ item, onStatusChange, onWatch, onMuteShorts }) {
  const { video } = item
  const status = item.status || 0  // 0 = not_watched, 1 = watched, 2 = not_interested
  const linkProps = {
    href: `https://www.youtube.com/watch?v=${video.yt_video_id}`,
    target: '_blank',
    rel: 'noopener noreferrer',
    onClick: () => onWatch(item),
    onAuxClick: (e) => e.button === 1 && onWatch(item), // Middle click opens the video too
  }

  return (
    <div className="card group hover:shadow-md transition-shadow">
      {/* Thumbnail */}
      <a
        {...linkProps}
        className="relative mb-4 rounded-lg overflow-hidden block cursor-pointer"
      >
        <img
          src={video.thumbnail_url}
          alt={video.title}
          loading="lazy"
          className="w-full aspect-video object-cover"
        />
        
        {/* Duration overlay - bottom right */}
        {video.duration && (
          <div className="absolute bottom-2 right-2 bg-black bg-opacity-75 text-white text-xs font-semibold px-2 py-1 rounded">
            {formatDuration(video.duration)}
          </div>
        )}
        
        {/* Overlay on hover */}
        <div className="absolute inset-0 bg-black bg-opacity-0 group-hover:bg-opacity-40 transition-all flex items-center justify-center">
          <div className="opacity-0 group-hover:opacity-100 transition-opacity bg-primary-600 text-white px-4 py-2 rounded-lg flex items-center space-x-2 hover:bg-primary-700">
            <ExternalLink className="w-5 h-5" />
            <span>Watch</span>
          </div>
        </div>
      </a>

      {/* Channel Info */}
      <div className="flex items-start space-x-3 mb-3">
        <img
          src={video.channel.thumbnail_url}
          alt=""
          loading="lazy"
          className="w-10 h-10 rounded-full"
        />
        <div className="flex-1 min-w-0">
          <h3 
            className="font-semibold text-gray-900 line-clamp-2 mb-1"
            title={video.title}
          >
            {video.title}
          </h3>
          <Link
            to={`/channels?channelId=${video.channel.id}`}
            className="text-sm text-gray-600 hover:text-primary-600 transition-colors"
            title="Click to configure this channel"
          >
            {video.channel.title}
          </Link>
        </div>
      </div>

      {/* Metadata */}
      <div className="flex items-center mb-3">
        <div className="flex items-center text-sm text-gray-500 flex-1">
          <Clock className="w-4 h-4 mr-1" />
          <span>{formatPublishedDate(video.published_at)}</span>
        </div>
        {onMuteShorts && item.subscription_id && (
          <button
            onClick={() => onMuteShorts(item)}
            className="flex items-center text-sm text-gray-500 hover:text-primary-600 transition-colors"
            title={`Hide all Shorts from ${video.channel.title}`}
          >
            <VolumeX className="w-4 h-4 mr-1" />
            <span>Mute channel</span>
          </button>
        )}
      </div>

      {/* Actions */}
      <div className="flex space-x-2">
        <a
          {...linkProps}
          className="flex-1 btn btn-primary flex items-center justify-center space-x-2"
        >
          <ExternalLink className="w-4 h-4" />
          <span>Watch</span>
        </a>
        
        {/* Watched Button - Toggles between watched (1) and not_watched (0) */}
        <button
          onClick={() => onStatusChange(item.id, status === 1 ? 0 : 1)}
          className={`btn btn-secondary flex items-center justify-center ${
            status === 1 ? 'bg-green-100 hover:bg-green-200' : ''
          }`}
          title={status === 1 ? "Marked as watched (click to unwatch)" : "Mark as watched"}
        >
          <CheckCircle className={`w-5 h-5 ${status === 1 ? 'text-green-600' : ''}`} />
        </button>
        
        {/* Not Interested Button */}
        <button
          onClick={() => onStatusChange(item.id, status === 2 ? 0 : 2)}
          className={`btn btn-secondary flex items-center justify-center ${
            status === 2 ? 'bg-red-100 hover:bg-red-200' : ''
          }`}
          title={status === 2 ? "Marked as not interested (click to undo)" : "Mark as not interested"}
        >
          <XCircle className={`w-5 h-5 ${status === 2 ? 'text-red-600' : ''}`} />
        </button>
      </div>
    </div>
  )
}

export default memo(VideoCard)
