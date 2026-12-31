/** What arrives as it comes on screen. Parts that share a parent follow each other. */
const PARTS = [
  '.film > h2', '.film-words > *', '.reel', '.ask > *', '.verdict > *', '.cost', '.working > *', '.case > *', '.stripes > li',
  '.erie', '.roster > h2', '.roster > p', '.staff > li', '.tile', '.questions > h2', '.drawer > *', '.hire > *', '.sign > *', '.foot > nav', '.foot > .small',
]

if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const seen = new IntersectionObserver(
    entries => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue
        target.classList.remove('is-waiting')
        seen.unobserve(target)
      }
    },
    { rootMargin: '0px 0px -8% 0px' },
  )
  const wait = (part: HTMLElement, nth: number) => {
    // What is already on screen stays where it is.
    if (part.getBoundingClientRect().top < innerHeight) return
    part.style.setProperty('--nth', String(nth))
    part.classList.add('rises', 'is-waiting')
    seen.observe(part)
  }
  for (const part of document.querySelectorAll<HTMLElement>(PARTS.join())) wait(part, [...part.parentElement!.children].indexOf(part))
  document.querySelectorAll<HTMLElement>('.rack figure').forEach(wait)
}
