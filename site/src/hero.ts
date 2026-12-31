import { band } from './band.ts'
import { decide } from './decide.ts'
import { PROMPTS } from './prompts.ts'

const hero = document.querySelector<HTMLElement>('[data-hero]')!
const typed = hero.querySelector<HTMLElement>('[data-typed]')!
const line = hero.querySelector<HTMLElement>('[data-band]')!

/** Runs the picked prompt through the plugin's engine and slides the clip to whoever gets it. */
hero.addEventListener('change', event => {
  const asked = PROMPTS[Number((event.target as HTMLInputElement).value)]!
  const desk = decide(asked)
  hero.style.setProperty('--at', `var(--${desk.job!.tier}-at)`)
  typed.textContent = asked.prompt
  line.innerHTML = band(desk)
})
