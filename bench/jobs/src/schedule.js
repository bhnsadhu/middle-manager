const DAY = 24 * 60 * 60 * 1000

/** The next time a daily job is due, at a local time such as "02:30". */
export function nextDaily(time, now = new Date()) {
  const [hours, minutes] = time.split(':').map(Number)
  const next = new Date(now)
  next.setHours(hours, minutes, 0, 0)
  if (next < now) return new Date(next.getTime() + DAY)
  return next
}

/** The next time an hourly job is due, so many minutes past the hour. */
export function nextHourly(minutes, now = new Date()) {
  const next = new Date(now)
  next.setMinutes(minutes, 0, 0)
  if (next < now) next.setHours(next.getHours() + 1)
  return next
}
