const film = document.querySelector<HTMLVideoElement>('[data-film]')!
const pause = document.querySelector<HTMLButtonElement>('[data-pause]')!
const isStill = matchMedia('(prefers-reduced-motion: reduce)').matches

// Phones get the tall cut, and a still to go with it.
film.poster = matchMedia('(max-width: 47.99rem)').matches ? '/film-phone.webp' : '/film.webp'

// Without this script the film keeps the browser's own controls. With it, it plays while it is on screen.
let isWanted = !isStill
film.controls = false
pause.hidden = false

const settle = () => {
  pause.textContent = film.paused ? 'Play' : 'Pause'
}
film.addEventListener('play', settle)
film.addEventListener('pause', settle)
settle()

pause.addEventListener('click', () => {
  isWanted = film.paused
  if (film.paused) void film.play()
  else film.pause()
})
new IntersectionObserver(
  ([entry]) => {
    if (!entry!.isIntersecting) film.pause()
    // A browser that refuses to start it leaves the button saying Play.
    else if (isWanted) film.play().catch(settle)
  },
  { threshold: 0.25 },
).observe(film)
