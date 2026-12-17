'use client'
import { useState, useEffect } from 'react'
import StatusBar from './StatusBar'
import TabLayout from './TabLayout'
import { RemoveIcon } from '../assets/SvgIcons'
import { parseArtistNames } from '../../lib/artistNames'

export default function ArtistListManager({ apiPath, addLabel, description }) {
  const [artists, setArtists] = useState([])
  const [loading, setLoading] = useState(false)
  const [input, setInput] = useState('')
  const [statusMessage, setStatusMessage] = useState('')
  const [statusError, setStatusError] = useState(false)
  const [shortcutHint, setShortcutHint] = useState('⌘+Enter / Ctrl+Enter')

  useEffect(() => {
    const platform =
      navigator.userAgentData?.platform || navigator.platform || ''
    setShortcutHint(/mac/i.test(platform) ? '⌘+Enter' : 'Ctrl+Enter')
  }, [])

  const load = () => {
    setLoading(true)
    setStatusMessage('Loading...')
    setStatusError(false)
    fetch(apiPath)
      .then(res => res.json())
      .then(data => {
        setArtists(data.artists || [])
        setStatusMessage(`Loaded ${data.artists?.length || 0} artists`)
        setStatusError(false)
      })
      .catch(err => {
        setStatusMessage(err.message || 'Failed to load artists')
        setStatusError(true)
      })
      .finally(() => setLoading(false))
  }

  useEffect(load, [apiPath])

  const addArtist = async e => {
    e.preventDefault()
    // Strips tabs, non-breaking/zero-width characters, bullet prefixes and
    // duplicate lines from pasted text.
    const newNames = parseArtistNames(input)

    const existingArtists = artists
    const filteredNames = newNames.filter(
      name => !existingArtists.includes(name)
    )
    const ignoredNames = newNames.filter(name => existingArtists.includes(name))
    let ignoredMsg = ''
    ignoredNames.length > 0
      ? (ignoredMsg = `(${ignoredNames.length} artists ignored, already in list)`)
      : ''
    if (filteredNames.length === 0) {
      setStatusMessage(ignoredMsg)
      return
    }
    const res = await fetch(apiPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        filteredNames.length === 1
          ? { name: filteredNames[0] }
          : { names: filteredNames }
      )
    })
    const data = await res.json()
    if (!res.ok) {
      setStatusMessage(data.error || 'Failed to add artist')
      setStatusError(true)
      return
    }
    setArtists(data.artists)
    setInput('')

    setStatusMessage(
      filteredNames.length === 1
        ? `Added ${filteredNames[0]} ${ignoredMsg}`
        : `Added ${filteredNames.length} artists ${ignoredMsg}`
    )
    setStatusError(false)
  }

  const sortedArtists = [...artists].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' })
  )

  const removeArtist = async name => {
    const res = await fetch(apiPath, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    })
    const data = await res.json()
    if (!res.ok) {
      setStatusMessage(data.error || 'Failed to remove artist')
      setStatusError(true)
      return
    }
    setArtists(data.artists)
    setStatusMessage(`Removed ${name}`)
    setStatusError(false)
  }

  return (
    <TabLayout
      controls={
        <form onSubmit={addArtist} className='flex  gap-2 w-full'>
          <textarea
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                e.currentTarget.form?.requestSubmit()
              }
            }}
            placeholder={'Artist name, or paste a list (one per line)'}
            rows={3}
            className='border rounded px-2 py-1 w-full'
          />
          <div className='flex flex-col items-center gap-2'>
            <button
              type='submit'
              className='px-3 py-0.5 rounded-2xl bg-neutral-200 text-neutral-800 cursor-pointer'
            >
              {addLabel}
            </button>
            <span className='text-xs text-neutral-500 shrink-0'>
              {shortcutHint}
            </span>
          </div>
        </form>
      }
      description={description}
      statusBar={<StatusBar message={statusMessage} error={statusError} />}
    >
      {!loading &&
        (sortedArtists.length === 0 ? (
          <p className='text-neutral-500'>No artists yet.</p>
        ) : (
          <table className='w-full border-collapse'>
            <thead>
              <tr className='text-left text-sm text-neutral-500'>
                <th className='sticky top-0 z-10 bg-black py-1 pr-4 font-normal border-b border-neutral-700'>
                  Artist
                </th>
                <th className='sticky top-0 z-10 bg-black py-1 font-normal border-b border-neutral-700'>
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {sortedArtists.map(name => (
                <tr
                  key={name}
                  className='border-b last:border-0 text-neutral-200 hover:text-neutral-100'
                >
                  <td className='py-1 pr-4'>{name}</td>
                  <td className='py-1'>
                    <button
                      onClick={() => removeArtist(name)}
                      title='Remove'
                      aria-label='Remove'
                      className='text-sm text-red-600 hover:underline cursor-pointer'
                    >
                      <RemoveIcon className='w-5 h-5 md:w-4 sm:h-4 shrink-0' />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
    </TabLayout>
  )
}
