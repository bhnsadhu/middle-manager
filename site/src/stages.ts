const root = document.querySelector<HTMLElement>('[data-stages]')!
const dial = root.querySelector<HTMLElement>('[data-dial]')!
const input = dial.querySelector('input')!
const names = [...dial.querySelectorAll<HTMLElement>('.names span')]
const sides = [...root.querySelectorAll('.say, .show')].map(side => [...side.children])

/** Shows one step at a time instead of all four under each other. */
function show() {
  const at = Number(input.value) - 1
  for (const steps of sides) steps.forEach((step, i) => step.classList.toggle('is-on', i === at))
  names.forEach((name, i) => name.classList.toggle('is-on', i === at))
  input.setAttribute('aria-valuetext', names[at]!.textContent!)
  input.parentElement!.style.setProperty('--done', String(at / (names.length - 1)))
}

root.classList.add('is-live')
dial.hidden = false
input.addEventListener('input', show)
names.forEach((name, i) =>
  name.addEventListener('click', () => {
    input.value = String(i + 1)
    show()
  }),
)
show()
