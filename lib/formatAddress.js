// Joins address parts, leaving out missing ones. Many countries have no state,
// and earlier versions saved the word "undefined" in its place, so that is
// stripped from already-saved addresses too.
export function formatAddress(...parts) {
  return parts
    .flatMap(part => (part || '').split(','))
    .map(part => part.trim())
    .filter(part => part && part !== 'undefined' && part !== 'null')
    .join(', ')
}
