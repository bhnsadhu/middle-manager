import type { Tier } from '../../plugin/engine/tiers.ts'

/** The proportions of the tie in the icon, as fractions of the blade where it is widest. */
const NECK = 0.375
const KNOT = { top: 0.677, bottom: 0.4375, height: 0.52 }
const TIP = 0.458
/** The stripes climb to the right at 30 degrees. */
export const ANGLE = 30
const CLIMB = Math.tan((ANGLE * Math.PI) / 180)

type Point = readonly [x: number, y: number]
export type Share = readonly [tier: Tier, share: number]
export type Stripe = { tier: Tier; d: string; from: number; to: number }

const round = (n: number) => Math.round(n * 100) / 100
const path = (points: readonly Point[]) => `M${points.map(([x, y]) => `${round(x)} ${round(y)}`).join('L')}Z`

/** What is left of a convex shape under the slanted line that crosses the middle at `at`. */
function under(shape: readonly Point[], at: number): Point[] {
  const depth = ([x, y]: Point) => y + CLIMB * x - at
  return shape.flatMap((from, i) => {
    const to = shape[(i + 1) % shape.length]!
    const [a, b] = [depth(from), depth(to)]
    const kept: Point[] = a >= 0 ? [from] : []
    if (a < 0 !== b < 0) {
      const t = a / (a - b)
      kept.push([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t])
    }
    return kept
  })
}

/** The knot, hanging from the top of the drawing, and where the blade starts under it. */
export function knot(width: number): { d: string; height: number } {
  const [top, bottom, height] = [(KNOT.top * width) / 2, (KNOT.bottom * width) / 2, KNOT.height * width]
  return { d: path([[-top, 0], [top, 0], [bottom, height], [-bottom, height]]), height }
}

/**
 * The blade, from `y` down, with one stripe for each share. Every stripe is the rest of the blade from where it
 * starts, and the next is drawn over it, so no gap can show between two.
 */
export function blade(width: number, length: number, shares: readonly Share[], y = 0): Stripe[] {
  const [neck, half, shoulder] = [(NECK * width) / 2, width / 2, length - TIP * width]
  const shape: Point[] = [[-neck, 0], [neck, 0], [half, shoulder], [0, length], [-half, shoulder]]
  const total = shares.reduce((sum, [, share]) => sum + share, 0)
  let from = 0
  return shares
    .filter(([, share]) => share > 0)
    .map(([tier, share], i) => {
      const to = from + (share / total) * length
      const cut = i === 0 ? shape : under(shape, from)
      const stripe = { tier, d: path(cut.map(([px, py]) => [px, py + y])), from: y + from, to: y + to }
      from = to
      return stripe
    })
}

export const paths = (stripes: readonly Stripe[]) =>
  stripes.map(stripe => `<path class="is-${stripe.tier}" d="${stripe.d}"/>`).join('')
