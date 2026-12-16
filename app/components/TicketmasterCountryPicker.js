'use client'

import { useState } from 'react'
import { TICKETMASTER_COUNTRIES, EUROPEAN_COUNTRY_CODES } from '@/lib/ticketmasterCountries.js'

export default function TicketmasterCountryPicker({ value = [], onChange }) {
  const [search, setSearch] = useState('')
  const term = search.trim().toLowerCase()
  const matches = TICKETMASTER_COUNTRIES.filter(country =>
    `${country.name} ${country.code}`.toLowerCase().includes(term)
  )
  const toggle = code => onChange(value.includes(code)
    ? value.filter(c => c !== code) : [...value, code])

  return (
    <fieldset className='flex flex-col gap-2 text-sm'>
      <legend className='mb-1'>Countries</legend>
      <p className='text-neutral-400'>
        Search entire countries, including venues with missing or zero coordinates.
        Availability varies by country. Each selected country adds API requests.
      </p>
      <div className='flex flex-wrap gap-2'>
        <button
          type='button'
          onClick={() => onChange([...new Set([...value, ...EUROPEAN_COUNTRY_CODES])])}
          className='px-3 py-1 rounded-2xl bg-neutral-300 text-neutral-800 cursor-pointer'
        >
          Add European countries (including UK)
        </button>
        <button
          type='button'
          onClick={() => onChange([])}
          disabled={value.length === 0}
          className='px-3 py-1 rounded-2xl border border-neutral-400 disabled:opacity-50 cursor-pointer'
        >
          Clear countries
        </button>
      </div>
      <p aria-live='polite'>{value.length} countries selected</p>
      {value.length > 0 && (
        <div className='flex flex-wrap gap-2'>
          {TICKETMASTER_COUNTRIES.filter(c => value.includes(c.code)).map(country => (
            <button
              key={country.code}
              type='button'
              onClick={() => toggle(country.code)}
              aria-label={`Remove ${country.name}`}
              className='bg-neutral-700 border border-neutral-600 rounded px-2 py-1 cursor-pointer'
            >
              {country.name} ×
            </button>
          ))}
        </div>
      )}
      <label className='flex flex-col gap-1'>
        Find a country
        <input
          type='search'
          value={search}
          onChange={event => setSearch(event.target.value)}
          placeholder='Country name or code'
          className='border border-neutral-400 rounded px-2 py-1'
        />
      </label>
      <div className='grid sm:grid-cols-2 gap-2 max-h-56 overflow-auto border border-neutral-600 rounded p-2'>
        {matches.map(country => (
          <label key={country.code} className='flex items-center gap-2'>
            <input
              type='checkbox'
              checked={value.includes(country.code)}
              onChange={() => toggle(country.code)}
            />
            {country.name} ({country.code})
          </label>
        ))}
        {matches.length === 0 && <p>No supported countries match.</p>}
      </div>
    </fieldset>
  )
}
