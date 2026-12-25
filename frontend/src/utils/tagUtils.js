export const TAG_COLORS = {
  red:     { name: 'red',     border: 'border-red-500',     text: 'text-red-600',     bg: 'bg-red-500',     dot: 'bg-red-500',     ring: 'ring-red-300' },
  rose:    { name: 'rose',    border: 'border-rose-500',    text: 'text-rose-600',    bg: 'bg-rose-500',    dot: 'bg-rose-500',    ring: 'ring-rose-300' },
  orange:  { name: 'orange',  border: 'border-orange-500',  text: 'text-orange-600',  bg: 'bg-orange-500',  dot: 'bg-orange-500',  ring: 'ring-orange-300' },
  amber:   { name: 'amber',   border: 'border-amber-500',   text: 'text-amber-600',   bg: 'bg-amber-500',   dot: 'bg-amber-500',   ring: 'ring-amber-300' },
  yellow:  { name: 'yellow',  border: 'border-yellow-500',  text: 'text-yellow-600',  bg: 'bg-yellow-500',  dot: 'bg-yellow-500',  ring: 'ring-yellow-300' },
  lime:    { name: 'lime',    border: 'border-lime-500',    text: 'text-lime-600',    bg: 'bg-lime-500',    dot: 'bg-lime-500',    ring: 'ring-lime-300' },
  green:   { name: 'green',   border: 'border-green-500',   text: 'text-green-600',   bg: 'bg-green-500',   dot: 'bg-green-500',   ring: 'ring-green-300' },
  emerald: { name: 'emerald', border: 'border-emerald-500', text: 'text-emerald-600', bg: 'bg-emerald-500', dot: 'bg-emerald-500', ring: 'ring-emerald-300' },
  teal:    { name: 'teal',    border: 'border-teal-500',    text: 'text-teal-600',    bg: 'bg-teal-500',    dot: 'bg-teal-500',    ring: 'ring-teal-300' },
  cyan:    { name: 'cyan',    border: 'border-cyan-500',    text: 'text-cyan-600',    bg: 'bg-cyan-500',    dot: 'bg-cyan-500',    ring: 'ring-cyan-300' },
  sky:     { name: 'sky',     border: 'border-sky-500',     text: 'text-sky-600',     bg: 'bg-sky-500',     dot: 'bg-sky-500',     ring: 'ring-sky-300' },
  blue:    { name: 'blue',    border: 'border-blue-500',    text: 'text-blue-600',    bg: 'bg-blue-500',    dot: 'bg-blue-500',    ring: 'ring-blue-300' },
  indigo:  { name: 'indigo',  border: 'border-indigo-500',  text: 'text-indigo-600',  bg: 'bg-indigo-500',  dot: 'bg-indigo-500',  ring: 'ring-indigo-300' },
  purple:  { name: 'purple',  border: 'border-purple-500',  text: 'text-purple-600',  bg: 'bg-purple-500',  dot: 'bg-purple-500',  ring: 'ring-purple-300' },
  pink:    { name: 'pink',    border: 'border-pink-500',    text: 'text-pink-600',    bg: 'bg-pink-500',    dot: 'bg-pink-500',    ring: 'ring-pink-300' },
  gray:    { name: 'gray',    border: 'border-gray-500',    text: 'text-gray-600',    bg: 'bg-gray-500',    dot: 'bg-gray-500',    ring: 'ring-gray-300' },
}

export const TAG_COLORS_LIST = Object.values(TAG_COLORS)

const COLOR_ORDER = [
  'red', 'rose', 'orange', 'amber', 'yellow', 'lime',
  'green', 'emerald', 'teal', 'cyan', 'sky', 'blue',
  'indigo', 'purple', 'pink', 'gray'
]

export const sortTags = (tags) => {
  if (!tags) return []
  return [...tags].sort((a, b) => {
    const colorA = a.color || 'gray'
    const colorB = b.color || 'gray'
    const indexA = COLOR_ORDER.indexOf(colorA) !== -1 ? COLOR_ORDER.indexOf(colorA) : 99
    const indexB = COLOR_ORDER.indexOf(colorB) !== -1 ? COLOR_ORDER.indexOf(colorB) : 99
    
    if (indexA !== indexB) {
      return indexA - indexB
    }
    
    return (a.name || '').localeCompare(b.name || '')
  })
}

/**
 * Returns Tailwind classes for a tag based on its color and selection state.
 * Unselected: colored border + colored text + white bg
 * Selected:   colored border + white text + solid colored bg
 */
export const getTagClasses = (color, isSelected = false) => {
  const c = TAG_COLORS[color] || TAG_COLORS.gray
  if (isSelected) {
    return `${c.border} ${c.bg} text-white`
  }
  return `${c.border} ${c.text} bg-white hover:bg-gray-50`
}

export const getUniqueTagColors = (tags) => {
  if (!tags) return []
  const colorSet = new Set(tags.map(t => t.color || 'gray'))
  return COLOR_ORDER.filter(c => colorSet.has(c))
}

/** Options for a tag filter, including one for items without tags */
export const getTagOptions = (tags) => [
  { value: 'no_tag', label: 'No Tag', dotClass: 'bg-gray-300' },
  ...sortTags(tags).map(tag => ({
    value: tag.id,
    label: tag.name,
    dotClass: (TAG_COLORS[tag.color] || TAG_COLORS.gray).dot,
  })),
]

/** Whether an item has at least one of the selected tags ('no_tag' matches items without tags) */
export const matchesTags = (itemTags, selected) => {
  const tags = itemTags || []
  return tags.length === 0 ? selected.includes('no_tag') : tags.some(tag => selected.includes(tag.id))
}
