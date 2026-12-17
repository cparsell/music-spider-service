'use client'
import { useState, useEffect, useRef, Fragment } from 'react'
import StatusBar from './StatusBar'
import TabLayout from './TabLayout'
import { getSalePhase } from '../../lib/salePhase'
import { cardGradientClasses } from '../../lib/cardGradient'
import { StarIcon } from '../assets/SvgIcons'

function formatDate(dateValue) {
  const d = new Date(dateValue)
  if (isNaN(d)) return String(dateValue)
  const datePart = new Intl.DateTimeFormat('en-US', {
    // timeZone: "America/Los_Angeles",
    // year: "numeric",
    weekday: 'short',
    month: 'numeric',
    day: 'numeric'
  }).format(d)

  const timePart = d
    .toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    .replace(':00', '')
    .replace(' ', '')
  return `${datePart}, ${timePart}`
}

const STATUS_LABELS = {
  canceled: 'Canceled',
  cancelled: 'Canceled',
  postponed: 'Postponed',
  rescheduled: 'Rescheduled'
}

const PHASE_STYLES = {
  onsale: 'bg-green-300 text-black',
  presale: 'bg-green-300 text-black',
  'presale-upcoming': 'bg-blue-300 text-black',
  upcoming: 'bg-blue-300 text-black',
  tba: 'bg-amber-300 text-black',
  ended: 'bg-red-300 text-black',
  unknown: 'bg-neutral-400 text-black'
}

// Ticketmaster's "offsale" is ambiguous (not yet on sale, sold out, or sale
// window ended), so sale state is derived from the sale windows instead.
function StatusBadge({ status, sales }) {
  let label = STATUS_LABELS[status]
  let style = 'bg-neutral-600 text-white'
  if (label === 'Canceled') style = 'bg-red-300 text-black'
  else if (!label) {
    const sale = getSalePhase({ status, sales })
    // Plain "onsale" is the normal case, so don't badge it.
    if (!sale.label || (sale.phase === 'onsale' && status !== 'offsale'))
      return null
    label = sale.label
    style = PHASE_STYLES[sale.phase]
  }
  return (
    <span
      className={`ml-1.5 rounded-full ${style} text-[10px] font-semibold px-1.5 py-0.5 text-shadow-xs no-underline inline-block`}
    >
      {label}
    </span>
  )
}

const COLUMNS = [
  { key: 'eName', label: 'Event' },
  { key: 'venue', label: 'Venue' },
  { key: 'acts', label: 'Acts' },
  { key: 'date', label: 'Date' }
]

// Google Calendar and CalDAV are independent targets - a date can be synced
// to either, both, or neither, identified by separate `calendarEventId` /
// `caldavEventId` fields. The button's action reflects whichever targets are
// currently available (configured in Settings) and still pending for this
// date, and disables itself only once every available target is synced.
function CalendarButton({
  googleAvailable,
  googleAdded,
  caldavAvailable,
  caldavAdded,
  syncing,
  onClick
}) {
  const pending = [
    googleAvailable && !googleAdded && 'Google Calendar',
    caldavAvailable && !caldavAdded && 'CalDAV'
  ].filter(Boolean)
  const added = [
    googleAvailable && googleAdded && 'Google Calendar',
    caldavAvailable && caldavAdded && 'CalDAV'
  ].filter(Boolean)

  const done = pending.length === 0
  const title = done
    ? `Already added to ${added.join(' and ')}`
    : `Add to ${pending.join(' and ')}` +
      (added.length ? ` (already on ${added.join(' and ')})` : '')

  return (
    <button
      onClick={onClick}
      disabled={done || syncing}
      title={title}
      className={
        'shrink-0 text-neutral-200 disabled:opacity-40  cursor-pointer disabled:cursor-auto'
      }
    >
      <svg
        viewBox='0 0 24 24'
        width='14'
        height='14'
        fill='none'
        stroke='currentColor'
        strokeWidth='2'
      >
        <rect x='3' y='5' width='18' height='16' rx='2' />
        <path d='M3 10h18M8 3v4M16 3v4' />
        {done && <path d='M8 14l2.5 2.5L16 11' />}
      </svg>
    </button>
  )
}

