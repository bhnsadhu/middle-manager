import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { openQueue } from '../src/queue.js'

const newQueue = async () => openQueue(await mkdtemp(join(tmpdir(), 'jobs-')))

test('jobs come out in the order they went in', async () => {
  const queue = await newQueue()
  await queue.add('Send email', { to: 'a' })
  await queue.add('Send email', { to: 'b' })
  assert.equal((await queue.claim('w')).data.to, 'a')
  assert.equal((await queue.claim('w')).data.to, 'b')
  assert.equal(await queue.claim('w'), undefined)
})

test('a finished job is gone', async () => {
  const queue = await newQueue()
  await queue.add('Send email', {})
  await queue.finish(await queue.claim('w'))
  assert.deepEqual(await queue.all(), [])
})
