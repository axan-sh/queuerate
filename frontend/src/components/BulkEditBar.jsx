import { useState } from 'react'
import { sortTags } from '../utils/tagUtils'

const selectClasses = 'w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-sm focus:outline-none focus:ring-2 focus:ring-primary-500'
const EMPTY = { priority: '', shorts: '', addTag: '', removeTag: '' }

function Field({ label, value, onChange, children }) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-gray-700 mb-1">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={selectClasses}>
        <option value="">No change</option>
        {children}
      </select>
    </label>
  )
}

/** Choose changes and apply them to all selected channels at once */
export default function BulkEditBar({ count, shownCount, tags, onSelectAll, onClear, onApply }) {
  const [changes, setChanges] = useState(EMPTY)
  const [saving, setSaving] = useState(false)

  const set = (field) => (value) => setChanges(prev => ({ ...prev, [field]: value }))
  const hasChanges = Object.values(changes).some(Boolean)
  const tagOptions = sortTags(tags).map(tag => <option key={tag.id} value={tag.id}>{tag.name}</option>)

  const handleApply = async () => {
    setSaving(true)
    const success = await onApply({
      ...(changes.priority && { priority: changes.priority }),
      ...(changes.shorts && { mute_shorts: changes.shorts === 'mute' }),
      ...(changes.addTag && { add_tag_ids: [Number(changes.addTag)] }),
      ...(changes.removeTag && { remove_tag_ids: [Number(changes.removeTag)] }),
    })
    setSaving(false)
    if (success) setChanges(EMPTY)
  }

  return (
    <div className="card mb-6 border-primary-200">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-3">
        <span className="font-semibold text-gray-900">{count} selected</span>
        <button onClick={onSelectAll} className="text-sm font-medium text-blue-600 hover:text-blue-800">
          Select all {shownCount} shown
        </button>
        <button onClick={onClear} disabled={count === 0} className="text-sm font-medium text-primary-600 hover:text-primary-800 disabled:opacity-50">
          Clear
        </button>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 items-end">
        <Field label="Priority" value={changes.priority} onChange={set('priority')}>
          <option value="must_watch">Must Watch</option>
          <option value="good_watch">Good Watch</option>
          <option value="normal">Normal</option>
          <option value="low">Low Priority</option>
        </Field>
        <Field label="Shorts" value={changes.shorts} onChange={set('shorts')}>
          <option value="mute">Mute</option>
          <option value="unmute">Show</option>
        </Field>
        <Field label="Add tag" value={changes.addTag} onChange={set('addTag')}>{tagOptions}</Field>
        <Field label="Remove tag" value={changes.removeTag} onChange={set('removeTag')}>{tagOptions}</Field>
        <button
          onClick={handleApply}
          disabled={!hasChanges || count === 0 || saving}
          className="btn btn-primary col-span-2 lg:col-span-1 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {saving ? 'Applying...' : `Apply to ${count}`}
        </button>
      </div>
    </div>
  )
}