function getSortValue(event, key) {
  switch (key) {
    case 'eName':
      return (event.eName || '').toLowerCase()
    case 'venue':
      return (event.venue || '').toLowerCase()
    case 'acts':
      return (
        event.actsDisplay ||
        (event.acts || []).join(', ') ||
        ''
      ).toLowerCase()
    case 'date': {
      const t = new Date(event.dates?.[0]?.date).getTime()
      return isNaN(t) ? Infinity : t
    }
    default:
      return ''
  }
}

function buildSearchResultMessage(result) {
  const foundPhrase = `found ${result.found} matching events${
    result.newFound != null ? ` (${result.newFound} new)` : ''
  }`
  let message = result.canceled
    ? `Search canceled. Searched ${result.artistsSearched} artists, ${foundPhrase} before stopping.`
    : `Searched ${result.artistsSearched} artists, ${foundPhrase}.`
  if (result.calendarSynced > 0) {
    message += ` Added ${result.calendarSynced} to Google Calendar.`
  }
  if (result.calendarError) {
    message += ` Calendar sync issue: ${result.calendarError}`
  }
  if (result.caldavSynced > 0) {
    message += ` Added ${result.caldavSynced} to CalDAV calendar.`
  }
  if (result.caldavError) {
    message += ` CalDAV sync issue: ${result.caldavError}`
  }
  return message
}

function renderActs(actsList, fallback) {
  if (!actsList?.items?.length) return fallback
  return (
    <>
      {actsList.items.map((act, i) => (
        <span key={act.name + i}>
          {i > 0 && ', '}
          {act.known ? (
            <strong className='text-white'>{act.name}</strong>
          ) : (
            act.name
          )}
        </span>
      ))}
      {actsList.truncated && '...'}
    </>
  )
}

const CARD_MIN_WIDTH = 200
const CARD_MAX_WIDTH = 500
const CARD_WIDTH_STEP = 20
const DEFAULT_CARD_MIN_WIDTH = 300

// Text scales gently with card width: 1x at the default width, 0.85x at the
// smallest card and 1.2x at the largest.
function getCardTextScale(width) {
  const delta = width - DEFAULT_CARD_MIN_WIDTH
  // 200px -> 0.85, 300px -> 1, 500px -> 1.2 (linear on each side of 300)
  const scale = delta < 0 ? 1 + delta * 0.0015 : 1 + delta * 0.001
  return Math.min(1.5, Math.max(0.85, scale))
}

const EMPTY_FORM = {
  eName: '',
  venue: '',
  address: '',
  city: '',
  date: '',
  acts: '',
  url: '',
  image: ''
}

const INPUT_CLASS =
  'rounded bg-neutral-800 border border-neutral-600 px-2 py-1 text-sm text-white w-full'

function AddEventForm({ onSubmit, onCancel, saving }) {
  const [form, setForm] = useState(EMPTY_FORM)
  const set = key => e => setForm(prev => ({ ...prev, [key]: e.target.value }))

  const submit = e => {
    e.preventDefault()
    onSubmit({
      eName: form.eName,
      venue: form.venue,
      address: form.address,
      city: form.city,
      date: form.date, // datetime-local, parsed as local time server-side
      acts: form.acts
        .split(',')
        .map(a => a.trim())
        .filter(Boolean),
      image: form.image,
      urls: form.url.trim() ? [{ name: 'Manual', url: form.url.trim() }] : []
    })
  }

  return (
    <form
      onSubmit={submit}
      className='grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4 p-3 rounded-xl bg-neutral-900 border border-neutral-700'
    >
      <input
        required
        placeholder='Event name *'
        value={form.eName}
        onChange={set('eName')}
        className={INPUT_CLASS}
      />
      <input
        required
        placeholder='Venue *'
        value={form.venue}
        onChange={set('venue')}
        className={INPUT_CLASS}
      />
      <input
        required
        type='datetime-local'
        value={form.date}
        onChange={set('date')}
        className={INPUT_CLASS}
      />
      <input
        placeholder='Venue address'
        value={form.address}
        onChange={set('address')}
        className={INPUT_CLASS}
      />
      <input
        placeholder='City'
        value={form.city}
        onChange={set('city')}
        className={INPUT_CLASS}
      />
      <input
        placeholder='Acts (comma-separated)'
        value={form.acts}
        onChange={set('acts')}
        className={INPUT_CLASS}
      />
      <input
        type='url'
        placeholder='Ticket / info URL'
        value={form.url}
        onChange={set('url')}
        className={INPUT_CLASS}
      />
      <input
        type='url'
        placeholder='Image URL'
        value={form.image}
        onChange={set('image')}
        className={INPUT_CLASS}
      />
      <div className='sm:col-span-2 flex gap-2 justify-end'>
        <button
          type='button'
          onClick={onCancel}
          className='px-3 py-0.5 rounded-2xl border border-neutral-500 text-white cursor-pointer'
        >
          Cancel
        </button>
        <button
          type='submit'
          disabled={saving}
          className='px-3 py-0.5 rounded-2xl bg-neutral-200 text-gray-800 disabled:opacity-50 cursor-pointer'
        >
          {saving ? 'Saving...' : 'Add event'}
        </button>
      </div>
    </form>
  )
}

