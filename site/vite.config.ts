import { type Plugin, defineConfig } from 'vite'

import { facts } from './src/facts.ts'

/** Fills in {{name}} in the page from the benchmarks and the plugin's own code, and refuses a name nobody knows. */
const measured = (): Plugin => ({
  name: 'measured',
  transformIndexHtml: {
    order: 'pre',
    handler(html) {
      const known = facts()
      const used = new Set<string>()
      const page = html.replace(/\{\{([\w.]+)\}\}/g, (_, name: string) => {
        const value = known[name]
        if (value === undefined) throw new Error(`index.html asks for {{${name}}}, which facts.ts doesn't have`)
        used.add(name)
        return value
      })
      const idle = Object.keys(known).filter(name => !used.has(name))
      if (idle.length > 0) throw new Error(`facts.ts has things index.html never uses: ${idle.join(', ')}`)
      return page
    },
  },
})

export default defineConfig({
  plugins: [measured()],
  build: { target: 'es2023', assetsInlineLimit: 0 },
  // The page runs the plugin's own engine, which lives next door.
  server: { fs: { allow: ['..'] } },
})
