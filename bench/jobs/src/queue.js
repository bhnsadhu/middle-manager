import { randomUUID } from 'node:crypto'

import { failed } from './retry.js'
import { nextDaily, nextHourly } from './schedule.js'
import { slug } from './slug.js'
import { openStore } from './store.js'

export function openQueue(folder) {
  const store = openStore(folder)

  /** Puts a job in the queue. `every` makes it come back: { daily: '02:30' } or { hourly: 15 }. */
  async function add(title, data, { runAt = Date.now(), every, maxAttempts } = {}) {
    const id = `${slug(title)}-${randomUUID().slice(0, 8)}`
    return store.save({ id, title, data, every, maxAttempts, runAt, attempts: 0, status: 'waiting', addedAt: Date.now() })
  }

  /** Hands the oldest job that is due to a worker. */
  async function claim(worker) {
    const due = (await store.all()).find(job => job.status === 'waiting' && job.runAt <= Date.now())
    if (!due) return undefined
    return store.update(due.id, { status: 'running', worker, startedAt: Date.now() })
  }

  async function finish(job) {
    if (!job.every) return store.remove(job.id)
    const next = job.every.daily ? nextDaily(job.every.daily) : nextHourly(job.every.hourly)
    return store.update(job.id, { status: 'waiting', runAt: next.getTime(), attempts: 0 })
  }

  const fail = (job, error) => store.update(job.id, failed(job, error))

  return { add, claim, finish, fail, all: store.all }
}