function CustomBadge() {
  return (
    <span className='rounded-full bg-neutral-600 text-white text-[10px] font-semibold px-1.5 py-0.5 text-shadow-none'>
      Custom
    </span>
  )
}

export default function EventsTab() {
  const [events, setEvents] = useState([])
  const [showAddForm, setShowAddForm] = useState(false)
  const [savingEvent, setSavingEvent] = useState(false)
  const [loading, setLoading] = useState(true)
  const [searching, setSearching] = useState(false)
  const [statusMessage, setStatusMessage] = useState('')
  const [statusError, setStatusError] = useState(false)
  const [progress, setProgress] = useState(null)
  // Remembered across reloads/tab switches (localStorage, not server state -
  // purely a per-browser display preference)
  const [viewMode, setViewMode] = useState('card')
  // Min card width (px) for the card grid; remembered in localStorage
  const [cardMinWidth, setCardMinWidth] = useState(DEFAULT_CARD_MIN_WIDTH)
  // The grid's minmax(cardMinWidth, 1fr) only sets a *minimum*; cards stretch
  // to fill the row, so text scales with the width they actually render at.
  const [renderedCardWidth, setRenderedCardWidth] = useState(
    DEFAULT_CARD_MIN_WIDTH
  )
  const cardGridRef = useRef(null)
  const cardTextScale = getCardTextScale(renderedCardWidth)
  const [sortConfig, setSortConfig] = useState({
    key: 'date',
    direction: 'asc'
  })
  const [syncingDates, setSyncingDates] = useState(() => new Set())
  const [calendarAvailable, setCalendarAvailable] = useState(false)
  const [caldavAvailable, setCaldavAvailable] = useState(false)

  // A search runs server-side independent of this component's lifecycle -
  // switching tabs unmounts it, but the search keeps going. These track the
  // poll loop and whether we've actually observed it running
  // Measure the first grid column's resolved width (in px) whenever the
  // grid resizes (window resize, sidebar, etc.) or the slider changes the
  // minimum. The grid only exists in card view with at least one event.
  useEffect(() => {
    const grid = cardGridRef.current
    if (!grid) return
    const measure = () => {
      const first = getComputedStyle(grid).gridTemplateColumns.split(' ')[0]
      const w = parseFloat(first)
      if (w > 0) setRenderedCardWidth(Math.round(w))
    }
    measure()
    // Observe the first card too: the grid's own box doesn't always change
    // when the column count (and so each card's width) does.
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    if (grid.firstElementChild) observer.observe(grid.firstElementChild)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [viewMode, loading, events.length, cardMinWidth])

  const pollRef = useRef(null)
  const sawRunningRef = useRef(false)

  const loadEvents = () => {
    setLoading(true)
    setStatusMessage('Loading events...')
    setStatusError(false)
    fetch('/api/events')
      .then(res => res.json())
      .then(data => {
        setEvents(data.events || [])
        setStatusMessage(`Loaded ${data.events?.length || 0} events`)
        setStatusError(false)
      })
      .catch(err => {
        setStatusMessage(err.message || 'Failed to load events')
        setStatusError(true)
      })
      .finally(() => setLoading(false))
  }

  const applyRunningState = data => {
    if (data.phase) setStatusMessage(data.phase)
    setProgress(
      data.total > 0
        ? {
            completed: data.completed,
            total: data.total,
            sources: data.sources || []
          }
        : null
    )
  }

  // Refreshes just the events list, without loadEvents()'s own
  // "Loading events..." / "Loaded N events" status messages
  const refreshEventsSilently = () => {
    fetch('/api/events')
      .then(res => res.json())
      .then(data => setEvents(data.events || []))
      .catch(() => {})
  }

  // Polls the server's shared search-progress state (rather than relying on
  // one request's own response) so a search that was started, then this tab
  // was switched away and back to, still shows up correctly here.
  const watchProgress = () => {
    clearInterval(pollRef.current)
    setSearching(true)
    setStatusError(false)

    pollRef.current = setInterval(async () => {
      try {
        const res = await fetch('/api/events/search/progress')
        const data = await res.json()

        if (data.running) {
          sawRunningRef.current = true
          applyRunningState(data)
          return
        }

        if (!sawRunningRef.current) return

        clearInterval(pollRef.current)
        sawRunningRef.current = false
        setSearching(false)
        setProgress(null)
        refreshEventsSilently()
        if (data.result) {
          setStatusMessage(buildSearchResultMessage(data.result))
          setStatusError(
            !!(data.result.calendarError || data.result.caldavError)
          )
        }
      } catch {
        // ignore transient poll errors, next tick will retry
      }
    }, 1000)
  }

  // Per-browser display preference (localStorage, like the view mode), so
  // it isn't shared across devices.
  const saveCardMinWidth = width => {
    try {
      localStorage.setItem('eventsCardMinWidth', String(width))
    } catch {
      // storage unavailable (private mode etc.) - just not remembered
    }
  }

  useEffect(() => {
    const storedViewMode = localStorage.getItem('eventsViewMode')
    if (storedViewMode) setViewMode(storedViewMode)

    try {
      const w = Number(localStorage.getItem('eventsCardMinWidth'))
      if (w >= CARD_MIN_WIDTH && w <= CARD_MAX_WIDTH) setCardMinWidth(w)
    } catch {}

    loadEvents()

    // show up a search already in progress (e.g. started before this tab
    // was switched away and back)
    fetch('/api/events/search/progress')
      .then(res => res.json())
      .then(data => {
        if (!data.running) return
        sawRunningRef.current = true
        applyRunningState(data)
        watchProgress()
      })
      .catch(() => {})

    // check if Google Calendar is connected
    fetch('/api/google/status')
      .then(res => res.json())
      .then(data => {
        setCalendarAvailable(data.calendarAvailable)
      })
      .catch(() => {})

    // check if CalDAV is configured
    fetch('/api/caldav')
      .then(res => res.json())
      .then(data => {
        setCaldavAvailable(data.configured)
      })
      .catch(() => {})

    return () => clearInterval(pollRef.current)
  }, [])

  const runSearch = () => {
    setStatusMessage('Starting search...')
    setStatusError(false)
    setProgress(null)
    watchProgress()

    fetch('/api/events/search', { method: 'POST' })
      .then(async res => {
        if (!res.ok) {
          const data = await res.json().catch(() => ({}))
          throw new Error(data.error || 'Search failed')
        }
      })
      .catch(err => {
        // Only reachable if the request never made it to/through the
        // server at all - once it's genuinely running, completion is
        // reported via watchProgress's poll instead.
        clearInterval(pollRef.current)
        sawRunningRef.current = false
        setSearching(false)
        setProgress(null)
        setStatusMessage(err.message)
        setStatusError(true)
      })
  }

  const cancelSearch = async () => {
    setStatusMessage('Canceling search...')
    await fetch('/api/events/search/cancel', { method: 'POST' })
  }

  const addCustomEvent = async payload => {
    setSavingEvent(true)
    try {
      const res = await fetch('/api/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })
      const data = await res.json()
      if (!res.ok) {
        setStatusMessage(data.error || 'Failed to add event')
        setStatusError(true)
        return
      }
      setEvents(data.events || [])
      setStatusMessage('Event added')
      setStatusError(false)
      setShowAddForm(false)
    } catch (err) {
      setStatusMessage(err.message || 'Failed to add event')
      setStatusError(true)
    } finally {
      setSavingEvent(false)
    }
  }

  const deleteEvent = async (id, { ignore = false } = {}) => {
    const res = await fetch('/api/events', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ignore })
    })
    const data = await res.json()
    if (!res.ok) {
      setStatusMessage(data.error || 'Failed to delete event')
      setStatusError(true)
      return
    }
    setEvents(data.events || [])
    setStatusMessage(ignore ? 'Event deleted and ignored' : 'Event deleted')
    setStatusError(false)
  }

  const toggleFavorite = async id => {
    const res = await fetch('/api/events', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id })
    })
    const data = await res.json()
    if (!res.ok) {
      setStatusMessage(data.error || 'Failed to toggle event as favorite')
      setStatusError(true)
      return
    }
    setEvents(data.events || [])
    setStatusMessage('Event favorited')
    setStatusError(false)
  }

  const addEventToCalendar = async (eventId, date) => {
    const key = `${eventId}:${date}`
    setSyncingDates(prev => new Set([...prev, key]))

    try {
      const res = await fetch(`/api/events/${eventId}/calendar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date })
      })
      const data = await res.json()
      if (!res.ok) {
        setEvents(data.events || events)
        setStatusMessage(data.error || 'Failed to add to Calendar')
        setStatusError(true)
        return
      }
      setEvents(data.events || [])
      const addedPhrase = data.addedTo?.length
        ? `Added to ${data.addedTo.join(' and ')}.`
        : 'Nothing to add - already synced.'
      setStatusMessage(
        data.warning ? `${addedPhrase} ${data.warning}` : addedPhrase
      )
      setStatusError(!!data.warning)
    } catch (err) {
      setStatusMessage(err.message || 'Failed to add event to calendar')
      setStatusError(true)
    } finally {
      setSyncingDates(prev => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })
    }
  }

  const sortedEvents = [...events].sort(
    (a, b) => new Date(a.dates?.[0]?.date) - new Date(b.dates?.[0]?.date)
  )

  const direction = sortConfig.direction === 'asc' ? 1 : -1
  const listEvents = [...events].sort((a, b) => {
    const av = getSortValue(a, sortConfig.key)
    const bv = getSortValue(b, sortConfig.key)
    if (av < bv) return -1 * direction
    if (av > bv) return 1 * direction
    return 0
  })

  const handleSetViewMode = mode => {
    setViewMode(mode)
    localStorage.setItem('eventsViewMode', mode)
  }

  const handleSort = key => {
    setSortConfig(prev =>
      prev.key === key
        ? { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
        : { key, direction: 'asc' }
    )
  }

  return (
    <TabLayout
      controls={
        <div className='flex items-center gap-3 '>
          <button
            onClick={runSearch}
            disabled={searching}
            className='px-3 py-0.5 rounded-2xl bg-neutral-200 text-gray-800 disabled:opacity-50 cursor-pointer'
          >
            {searching ? 'Searching...' : 'Run Search'}
          </button>
          {searching && (
            <button
              onClick={cancelSearch}
              className='px-3 py-1 rounded-2xl bg-red-300 text-white cursor-pointer'
            >
              Cancel
            </button>
          )}

          <button
            onClick={() => setShowAddForm(s => !s)}
            className='px-3 py-0.5 rounded-2xl border border-neutral-400 text-white cursor-pointer'
          >
            {showAddForm ? 'Close' : 'Add event'}
          </button>

          <div className='flex-1 flex justify-end items-center gap-3'>
            {viewMode === 'card' && (
              <label
                className='flex items-center gap-1.5 text-neutral-300'
                title={`Card width: ${cardMinWidth}px`}
              >
                <svg
                  viewBox='0 0 24 24'
                  width='12'
                  height='12'
                  fill='currentColor'
                >
                  <rect x='4' y='4' width='6' height='6' />
                  <rect x='14' y='4' width='6' height='6' />
                  <rect x='4' y='14' width='6' height='6' />
                  <rect x='14' y='14' width='6' height='6' />
                </svg>
                <input
                  type='range'
                  aria-label='Card size'
                  min={CARD_MIN_WIDTH}
                  max={CARD_MAX_WIDTH}
                  step={CARD_WIDTH_STEP}
                  value={cardMinWidth}
                  onChange={e => setCardMinWidth(Number(e.target.value))}
                  onPointerUp={e => saveCardMinWidth(Number(e.target.value))}
                  onKeyUp={e => saveCardMinWidth(Number(e.target.value))}
                  className='w-24 cursor-pointer accent-neutral-200'
                />
                <svg
                  viewBox='0 0 24 24'
                  width='16'
                  height='16'
                  fill='currentColor'
                >
                  <rect x='3' y='3' width='18' height='18' />
                </svg>
              </label>
            )}
            <div className='flex rounded-2xl overflow-hidden border border-neutral-500'>
              {['card', 'list'].map(mode => (
                <button
                  key={mode}
                  onClick={() => handleSetViewMode(mode)}
                  className={`px-3 py-0.5 capitalize ${
                    viewMode === mode
                      ? 'bg-neutral-200 text-neutral-900'
                      : 'bg-neutral-800 text-white  cursor-pointer'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
        </div>
      }
      statusBar={
        <StatusBar
          message={statusMessage}
          error={statusError}
          progress={progress}
        />
      }
    >
      {showAddForm && (
        <AddEventForm
          onSubmit={addCustomEvent}
          onCancel={() => setShowAddForm(false)}
          saving={savingEvent}
        />
      )}
      {!loading &&
        (sortedEvents.length === 0 ? (
          <p className='text-neutral-500'>
            No events yet. Run a search to find some.
          </p>
        ) : viewMode === 'list' ? (
          // List view
          <table className='w-full border-collapse'>
            <thead>
              <tr className='text-left text-sm text-neutral-500 border-b'>
                <th className='sticky top-0 z-10 bg-black py-1 pr-4 font-normal'></th>
                {COLUMNS.map(col => (
                  <th
                    key={col.key}
                    className='sticky top-0 z-10 bg-black py-1 pr-4 font-normal'
                  >
                    <button
                      onClick={() => handleSort(col.key)}
                      className='flex items-center gap-1 hover:text-neutral-300'
                    >
                      {col.label}
                      {sortConfig.key === col.key && (
                        <span>
                          {sortConfig.direction === 'asc' ? '▲' : '▼'}
                        </span>
                      )}
                    </button>
                  </th>
                ))}
                <th className='sticky top-0 z-10 bg-black py-1 pr-4 font-normal'>
                  Links
                </th>
                <th className='sticky top-0 z-10 bg-black py-1 font-normal'>
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {listEvents.map(event => {
                const dateRows = event.dates?.length ? event.dates : [null]
                const rowCount = dateRows.length
                return dateRows.map((d, i) => (
                  <tr
                    key={`${event.id}:${d?.date ?? i}`}
                    className={`align-top ${
                      i === rowCount - 1
                        ? 'border-b border-neutral-700 last:border-0'
                        : ''
                    } ${event.favorite ? 'bg-yellow-300/10' : ''}`}
                  >
                    {i === 0 && (
                      <>
                        <td rowSpan={rowCount} className='py-2 pr-4'>
                          {event.image && (
                            <img
                              src={event.image}
                              alt=''
                              className='w-33 rounded object-contain'
                            />
                          )}
                        </td>
                        <td
                          rowSpan={rowCount}
                          className='py-2 pr-4 font-semibold'
                        >
                          <div className='flex items-center gap-2'>
                            <span className=''>
                              <button
                                type='button'
                                onClick={e => {
                                  e.stopPropagation()
                                  toggleFavorite(event.id)
                                }}
                                title={
                                  event.favorite
                                    ? 'Remove favorite'
                                    : 'Favorite'
                                }
                                aria-label={
                                  event.favorite
                                    ? 'Remove favorite'
                                    : 'Favorite'
                                }
                                aria-pressed={!!event.favorite}
                                className={` cursor-pointer drop-shadow-[0_1.5px_1px_rgba(0,0,0,0.8)] ${
                                  event.favorite
                                    ? 'text-yellow-300'
                                    : 'text-neutral-200 hover:text-yellow-300'
                                }`}
                              >
                                <StarIcon
                                  filled={event.favorite}
                                  className={''}
                                />
                              </button>
                            </span>
                            {event.eName}
                            {event.isNew && (
                              <span className='rounded-full ml-auto bg-yellow-300 text-neutral-800 text-xs font-semibold px-2 py-0.5'>
                                New
                              </span>
                            )}
                            {event.source === 'manual' && <CustomBadge />}
                          </div>
                        </td>
                        <td rowSpan={rowCount} className='py-2 pr-4'>
                          {event.venue}
                          {event.address && (
                            <div className='text-xs text-neutral-500'>
                              {event.address.trim()}
                            </div>
                          )}
                        </td>
                        <td rowSpan={rowCount} className='py-2 pr-4'>
                          {renderActs(
                            event.actsList,
                            event.actsDisplay || event.acts?.join(', ') || ''
                          )}
                        </td>
                      </>
                    )}
                    <td className='py-2 pr-4 text-sm'>
                      {d && (
                        <span className='flex items-center gap-1.5 whitespace-nowrap'>
                          {formatDate(d.date)}
                          {(calendarAvailable || caldavAvailable) && (
                            <CalendarButton
                              googleAvailable={calendarAvailable}
                              googleAdded={!!d.calendarEventId}
                              caldavAvailable={caldavAvailable}
                              caldavAdded={!!d.caldavEventId}
                              syncing={syncingDates.has(
                                `${event.id}:${d.date}`
                              )}
                              onClick={() =>
                                addEventToCalendar(event.id, d.date)
                              }
                            />
                          )}
                          {d.isNew && (
                            <span className='rounded-full bg-yellow-300 text-neutral-800 text-[10px] font-semibold px-1.5 py-0.5 text-shadow-none'>
                              New
                            </span>
                          )}
                        </span>
                      )}
                    </td>
                    <td className='py-2 pr-4 text-sm'>
                      <div className='flex flex-col gap-1 whitespace-nowrap'>
                        {d?.urls?.map(u => (
                          <a
                            key={u.url}
                            href={u.url}
                            target='_blank'
                            rel='noreferrer'
                            className='text-blue-600 hover:underline'
                          >
                            {u.name}
                            <StatusBadge status={u.status} sales={u.sales} />
                          </a>
                        ))}
                      </div>
                    </td>
                    {i === 0 && (
                      <>
                        <td rowSpan={rowCount} className='py-2'>
                          <div className='grid grid-cols-[repeat(auto-fill,minmax(40px,1fr))]'>
                            <button
                              onClick={() => deleteEvent(event.id)}
                              className='text-sm px-2 py-0.5  text-red-600 hover:underline cursor-pointer'
                            >
                              delete
                            </button>
                            <button
                              onClick={() =>
                                deleteEvent(event.id, { ignore: true })
                              }
                              title='Delete and exclude from future searches'
                              className='text-sm px-2 py-0.5  text-red-600 hover:underline cursor-pointer'
                            >
                              ignore
                            </button>
                          </div>
                        </td>
                      </>
                    )}
                  </tr>
                ))
              })}
            </tbody>
          </table>
        ) : (
          // Card view
          <ul
            ref={cardGridRef}
            style={{
              gridTemplateColumns: `repeat(auto-fill, minmax(${cardMinWidth}px, 1fr))`,
              // Tailwind v4's text-xs/text-sm read these theme variables, so
              // overriding them here scales the card text (and anything
              // inheriting the base size, like the title) without touching
              // each class. The arbitrary 10px badges use --card-scale.
              '--card-scale': cardTextScale,
              '--text-xs': `calc(0.75rem * ${cardTextScale})`,
              '--text-sm': `calc(0.875rem * ${cardTextScale})`,
              fontSize: `calc(1rem * ${cardTextScale})`
            }}
            className='grid gap-4 overflow-auto mt-5 pb-3'
          >
            {sortedEvents.map(event => (
              <li
                key={event.id}
                className={`relative aspect-6/8 rounded-xl overflow-hidden bg-neutral-800  hover:text-shadow-xlg shadow-black/50${
                  event.favorite
                    ? ' border border-yellow-300'
                    : 'text-neutral-200 hover:text-yellow-200'
                } `}
              >
                {!event.isNew && (
                  <span className='absolute top-2 right-2 z-10 rounded-full bg-yellow-300 text-neutral-800 text-xs font-semibold px-2 py-0.5 shadow'>
                    New
                  </span>
                )}
                <span className='absolute top-2 left-2 z-10'>
                  <button
                    type='button'
                    onClick={e => {
                      e.stopPropagation()
                      toggleFavorite(event.id)
                    }}
                    title={event.favorite ? 'Remove favorite' : 'Favorite'}
                    aria-label={event.favorite ? 'Remove favorite' : 'Favorite'}
                    aria-pressed={!!event.favorite}
                    className={`absolute top-0 left-0 z-10 cursor-pointer drop-shadow-[0_1.5px_1px_rgba(0,0,0,0.8)] ${
                      event.favorite
                        ? 'text-yellow-300'
                        : 'text-neutral-200 hover:text-yellow-200'
                    }`}
                  >
                    <StarIcon filled={event.favorite} className={''} />
                  </button>
                </span>
                {event.image &&
                  (event.dates?.[0]?.urls?.[0]?.url ? (
                    <a
                      href={event.dates[0].urls[0].url}
                      target='_blank'
                      rel='noreferrer'
                      className='absolute inset-0'
                    >
                      <img
                        src={event.image}
                        alt={event.eName || ''}
                        className='absolute inset-0 w-full h-full object-cover opacity-80 hover:opacity-100'
                      />
                    </a>
                  ) : (
                    <img
                      src={event.image}
                      alt={event.eName || ''}
                      className='absolute inset-0 w-full h-full object-cover opacity-80 hover:opacity-100'
                    />
                  ))}
                {!event.image && (
                  <div
                    aria-hidden='true'
                    className={`absolute inset-0 pointer-events-none ${cardGradientClasses(event.gradient, event.id)}`}
                  />
                )}
                <div className='absolute inset-0 bg-linear-to-t from-black to-transparent to-70% pointer-events-none ' />
                <div className='absolute inset-x-0 bottom-0 p-3 flex items-end justify-between gap-2 text-white text-shadow-lg'>
                  <div className='min-w-0 flex-1'>
                    <p className='font-semibold leading-tight'>
                      {event.eName}{' '}
                      {event.source === 'manual' && <CustomBadge />}
                    </p>
                    <p className='text-sm text-neutral-300'>
                      {event.venue}
                      {/* {event.city ? `, ${event.city}` : ""} */}
                    </p>
                    {event.address && (
                      <p className='text-xs text-neutral-300'>
                        {event.address.trim()}
                      </p>
                    )}
                    {event.actsDisplay && (
                      <p className='text-sm mt-1 text-white'>
                        {renderActs(event.actsList, event.actsDisplay)}
                      </p>
                    )}
                    <div className='flex flex-col gap-2 mt-1'>
                      {event.dates?.map(d => (
                        <div
                          key={d.date}
                          className='flex flex-col gap-0.5 text-sm '
                        >
                          {/* Row 1: date, calendar button, "New" badge */}
                          <div className='flex items-center gap-1.5'>
                            <span className='text-neutral-100 shrink-0 flex items-center gap-1.5'>
                              {formatDate(d.date)}
                              {(calendarAvailable || caldavAvailable) && (
                                <CalendarButton
                                  googleAvailable={calendarAvailable}
                                  googleAdded={!!d.calendarEventId}
                                  caldavAvailable={caldavAvailable}
                                  caldavAdded={!!d.caldavEventId}
                                  syncing={syncingDates.has(
                                    `${event.id}:${d.date}`
                                  )}
                                  onClick={() =>
                                    addEventToCalendar(event.id, d.date)
                                  }
                                />
                              )}
                            </span>
                            {d.isNew && (
                              <span className='rounded-full bg-yellow-300 text-neutral-800 text-[length:calc(10px*var(--card-scale))] font-semibold px-1.5 py-0.5 text-shadow-none'>
                                New
                              </span>
                            )}
                          </div>
                          {/* Row 2: ticket links, wrapping onto more lines as needed */}
                          <div className='flex flex-wrap items-center gap-x-3 gap-y-0.5'>
                            {d.urls?.map(u => (
                              <a
                                key={u.url}
                                href={u.url}
                                target='_blank'
                                rel='noreferrer'
                                className='text-blue-300 hover:underline whitespace-nowrap'
                              >
                                {u.name}
                                <StatusBadge
                                  status={u.status}
                                  sales={u.sales}
                                />
                              </a>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className='shrink-0 flex flex-col items-end gap-1 text-shadow-lg'>
                    <button
                      onClick={() => deleteEvent(event.id)}
                      className='text-xs text-red-200 hover:underline rounded-xl px-1.5 py-0.5 text-shadow-lg'
                    >
                      delete
                    </button>
                    <button
                      onClick={() => deleteEvent(event.id, { ignore: true })}
                      title='Delete and exclude from future searches'
                      className='text-xs text-red-200 hover:underline rounded-xl px-1.5 py-0.5 text-shadow-lg'
                    >
                      ignore
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ))}
    </TabLayout>
  )
}
