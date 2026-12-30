/** The parts of Jest the exercises' tests use, on Node's own test runner. Loaded with --import. */
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { expect } from 'expect'

// Jest finds './bowling' without its extension.
registerHooks({ resolve: (path, context, next) => next(path.startsWith('./') && !/\.\w+$/.test(path) ? `${path}.js` : path, context) })

// The exercises leave all tests but the first switched off, for learners to turn on one by one.
Object.assign(globalThis, { describe, test, it: test, xtest: test, xit: test, expect, beforeEach, afterEach })
