const install = document.querySelector('.install code')!.textContent!.trim()

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
  const label = button.textContent!
  let back = 0
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(install)
      button.textContent = 'Copied'
    } catch {
      // No access to the clipboard: select the line, so that it can be copied by hand.
      getSelection()!.selectAllChildren(document.querySelector('.install code')!)
      button.textContent = 'Selected'
    }
    clearTimeout(back)
    back = window.setTimeout(() => (button.textContent = label), 2000)
  })
}

const hire = document.querySelector<HTMLElement>('[data-hire]')!
const who = hire.querySelector('select')!
const name = hire.querySelector<HTMLElement>('[data-who]')!
const expect = [...hire.querySelectorAll<HTMLElement>('[data-expect]')]

/** What to expect depends on the model you use now. */
const choose = () => {
  hire.className = `hire is-${who.value.toLowerCase()}`
  name.textContent = who.value
  for (const line of expect) line.hidden = line.dataset.expect !== who.value
}
who.addEventListener('change', choose)
choose()
