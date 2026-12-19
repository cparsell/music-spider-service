import test from 'node:test'
import assert from 'node:assert/strict'
import { findMatchingEventDate, venueDay } from '../lib/eventDateMatching.js'
const entry = (date, localDate, url = 'https://tickets.test/pass') => ({
  date, presentation: localDate ? {localDate, absoluteTime: true} : undefined,
  urls: [{url}]
})
test('migrates the same ticket on the same venue-local day across UTC offset', () => {
  const old = entry('2027-07-02T20:00:00Z', '2027-07-02')
  const next = entry('2027-07-03T02:00:00Z', '2027-07-02')
  assert.equal(findMatchingEventDate([old], next), old)
})
test('does not merge adjacent festival days sharing the same pass URL', () => {
  const first = entry('2027-07-02T23:00:00Z', '2027-07-02')
  const second = entry('2027-07-03T01:00:00Z', '2027-07-03')
  assert.equal(findMatchingEventDate([first], second), undefined)
})
test('legacy records without localDate cannot merge across UTC days', () => {
  const old = entry('2027-07-02T23:00:00Z')
  const next = entry('2027-07-03T01:00:00Z', '2027-07-03')
  assert.equal(findMatchingEventDate([old], next), undefined)
})
test('same day with different ticket providers matches', () => {
  const old = entry('2027-07-02T19:00:00Z', '2027-07-02', 'https://a.test/1')
  const next = entry('2027-07-02T21:00:00Z', '2027-07-02', 'https://b.test/1')
  assert.equal(findMatchingEventDate([old], next), old)
})
test('venue date uses the event timezone rather than the server timezone', () => {
  assert.equal(venueDay({date:'2027-01-02T02:00:00Z',presentation:{absoluteTime:true,timeZone:'America/Los_Angeles'}}), '2027-01-01')
})

test('legacy UTC day alone cannot match an explicit venue day', () => {
  const old = entry('2027-07-02T23:00:00Z')
  const next = entry('2027-07-02T23:30:00Z', '2027-07-02')
  assert.equal(findMatchingEventDate([old], next), undefined)
})

test('legacy absolute timestamp with known venue timezone can match', () => {
  const old = entry('2027-07-03T02:00:00Z')
  old.presentation = {absoluteTime: true, timeZone: 'America/Los_Angeles'}
  const next = entry('2027-07-03T03:00:00Z', '2027-07-02')
  assert.equal(findMatchingEventDate([old], next), old)
})

test('legacy timestamps without explicit dates need the same ticket URL', () => {
  const old = entry('2027-07-02T19:00:00Z')
  const next = entry('2027-07-02T20:00:00Z', undefined, 'https://other.test')
  assert.equal(findMatchingEventDate([old], next), undefined)
})
