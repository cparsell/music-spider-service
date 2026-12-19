'use client'
import { useEffect, useState } from 'react'
import Image from 'next/image'
import ArtistAutocomplete from './ArtistAutocomplete'
import StatusBar from './StatusBar'
import TabLayout from './TabLayout'
import { parseArtistNames } from '../../lib/artistNames'

const labels = { verified: 'Verified', automatically_matched: 'Automatically matched', needs_review: 'Needs review', unresolved: 'Unresolved' }
async function request(url, data) {
  const res = await fetch(url, data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : undefined)
  const value = await res.json()
  if (!res.ok) throw new Error(value.error || 'Artist request failed')
  return value
}

export default function ArtistIdentityManager({ description }) {
  const [artists, setArtists] = useState([])
  const [identities, setIdentities] = useState([])
  const [input, setInput] = useState('')
  const [filter, setFilter] = useState('')
  const [review, setReview] = useState(null)
  const [alias, setAlias] = useState('')
  const [additional, setAdditional] = useState(false)
  const [status, setStatus] = useState('Loading artists…')
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [searchKey, setSearchKey] = useState(0)

  const load = async () => {
    const data = await request('/api/artists/manual')
    setArtists(data.artists)
    setIdentities(data.identities)
    return data
  }
  useEffect(() => {
    let stale = false
    request('/api/artists/manual').then(data => {
      if (!stale) { setArtists(data.artists); setIdentities(data.identities); setStatus('Ready. Review uncertain matches before searching.') }
    }).catch(err => { if (!stale) { setStatus(err.message); setError(true) } })
    return () => { stale = true }
  }, [])

  const run = async action => {
    setBusy(true); setError(false)
    try { await action() }
    catch (err) { setStatus(err.message); setError(true) }
    finally { setBusy(false) }
  }
  const addSelection = async (candidate, query) => {
    const data = await request('/api/artists/manual', { name: query, selectionId: candidate.id })
    await load()
    setStatus(data.duplicate ? `${candidate.name} is already selected; kept one saved artist.` : `Selected ${candidate.name}`)
    setError(false); setSearchKey(k => k + 1)
  }
  const update = async data => {
    const result = await request('/api/artists/identities', data)
    setIdentities(result.identities)
    if (result.errors?.length) throw new Error(result.errors.join(' '))
    setStatus(data.action === 'bulk' ? `Resolved a batch of up to 10 artists. ${result.remaining} still eligible.` : 'Artist updated')
    setReview(null); setAlias('')
  }
  const visible = identities.filter(a => [a.originalName, a.name, ...a.aliases].some(n => n.toLowerCase().includes(filter.toLowerCase())))

  return (
    <TabLayout description={description} statusBar={<StatusBar message={status} error={error} />}
      controls={<div className='w-full space-y-4'>
        <ArtistAutocomplete key={searchKey} disabled={busy} onSelect={addSelection} />
        <form className='flex gap-2' onSubmit={e => { e.preventDefault(); run(async () => {
          const names = parseArtistNames(input)
          if (!names.length) throw new Error('Enter at least one artist')
          await request('/api/artists/manual', { names }); await load(); setInput(''); setStatus('Saved manual artist names')
        }) }}>
          <label className='flex-1 text-sm'>Or add names manually
            <textarea value={input} onChange={e => setInput(e.target.value)} rows={2} placeholder='One artist per line'
              onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); e.currentTarget.form.requestSubmit() } }}
              className='block w-full border rounded px-2 py-1' />
          </label>
          <button type='submit' disabled={busy} className='self-end px-3 py-1 rounded bg-neutral-200 text-neutral-800'>Add manually</button>
        </form>
      </div>}>
      <div className='flex flex-wrap gap-3 mb-4 items-center'>
        <label className='text-sm'>Filter artists <input value={filter} onChange={e => setFilter(e.target.value)} className='border rounded px-2 py-1' /></label>
        <button disabled={busy} onClick={() => run(() => update({ action: 'bulk' }))} className='border rounded px-3 py-1 text-sm'>Resolve next 10</button>
      </div>
      <p className='text-xs text-neutral-500 mb-3'>Saved names and imported library artists. Removing a saved name leaves library imports intact. Uncertain suggestions never confirm an artist automatically.</p>
      <ul className='divide-y divide-neutral-700'>
        {visible.map(artist => (
          <li key={artist.id} className='py-3 space-y-2'>
            <div className='flex flex-wrap gap-3 items-center'>
              {artist.image && <Image src={artist.image} alt='' width={48} height={48} unoptimized className='w-12 h-12 object-cover rounded' />}
              <div className='flex-1'><p>{artist.name}</p>
                {artist.name !== artist.originalName && <p className='text-xs text-neutral-400'>Original: {artist.originalName}</p>}
                <p className='text-xs text-neutral-400'>Ticketmaster: {labels[artist.status]}{artist.manualOnly ? ' · Manual names only' : ''} · {artist.sources.filter(s => s !== 'search').join(', ') || 'Search list'}</p>
                {!!artist.aliases.length && <p className='text-xs text-neutral-500'>Alternative names: {artist.aliases.join(', ')}</p>}
              </div>
              <button disabled={busy} onClick={() => { setReview(review === artist.id ? null : artist.id); setAlias(''); setAdditional(false) }} className='border rounded px-2 py-1 text-sm'>Review / correct</button>
              {artists.includes(artist.originalName) && <button disabled={busy} className='text-red-500 text-sm' onClick={() => run(async () => {
                const res = await fetch('/api/artists/manual', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: artist.originalName }) })
                if (!res.ok) throw new Error('Could not remove saved artist')
                await load(); setStatus(`Removed saved name ${artist.originalName}`)
              })}>Remove saved name</button>}
            </div>
            {review === artist.id && <div className='border rounded p-3 space-y-3'>
              <ArtistAutocomplete initialQuery={artist.originalName} disabled={busy} onSelect={async candidate => { await update({ action: 'verify', id: artist.id, selectionId: candidate.id, additional }) }} />
              {!!artist.providerIds.ticketmaster?.length && <label className='flex gap-2 text-sm items-center'>
                <input type='checkbox' checked={additional} onChange={e => setAdditional(e.target.checked)} />
                Keep existing selections and add another listing for this artist
              </label>}
              {artist.candidates?.length > 0 && <p className='text-xs text-neutral-400'>Suggestions are available above. Search a more specific name to compare alternatives.</p>}
              <div className='flex flex-wrap gap-3'>
                <button disabled={busy || artist.status === 'verified'} className='border rounded px-2 py-1 text-sm' onClick={() => run(() => update({ action: 'resolve', id: artist.id }))}>Retry resolution</button>
                <button disabled={busy} className='border rounded px-2 py-1 text-sm' onClick={() => run(() => update({ action: 'manual', id: artist.id }))}>Use manual names only</button>
              </div>
              <form className='flex gap-2' onSubmit={e => { e.preventDefault(); run(() => update({ action: 'alias', id: artist.id, alias })) }}>
                <label className='text-sm flex-1'>Alternative name <input value={alias} onChange={e => setAlias(e.target.value)} maxLength={120} className='border rounded px-2 py-1 w-full' /></label>
                <button disabled={busy || !alias.trim()} className='border rounded px-2 py-1 self-end text-sm'>Save alternative name</button>
              </form>
            </div>}
          </li>
        ))}
      </ul>
      {visible.length === 0 && <p className='text-neutral-500'>No artists to show.</p>}
    </TabLayout>
  )
}
