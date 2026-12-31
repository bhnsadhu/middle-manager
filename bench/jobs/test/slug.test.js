import assert from 'node:assert/strict'
import { test } from 'node:test'

import { slug } from '../src/slug.js'

test('a title becomes a file name', () => {
  assert.equal(slug('Send weekly report!'), 'send-weekly-report')
})
