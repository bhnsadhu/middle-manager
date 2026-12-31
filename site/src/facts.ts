import { readFileSync } from 'node:fs'

import { EMPTY_CONVERSATION } from '../../plugin/engine/office.ts'
import { ratesOf } from '../../plugin/engine/prices.ts'
import { estimate } from '../../plugin/engine/staff.ts'
import { TIERS, type Tier, nameOf } from '../../plugin/engine/tiers.ts'
import { band } from './band.ts'
import { FRESH, decide } from './decide.ts'
import { START, lengthOf } from './length.ts'
import { EXAMPLE, FIRST, PROMPTS } from './prompts.ts'
import { ANGLE, type Share, type Stripe, blade, knot, paths } from './tie.ts'

type Run = { alone: number; cost: number; saved: number; low: number; high: number; sessions: number; dearer: number }
type Priced = Run & { paid: Record<Tier | 'judge', number>; requests: Record<Tier, number> }
type Replay = Record<'opus' | 'fable', Record<'1h' | '5m', Record<'naive' | 'managed', Priced>>>
type Exercise = { exercise: string; arm: 'alone' | 'managed'; passedOn: 1 | 2 | null }
type Live = Record<string, Record<'alone' | 'managed', { dollars: number }>>

const measured = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../../bench/${name}.json`, import.meta.url), 'utf8'))
const escaped = (text: string) => text.replace(/[&<>"]/g, letter => `&#${letter.charCodeAt(0)};`)

const usd = (amount: number, digits = 0) =>
  amount.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits })
const percent = (share: number) => `${Math.round(share * 100)}%`
const range = ({ low, high }: Run) => `${Math.round(low * 100)} to ${percent(high)}`

/** Names written along the stripes, where a stripe has room for one. */
const names = (stripes: readonly Stripe[], room: number) =>
  stripes
    .filter(({ from, to }) => to - from >= room)
    .map(({ tier, from, to }) => `<text class="is-${tier}" transform="translate(0 ${(from + to) / 2}) rotate(-${ANGLE})">${nameOf(tier)}</text>`)
    .join('')

/** The shirt, the collar and the tie the page opens on: the middle of a manager. */
function torso() {
  const [width, neckline, length] = [310, 92, 804]
  const { d, height } = knot(width)
  const top = neckline + height
  const stripes = blade(width, length, TIERS.map(tier => [tier, 1] as const), top)
  const tall = top + length
  const box = `viewBox="-330 0 660 ${tall}" aria-hidden="true"`
  const svg =
    `<svg class="torso" ${box}><path class="lining" d="M-150 0H150L0 150Z"/>` +
    `<path class="collar" d="M-150 0L0 150L-172 392L-276 168L-226 0Z"/><path class="collar" d="M150 0L0 150L172 392L276 168L226 0Z"/></svg>` +
    `<svg class="tie cloth" ${box}>${paths(stripes)}<path class="knot" d="${d}" transform="translate(0 ${neckline})"/>${names(stripes, 0)}</svg>`
  const stops = stripes.map(({ tier, from, to }) => `--${tier}-at:${(((from + to) / 2 / tall) * 100).toFixed(2)}`).join(';')
  return { svg, stops }
}

/** One necktie of the chart. Its blade is as long as its dollars. */
function necktie(shares: readonly Share[], most: number) {
  const width = 150
  const length = (shares.reduce((sum, [, dollars]) => sum + dollars, 0) / most) * 640
  const { d, height } = knot(width)
  const stripes = blade(width, length, shares, height)
  return `<svg viewBox="-75 0 150 ${Math.ceil(height + length)}" aria-hidden="true"><g class="cloth">${paths(stripes)}<path class="knot" d="${d}"/>${names(stripes, 60)}</g></svg>`
}

/** The tie laid flat, knot to the left: the hyphen of the name at the foot of the page. */
function laid() {
  const [width, length] = [150, 620]
  const { d, height } = knot(width)
  const cloth = `${paths(blade(width, length, TIERS.map(tier => [tier, 1] as const), height))}<path class="knot" d="${d}"/>`
  return `<svg class="laid" viewBox="0 -75 ${Math.ceil(height + length)} 150"><g transform="rotate(-90)">${cloth}</g></svg>`
}

