'use client'
import { useState, useEffect } from 'react'
import StatusBar from './StatusBar'
import TabLayout from './TabLayout'
import { RemoveIcon } from '../assets/SvgIcons'

const DAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday'
]

const NEW_DIGEST = {
  name: '',
  enabled: true,
  recipient: '',
  method: 'auto',
  filters: {
    artists: [],
    cities: [],
    venues: [],
    excludeArtists: false,
    excludeCities: false,
    excludeVenues: false,
    favoritesOnly: false
  },
  trigger: { type: 'weekly', dayOfWeek: 1, dayOfMonth: 1, timeOfDay: '09:00' },
  skipIfEmpty: true
}

const inputClass =
  'border border-neutral-600 rounded px-2 py-1 text-neutral-100 bg-black'
const primaryButton =
  'px-3 py-0.5 rounded-2xl bg-neutral-200 text-neutral-800 cursor-pointer disabled:opacity-50'
const linkButton =
  'text-sm text-neutral-300 hover:underline cursor-pointer disabled:opacity-50'

async function request(url, method = 'GET', body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body)
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Request failed')
  return data
}

const METHOD_NAMES = { smtp: 'SMTP', gmail: 'Google' }

function describeSchedule({ type, dayOfWeek, dayOfMonth, timeOfDay }) {
  if (type === 'on-new') return 'When new events are found'
  if (type === 'daily') return `Daily at ${timeOfDay}`
  if (type === 'monthly') {
    return `Monthly on day ${dayOfMonth} at ${timeOfDay}`
  }
  return `${DAYS[dayOfWeek]}s at ${timeOfDay}`
}

function describeFilters(filters) {
  const parts = LIST_FILTERS.filter(([key]) => filters[key].length > 0).map(
    ([key, , excludeKey]) =>
      `${filters[excludeKey] ? 'not ' : ''}${filters[key].join(' or ')}`
  )
  if (filters.favoritesOnly) parts.push('favorites only')
  return parts.join(' · ') || 'All upcoming events'
}

const LIST_FILTERS = [
  ['artists', 'Artists', 'excludeArtists'],
  ['cities', 'Cities', 'excludeCities'],
  ['venues', 'Venues', 'excludeVenues']
]
const NO_PENDING = { artists: '', cities: '', venues: '' }

// `values` plus `text`, unless it's blank or already there
function addValue(values, text) {
  const value = text.trim()
  if (!value) return values
  if (values.some(v => v.toLowerCase() === value.toLowerCase())) return values
  return [...values, value]
}

// A list of values shown as removable chips, with a text box that suggests
// known values but accepts anything. `text` is typed but not yet added.
function ListPicker({
  id,
  label,
  values,
  options,
  onChange,
  text,
  onTextChange,
  exclude,
  onExcludeChange
}) {
  const add = () => {
    onTextChange('')
    onChange(addValue(values, text))
  }

  return (
    <div className='bg-neutral-800 border rounded-xl border-neutral-500 p-2'>
      <div className='flex items-center justify-between pt-3 gap-2 text-sm mb-1'>
        <label className='text-neutral-200 font-bold ' htmlFor={id}>
          {label}
        </label>
        <label className='flex items-center gap-1 text-neutral-400'>
          <input
            type='checkbox'
            checked={exclude}
            onChange={e => onExcludeChange(e.target.checked)}
            aria-label={`Exclude these ${label.toLowerCase()}`}
          />
          Exclude these
        </label>
      </div>
      {values.length > 0 && (
        <ul className='flex flex-wrap gap-1 mb-1'>
          {values.map(v => (
            <li
              key={v}
              className='flex items-center gap-1 rounded-2xl bg-neutral-700 px-2 py-0.5 text-sm text-neutral-100'
            >
              {v}
              <button
                type='button'
                onClick={() => onChange(values.filter(x => x !== v))}
                aria-label={`Remove ${v}`}
                className='cursor-pointer'
              >
                <RemoveIcon className='w-3 h-3' />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className='flex gap-2'>
        <input
          id={id}
          list={`${id}-options`}
          value={text}
          onChange={e => onTextChange(e.target.value)}
          onKeyDown={e => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            add()
          }}
          className={`${inputClass} w-full`}
        />
        <button type='button' onClick={add} className={linkButton}>
          Add
        </button>
      </div>
      <datalist id={`${id}-options`}>
        {options
          .filter(o => !values.includes(o))
          .map(o => (
            <option key={o} value={o} />
          ))}
      </datalist>
    </div>
  )
}

// Match count for the form as it stands, refreshed shortly after each change.
function usePreview(form) {
  const [preview, setPreview] = useState(null)
  const body = JSON.stringify(form)

  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/digests/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          signal: controller.signal
        })
        const data = await res.json()
        setPreview(res.ok ? data : { error: data.error })
      } catch (err) {
        if (err.name !== 'AbortError') setPreview({ error: err.message })
      }
    }, 300)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [body])

  return preview
}

