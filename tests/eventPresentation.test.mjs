import test from 'node:test'
import assert from 'node:assert/strict'
import {formatAddress, uniqueTicketLinks, countryLabel, formatEventDate, festivalEdition} from '../lib/eventPresentation.js'
test('address omits missing and repeated components including legacy literal values', () => {
 assert.equal(formatAddress(undefined, null, '', 'Main Street', 'Paris', 'Paris', 'undefined, null, '), 'Main Street, Paris')
})
test('URL deduplication retains meaningful offers and query parameters', () => {
 assert.equal(uniqueTicketLinks([{url:'https://EXAMPLE.com:443/a'}, {url:'https://example.com/a'}, {url:'https://example.com/a?offer=2'}, {url:'https://example.com/a#tickets'}]).length,3)
})
test('country uses provider names or localized valid codes', () => {
 assert.equal(countryLabel({country:'Italy',countryCode:'IT'},'sl'), 'Italy')
 assert.equal(countryLabel({countryCode:'IT'},'sl'), 'Italija')
 assert.equal(countryLabel({countryCode:'garbage'},'sl'), '')
})
test('Slovenian dates preserve venue time, including legitimate early morning', () => {
 const entry={date:'2027-06-13T14:00:00Z',presentation:{timeZone:'Europe/Rome'}}
 assert.match(formatEventDate(entry,'sl-SI'), /13\. 6\. 2027.*16:00/)
 assert.match(formatEventDate({...entry,date:'2027-06-13T00:00:00Z'},'sl-SI'), /2:00/)
})
test('unknown time is date only; floating local time is never converted by browser zone', () => {
 assert.doesNotMatch(formatEventDate({date:'2027-06-12T22:00:00Z',presentation:{localDate:'2027-06-13',timeUnknown:true}},'sl-SI'), /:/)
 assert.match(formatEventDate({date:'2027-06-13',presentation:{localDate:'2027-06-13',localTime:'16:00:00'}},'sl-SI'), /16:00/)
})
test('festival grouping requires explicit festival classification, venue and edition year', () => {
 const item={_embedded:{attractions:[{id:'fest',name:'Festival 2027',classifications:[{type:{name:'Festival'}}]}],venues:[{id:'venue'}]},dates:{start:{localDate:'2027-06-13'}}}
 assert.equal(festivalEdition(item).key,'fest:venue:2027')
 assert.equal(festivalEdition({...item,dates:{start:{localDate:'2028-06-13'}}}),null)
 assert.equal(festivalEdition({...item,_embedded:{...item._embedded,attractions:[{id:'act',name:'Festival'}]}}),null)
})

test('festival offers preserve per-date artists and links without merging editions', async () => {
 const {mkdtemp, rm} = await import('node:fs/promises')
 const os = await import('node:os')
 const path = await import('node:path')
 const dir = await mkdtemp(path.join(os.tmpdir(), 'music-spider-presentation-'))
 process.env.DATA_DIR = dir
 try {
  const {upsertEvent} = await import('../lib/eventsStore.js')
  const base={eName:'Festival Friday',festivalEdition:{key:'fest:venue:2027',name:'Festival'},venue:'Venue',date:'2027-06-13T14:00:00Z',acts:['A'],urls:[{name:'Friday',url:'https://example.test/friday'}]}
  await upsertEvent(base)
  const result=await upsertEvent({...base,eName:'Festival weekend',date:'2027-06-14T14:00:00Z',acts:['B'],urls:[{name:'Weekend',url:'https://example.test/weekend'}]})
  assert.equal(result.events.length,1)
  assert.deepEqual(result.events[0].dates.map(d=>d.acts),[['A'],['B']])
  assert.equal(result.events[0].dates[1].urls[0].name,'Weekend')
  const other=await upsertEvent({...base,festivalEdition:{key:'fest:venue:2028',name:'Festival'},date:'2028-06-13T14:00:00Z',urls:[{url:'https://example.test/2028'}]})
  assert.equal(other.events.length,2)
 } finally { await rm(dir,{recursive:true,force:true}) }
})
