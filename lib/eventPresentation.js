export function formatAddress(...parts) {
 const seen = new Set()
 return parts.flatMap(p => typeof p === 'string' ? p.split(',') : []).map(p => p.trim()).filter(p => {
 const key = p.toLowerCase()
 if (!key || key === 'undefined' || key === 'null' || seen.has(key)) return false
 seen.add(key)
 return true
 }).join(', ')
}
export function uniqueTicketLinks(links = []) {
 const seen = new Set()
 return links.filter(link => {
 let key = link.url?.trim()
 try { key = new URL(key).href } catch { /* Keep legacy URLs. */ }
 if (!key || seen.has(key)) return false
 seen.add(key)
 return true
 })
}
export function countryLabel(event, locale) {
 if (event.country) return event.country
 if (!/^[A-Z]{2}$/.test(event.countryCode || '')) return ''
 try { return new Intl.DisplayNames(locale, {type: 'region'}).of(event.countryCode) } catch { return event.countryCode }
}
export function formatEventDate(entry, locale) {
 const info = entry.presentation || {}
 const dateOnly = info.timeUnknown || (!info.localTime && /^\d{4}-\d{2}-\d{2}$/.test(entry.date))
 const value = dateOnly && info.localDate ? info.localDate : entry.date
 const floating = !dateOnly && info.localDate && info.localTime && !info.absoluteTime
 const date = new Date(dateOnly ? value.slice(0,10) + 'T12:00:00Z' : floating ? info.localDate + 'T' + info.localTime + 'Z' : value)
 if (isNaN(date)) return String(value)
 const options = {year: 'numeric', month: 'numeric', day: 'numeric', ...(dateOnly ? {timeZone: 'UTC'} : {hour: '2-digit', minute: '2-digit', ...(floating ? {timeZone: 'UTC'} : info.timeZone ? {timeZone: info.timeZone} : {})})}
 try { return new Intl.DateTimeFormat(locale, options).format(date) } catch { delete options.timeZone; return new Intl.DateTimeFormat(locale, options).format(date) }
}

// Only explicit festival attraction metadata establishes a shared edition.
export function festivalEdition(item) {
 const festival = item._embedded?.attractions?.find(a => a.id && a.classifications?.some(c => [c.type?.name, c.subType?.name].some(n => n?.toLowerCase() === 'festival')))
 const venue = item._embedded?.venues?.[0]
 const year = item.dates?.start?.localDate?.slice(0, 4)
 return festival && venue?.id && year && festival.name?.includes(year) ? {key: [festival.id, venue.id, year].join(':'), name: festival.name} : null
}
