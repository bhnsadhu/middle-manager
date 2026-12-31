# jobs

A job queue that needs nothing but a folder.

```js
import { openQueue } from 'jobs'

const queue = openQueue('./jobs')
await queue.add('Send email', { to: 'ada@example.com' })
```
