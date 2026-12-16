/**
 * Finds the most recent scheduled moment at or before `now`, in server local
 * time - i.e. this period's send time, or the previous period's if this one
 * hasn't happened yet.
 * @param {object} schedule
 * @param {'daily'|'weekly'|'monthly'} [schedule.type]
 * @param {number} [schedule.dayOfWeek] weekly only, 0 = Sunday ... 6 = Saturday
 * @param {number} [schedule.dayOfMonth] monthly only, 1-28 so every month has it
 * @param {string} [schedule.timeOfDay] "HH:MM"
 * @param {Date} [now]
 * @returns {Date}
 */
export function mostRecentOccurrence(
  { type = 'weekly', dayOfWeek = 1, dayOfMonth = 1, timeOfDay },
  now = new Date()
) {
  const [hours, minutes] = (timeOfDay || '09:00').split(':').map(Number)
  const target = new Date(now)
  target.setHours(hours, minutes, 0, 0)

  if (type === 'monthly') {
    target.setDate(dayOfMonth)
    if (target > now) target.setMonth(target.getMonth() - 1)
  } else if (type === 'daily') {
    if (target > now) target.setDate(target.getDate() - 1)
  } else {
    const dayDiff = (now.getDay() - dayOfWeek + 7) % 7
    target.setDate(target.getDate() - dayDiff)
    if (target > now) target.setDate(target.getDate() - 7)
  }
  return target
}
