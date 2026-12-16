'use client'
import { useEffect, useId, useState } from 'react'
import Image from 'next/image'
import { scheduleArtistLookup } from '../../lib/artistAutocomplete'

export default function ArtistAutocomplete({ initialQuery = '', onSelect, disabled = false }) {
  const [query, setQuery] = useState(initialQuery)
  const [result, setResult] = useState({ query: '', candidates: [] })
  const [active, setActive] = useState(0)
  const [open, setOpen] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [selectionError, setSelectionError] = useState('')
  const id = useId()
  const term = query.trim()
  const eligible = term.length >= 2 && term.length <= 120
  const candidates = result.query === term ? result.candidates : []
  const loading = eligible && result.query !== term

  useEffect(() => {
    return scheduleArtistLookup(term, data => { setResult(data); setActive(0) })
  }, [term])

  const select = async candidate => {
    if (selecting || disabled) return
    setSelecting(true)
    setSelectionError('')
    try { await onSelect(candidate, term); setOpen(false) }
    catch (err) { setSelectionError(err.message) }
    finally { setSelecting(false) }
  }

  return (
    <div className='w-full space-y-2'>
      <label htmlFor={id} className='block text-sm'>Find an artist on Ticketmaster</label>
      <input id={id} role='combobox' aria-autocomplete='list' aria-expanded={open && eligible}
        aria-controls={`${id}-results`} aria-activedescendant={open && candidates[active] ? `${id}-option-${active}` : undefined}
        aria-describedby={`${id}-hint`} autoComplete='off' value={query} maxLength={120}
        disabled={disabled || selecting} className='border rounded px-2 py-1 w-full'
        onChange={e => { setQuery(e.target.value); setOpen(true); setSelectionError('') }}
        onFocus={() => setOpen(true)} onBlur={e => { if (!e.currentTarget.parentElement.contains(e.relatedTarget)) setOpen(false) }}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.preventDefault(); setOpen(false) }
          if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
            e.preventDefault(); setOpen(true)
            setActive(i => candidates.length ? (i + (e.key === 'ArrowDown' ? 1 : -1) + candidates.length) % candidates.length : 0)
          }
          if (e.key === 'Enter' && open && candidates[active]) { e.preventDefault(); select(candidates[active]) }
        }} />
      <p id={`${id}-hint`} className='text-xs text-neutral-500'>Type at least two characters. Use arrow keys and Enter to select. Spelling suggestions require your confirmation.</p>
      <div role='status' aria-live='polite' className='text-sm'>
        {loading && open ? 'Searching artists…' : selecting ? 'Saving selection…' : ''}
        {result.query === term && result.error}
        {selectionError}
        {open && eligible && !loading && !result.error && candidates.length === 0 && 'No matches. You can still add the name manually below.'}
        {open && result.incomplete && 'More candidates exist. Refine the name before selecting.'}
      </div>
      <ul id={`${id}-results`} role='listbox' aria-label='Artist matches' className={open && candidates.length ? 'border rounded max-h-80 overflow-y-auto' : ''}>
        {open && candidates.map((candidate, i) => (
          <li key={candidate.id} id={`${id}-option-${i}`} role='option' aria-selected={active === i}
            onMouseDown={e => e.preventDefault()} onClick={() => select(candidate)}
            onMouseEnter={() => setActive(i)} className={`flex gap-3 p-2 cursor-pointer ${active === i ? 'bg-neutral-700' : ''}`}>
            {candidate.image && <Image src={candidate.image} alt='' width={48} height={48} unoptimized className='object-cover rounded w-12 h-12' />}
            <div><p>{candidate.name}</p><p className='text-xs text-neutral-400'>{candidate.classification.join(' · ') || 'Classification unavailable'}
              {candidate.upcomingEvents !== null && ` · ${candidate.upcomingEvents} upcoming listings`}</p>
              <span className='text-xs text-neutral-500'>Ticketmaster · Select this artist</span></div>
          </li>
        ))}
      </ul>
    </div>
  )
}
