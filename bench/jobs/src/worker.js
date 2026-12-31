const sleep = ms => new Promise(done => setTimeout(done, ms))

/** Runs jobs one after another until it is stopped. */
export function startWorker(queue, handlers, { name = `worker-${process.pid}`, idleMs = 500 } = {}) {
  let isStopped = false
  const finished = (async () => {
    while (!isStopped) {
      const job = await queue.claim(name)
      if (!job) {
        await sleep(idleMs)
        continue
      }
      try {
        await handlers[job.title](job.data)
        await queue.finish(job)
      } catch (error) {
        await queue.fail(job, error)
      }
    }
  })()
  return { stop: () => ((isStopped = true), finished) }
}