/** The hyphen in the wordmark: the four stripes, small. */
const hyphen = () =>
  `<svg class="hyphen" viewBox="0 0 46 14" aria-hidden="true">${TIERS.map((tier, i) => `<path class="is-${tier}" d="M${i * 11 + 5} 0h11l-5 14h-11z"/>`).join('')}</svg>`

/** Everything in curly brackets in index.html. */
export function facts(): Record<string, string> {
  const replay = measured<Replay>('replay')
  const { judge } = measured<{ judge: { asked: number; input: number; output: number; msMedian: number } }>('decisions')
  const exercises = measured<{ javascript: Exercise[] }>('exercises').javascript
  const live = Object.values(measured<Live>('live'))

  const [opus, fable] = [replay.opus['1h'].managed, replay.fable['1h'].managed]
  const paid = (run: Priced): Share[] => TIERS.map(tier => [tier, run.paid[tier]] as const)
  const passed = (arm: Exercise['arm'], tries: number) =>
    String(exercises.filter(each => each.arm === arm && each.passedOn !== null && each.passedOn <= tries).length)
  const held = (arm: 'alone' | 'managed') => live.reduce((sum, talk) => sum + talk[arm].dollars, 0)
  const haiku = ratesOf('haiku', 0)

  const example = decide(EXAMPLE, FRESH)
  const sums = TIERS.map(tier => {
    const on = { need: example.job!.need, home: 'opus' as const, context: EMPTY_CONVERSATION, memories: {}, turns: 0, now: 1, ttl: '1h' as const }
    return [tier, estimate(tier, on)] as const
  })
  const dearest = Math.max(...sums.map(([, dollars]) => dollars))
  const start = lengthOf(START)

  const all: Record<string, string> = {
    'torso.svg': torso().svg,
    'torso.stops': torso().stops,
    laid: laid(),
    hyphen: hyphen(),
    prompts: PROMPTS.map(({ prompt, reply, turnId }, i) => {
      const { tier } = decide({ prompt, reply, turnId }).job!
      return `<label class="prompt is-${tier}"><input type="radio" name="prompt" value="${i}"${i === FIRST ? ' checked' : ''}><span>${escaped(prompt)}</span></label>`
    }).join(''),
    'first.prompt': escaped(PROMPTS[FIRST]!.prompt),
    'first.tier': decide(PROMPTS[FIRST]!).job!.tier,
    'first.band': band(decide(PROMPTS[FIRST]!)),
    'example.prompt': escaped(EXAMPLE.prompt),
    'example.reply': escaped(JSON.stringify(JSON.parse(EXAMPLE.reply), null, 2)),
    'length.cost': start.cost,
    'length.keep': start.keep,
    'length.size': start.size,
    'length.start': String(START),
    'length.band': start.band,
    'judge.cost': `$${((judge.input * haiku.input + judge.output * haiku.output) / 1e6 / judge.asked).toFixed(5)}`,
    'tie.fable.alone': necktie([['fable', fable.alone]], fable.alone),
    'tie.fable.managed': necktie(paid(fable), fable.alone),
    'tie.opus.alone': necktie([['opus', opus.alone]], fable.alone),
    'tie.opus.managed': necktie(paid(opus), fable.alone),
    'fable.alone': usd(fable.alone),
    'fable.managed': usd(fable.cost),
    'fable.saved': percent(fable.saved),
    'fable.range': range(fable),
    'opus.alone': usd(opus.alone),
    'opus.managed': usd(opus.cost),
    'opus.saved': percent(opus.saved),
    'opus.range': range(opus),
    'opus.dearer': String(opus.dearer),
    sessions: String(opus.sessions),
    exercises: String(new Set(exercises.map(each => each.exercise)).size),
    'first.alone': passed('alone', 1),
    'first.managed': passed('managed', 1),
    'second.alone': passed('alone', 2),
    'second.managed': passed('managed', 2),
    'live.alone': usd(held('alone'), 2),
    'live.managed': usd(held('managed'), 2),
  }
  for (const [tier, dollars] of sums) {
    all[`sum.${tier}`] = usd(dollars, 2)
    all[`bar.${tier}`] = (dollars / dearest).toFixed(3)
  }
  for (const tier of TIERS) {
    all[`requests.${tier}`] = percent(fable.requests[tier])
    all[`pay.${tier}`] = percent(fable.paid[tier] / fable.cost)
  }
  return all
}
