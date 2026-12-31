import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export function openStore(folder) {
  const pathOf = id => join(folder, `${id}.json`)

  const save = async job => {
    await mkdir(folder, { recursive: true })
    await writeFile(`${pathOf(job.id)}.tmp`, JSON.stringify(job))
    await rename(`${pathOf(job.id)}.tmp`, pathOf(job.id))
    return job
  }

  const get = async id => JSON.parse(await readFile(pathOf(id), 'utf8'))

  const update = async (id, change) => save({ ...(await get(id)), ...change })

  const remove = id => unlink(pathOf(id))

  const all = async () => {
    const names = (await readdir(folder)).filter(name => name.endsWith('.json'))
    const jobs = await Promise.all(names.map(name => get(name.slice(0, -5))))
    return jobs.sort((a, b) => a.addedAt - b.addedAt)
  }

  return { save, get, update, remove, all }
}
