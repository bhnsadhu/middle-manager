import { lengthOf } from './length.ts'

const root = document.querySelector<HTMLElement>('[data-length]')!
const part = (name: string) => root.querySelector<HTMLElement>(`[data-${name}]`)!
const input = root.querySelector('input')!
const [size, cost, keep, line] = [part('size'), part('cost'), part('keep'), part('band')]
let tier = ''

/** Prices a chat of the length on the slider, and asks the plugin's engine who gets the next prompt in it. */
function price() {
  const chat = lengthOf(Number(input.value))
  size.textContent = chat.size
  cost.textContent = chat.cost
  keep.textContent = chat.keep
  line.innerHTML = chat.band
  input.setAttribute('aria-valuetext', chat.size)
  input.parentElement!.style.setProperty('--done', String(Number(input.value) / Number(input.max)))
  if (tier && tier !== chat.tier) line.parentElement!.animate({ transform: ['translateY(14px)', 'none'] }, { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
  tier = chat.tier
}
input.addEventListener('input', price)
price()