function DigestForm({ initial, options, onSave, onCancel, saving }) {
  const [form, setForm] = useState(initial)
  const [pending, setPending] = useState(NO_PENDING)
  const [showEmail, setShowEmail] = useState(false)

  // Text still sitting in a filter box counts toward the preview and the save.
  // Adding it as a chip on blur instead would shift the buttons below just as
  // they're clicked.
  const draft = {
    ...form,
    filters: {
      ...form.filters,
      ...Object.fromEntries(
        LIST_FILTERS.map(([key]) => [
          key,
          addValue(form.filters[key], pending[key])
        ])
      )
    }
  }
  const preview = usePreview(draft)

  const set = patch => setForm(f => ({ ...f, ...patch }))
  const setFilter = patch =>
    setForm(f => ({ ...f, filters: { ...f.filters, ...patch } }))
  const setTrigger = patch =>
    setForm(f => ({ ...f, trigger: { ...f.trigger, ...patch } }))
  const { trigger, filters } = form
  const onNew = trigger.type === 'on-new'
  const method = form.method ?? 'auto'
  const { smtp, gmail } = options?.recipients ?? {}
  const settingsRecipient = { auto: smtp || gmail, smtp, gmail }[method]

  return (
    <form
      onSubmit={e => {
        e.preventDefault()
        onSave(draft)
      }}
      className='flex flex-col gap-4 py-3 max-w-3xl text-neutral-200'
    >
      <label className='flex flex-col gap-1'>
        <span className='text-sm text-neutral-400'>Name</span>
        <input
          value={form.name}
          onChange={e => set({ name: e.target.value })}
          placeholder='Oakland shows'
          maxLength={80}
          required
          className={inputClass}
        />
      </label>

      <fieldset className='flex flex-col gap-3'>
        <legend className='font-bold mb-1'>Which events</legend>
        <p className='text-sm text-neutral-500'>
          An event has to match every filter you fill in, and any one value
          within it. A filter set to exclude drops events matching any of its
          values. Leave them all empty to include everything.
        </p>
        {LIST_FILTERS.map(([key, label, excludeKey]) => (
          <ListPicker
            key={key}
            id={`digest-${key}`}
            label={label}
            values={filters[key]}
            options={options?.[key] || []}
            onChange={values => setFilter({ [key]: values })}
            text={pending[key]}
            onTextChange={text => setPending(p => ({ ...p, [key]: text }))}
            exclude={!!filters[excludeKey]}
            onExcludeChange={checked => setFilter({ [excludeKey]: checked })}
          />
        ))}
        <label className='flex items-center gap-2 text-sm'>
          <input
            type='checkbox'
            checked={filters.favoritesOnly}
            onChange={e => setFilter({ favoritesOnly: e.target.checked })}
          />
          Favorite events only
        </label>
      </fieldset>

      <fieldset>
        <legend className='font-bold mb-1'>When to send</legend>
        <div className='flex flex-wrap items-center gap-2 text-sm'>
          <select
            aria-label='Frequency'
            value={trigger.type}
            onChange={e => setTrigger({ type: e.target.value })}
            className={inputClass}
          >
            <option value='daily'>Daily</option>
            <option value='weekly'>Weekly</option>
            <option value='monthly'>Monthly</option>
            <option value='on-new'>When new events are found</option>
          </select>
          {trigger.type === 'weekly' && (
            <select
              aria-label='Day of week'
              value={trigger.dayOfWeek}
              onChange={e => setTrigger({ dayOfWeek: Number(e.target.value) })}
              className={inputClass}
            >
              {DAYS.map((day, i) => (
                <option key={day} value={i}>
                  {day}
                </option>
              ))}
            </select>
          )}
          {trigger.type === 'monthly' && (
            <select
              aria-label='Day of month'
              value={trigger.dayOfMonth}
              onChange={e => setTrigger({ dayOfMonth: Number(e.target.value) })}
              className={inputClass}
            >
              {Array.from({ length: 28 }, (_, i) => (
                <option key={i + 1} value={i + 1}>
                  Day {i + 1}
                </option>
              ))}
            </select>
          )}
          {!onNew && (
            <>
              <span>at</span>
              <input
                type='time'
                aria-label='Time of day'
                value={trigger.timeOfDay}
                onChange={e => setTrigger({ timeOfDay: e.target.value })}
                required
                className={inputClass}
              />
              <span className='text-neutral-500'>(server time)</span>
            </>
          )}
        </div>
        {onNew && (
          <p className='text-sm text-neutral-500 mt-1'>
            The automatic email lists only newly found events. Preview and Send
            now show all matching upcoming events.
          </p>
        )}
      </fieldset>

      <label className='flex flex-col gap-1'>
        <span className='text-sm text-neutral-400'>Send via</span>
        <select
          value={method}
          onChange={e => set({ method: e.target.value })}
          className={inputClass}
        >
          <option value='auto'>Automatic (SMTP if set up, else Google)</option>
          <option value='smtp'>SMTP</option>
          <option value='gmail'>Google</option>
        </select>
      </label>

      <label className='flex flex-col gap-1'>
        <span className='text-sm text-neutral-400'>Send to</span>
        <input
          type='email'
          value={form.recipient}
          onChange={e => set({ recipient: e.target.value })}
          placeholder={
            settingsRecipient
              ? `${settingsRecipient} (from Settings)`
              : 'name@example.com'
          }
          className={inputClass}
        />
      </label>

      <div className='flex flex-col gap-1 text-sm'>
        {!onNew && (
          <label className='flex items-center gap-2'>
            <input
              type='checkbox'
              checked={form.skipIfEmpty}
              onChange={e => set({ skipIfEmpty: e.target.checked })}
            />
            Don&apos;t send when nothing matches
          </label>
        )}
        <label className='flex items-center gap-2'>
          <input
            type='checkbox'
            checked={form.enabled}
            onChange={e => set({ enabled: e.target.checked })}
          />
          Turn this digest on
        </label>
      </div>

      <div className='flex flex-wrap items-center gap-3 border-t border-neutral-700 pt-3'>
        <button type='submit' disabled={saving} className={primaryButton}>
          {saving ? 'Saving...' : 'Save digest'}
        </button>
        <button type='button' onClick={onCancel} className={linkButton}>
          Cancel
        </button>
        <span aria-live='polite' className='text-sm ml-auto'>
          {!preview ? (
            'Counting matches...'
          ) : preview.error ? (
            <span className='text-red-600'>{preview.error}</span>
          ) : (
            `${preview.count} matching ${preview.count === 1 ? 'event' : 'events'} right now${onNew ? '; only newly found ones are emailed' : ''}`
          )}
        </span>
        <button
          type='button'
          onClick={() => setShowEmail(s => !s)}
          aria-expanded={showEmail}
          className={linkButton}
        >
          {showEmail ? 'Hide email' : 'Preview email'}
        </button>
      </div>

      {showEmail && preview?.html && (
        <div>
          <p className='text-sm text-neutral-400 mb-1'>
            Subject: {preview.subject}
          </p>
          <iframe
            title='Email preview'
            sandbox=''
            srcDoc={preview.html}
            className='w-full h-[32rem] rounded bg-white'
          />
        </div>
      )}
    </form>
  )
}

export default function DigestsTab() {
  const [digests, setDigests] = useState(null)
  const [options, setOptions] = useState(null)
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState('')
  const [status, setStatus] = useState({ message: '', error: false })

  const report = (message, error = false) => setStatus({ message, error })

  useEffect(() => {
    request('/api/digests')
      .then(data => setDigests(data.digests))
      .catch(err => report(err.message, true))
    // Suggestions are a convenience; the form works without them.
    request('/api/digests/options')
      .then(setOptions)
      .catch(err => report(err.message, true))
  }, [])

  // Runs one action at a time, showing its result or error in the status bar.
  const run = async (key, action) => {
    setBusy(key)
    try {
      report(await action())
    } catch (err) {
      report(err.message, true)
    } finally {
      setBusy('')
    }
  }

  const save = form =>
    run('save', async () => {
      const { digest } = await request(
        form.id ? `/api/digests/${form.id}` : '/api/digests',
        form.id ? 'PATCH' : 'POST',
        form
      )
      setDigests(list =>
        form.id
          ? list.map(d => (d.id === digest.id ? digest : d))
          : [...list, digest]
      )
      setEditing(null)
      return `Saved "${digest.name}"`
    })

  const toggle = digest =>
    run(digest.id, async () => {
      const data = await request(`/api/digests/${digest.id}`, 'PATCH', {
        enabled: !digest.enabled
      })
      setDigests(list => list.map(d => (d.id === digest.id ? data.digest : d)))
      return `"${digest.name}" is ${data.digest.enabled ? 'on' : 'off'}`
    })

  const sendNow = digest =>
    run(digest.id, async () => {
      report(`Sending "${digest.name}"...`)
      const { count, to } = await request(
        `/api/digests/${digest.id}/send`,
        'POST'
      )
      return `Sent ${count} ${count === 1 ? 'event' : 'events'} to ${to}`
    })

  const remove = digest => {
    if (!window.confirm(`Delete the digest "${digest.name}"?`)) return
    run(digest.id, async () => {
      await request(`/api/digests/${digest.id}`, 'DELETE')
      setDigests(list => list.filter(d => d.id !== digest.id))
      return `Deleted "${digest.name}"`
    })
  }

  return (
    <TabLayout
      description='Email digests of all upcoming events, or only the artists, cities or venues you choose, sent on a schedule or when a search finds new events.'
      controls={
        !editing && (
          <button
            type='button'
            onClick={() => setEditing(NEW_DIGEST)}
            disabled={!digests}
            className={primaryButton}
          >
            New digest
          </button>
        )
      }
      statusBar={<StatusBar message={status.message} error={status.error} />}
    >
      {options && !options.emailReady && (
        <p className='text-sm text-amber-200 border border-amber-200 rounded p-2 my-3'>
          Email isn&apos;t set up yet, so digests can&apos;t be sent. Configure
          SMTP or connect Google in Settings.
        </p>
      )}
      {editing ? (
        <DigestForm
          key={editing.id || 'new'}
          initial={editing}
          options={options}
          onSave={save}
          onCancel={() => setEditing(null)}
          saving={busy === 'save'}
        />
      ) : !digests ? null : digests.length === 0 ? (
        <p className='text-neutral-500 py-3'>No digests yet.</p>
      ) : (
        <ul>
          {digests.map(d => (
            <li
              key={d.id}
              className='flex flex-wrap items-center gap-x-4 gap-y-1 py-3 border-b last:border-0 border-neutral-700'
            >
              <div
                className={`min-w-0 flex-1 ${d.enabled ? '' : 'opacity-50'}`}
              >
                <p className='font-bold text-neutral-100'>{d.name}</p>
                <p className='text-sm text-neutral-300'>
                  {describeFilters(d.filters)}
                </p>
                <p className='text-sm text-neutral-500'>
                  {describeSchedule(d.trigger)}
                  {d.recipient && ` · to ${d.recipient}`}
                  {METHOD_NAMES[d.method] && ` · via ${METHOD_NAMES[d.method]}`}
                </p>
              </div>
              <label className='flex items-center gap-1 text-sm text-neutral-300'>
                <input
                  type='checkbox'
                  checked={d.enabled}
                  disabled={!!busy}
                  onChange={() => toggle(d)}
                />
                On
              </label>
              <button
                type='button'
                onClick={() => setEditing(d)}
                disabled={!!busy}
                className={linkButton}
              >
                Edit
              </button>
              <button
                type='button'
                onClick={() => sendNow(d)}
                disabled={!!busy}
                className={linkButton}
              >
                Send now
              </button>
              <button
                type='button'
                onClick={() => remove(d)}
                disabled={!!busy}
                aria-label={`Delete ${d.name}`}
                title='Delete'
                className='text-red-600 cursor-pointer disabled:opacity-50'
              >
                <RemoveIcon className='w-4 h-4' />
              </button>
            </li>
          ))}
        </ul>
      )}
    </TabLayout>
  )
}
