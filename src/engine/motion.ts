import type { MoveDef, Pose } from './types'

/*
 * Playing a pose's move as a short animation. Not every principle of animation,
 * just the few that make a body read as alive:
 *
 *   timing           each move has its own length - a punch is over in half a second,
 *                    leaning in to think takes two
 *   slow in/out      each move has its own curve: a punch is fast off the mark and stops
 *                    dead, a bow starts easily and slows as it gets heavy to draw
 *   anticipation     a small move the other way first - the thrower winds back a little
 *                    further before the throw
 *   follow-through   the move carries a little past its end and settles back
 *   overlapping      not every joint moves at once: the hips lead and the arm comes last
 *                    in a throw, the head leads the chest in a look back
 */

export interface Motion {
  /** How long the move takes, in milliseconds. */
  ms: number
  /** in = starts slow, ends fast; out = starts fast, ends slow; inOut = slow at both ends. */
  ease: 'in' | 'out' | 'inOut'
  /** How strong the curve is: 1 = even speed, 2 = gentle, 4 = sharp. */
  power: number
  /** Anticipation: how far back (as a share of the whole move) to go before going forward. */
  anticipate?: number
  /** Follow-through: how far past the end to carry before settling back. */
  overshoot?: number
  /** Overlapping action: joints that move first, and joints that trail behind. */
  lead?: string[]
  lag?: string[]
  /** Share of the move by which the trailing joints start after the leading ones. */
  overlap?: number
}

export const DEFAULT_MOTION: Motion = { ms: 1200, ease: 'inOut', power: 2 }

/** Share of the time spent winding back, and settling after the overshoot. */
const ANTICIPATE_TIME = 0.22
const SETTLE_TIME = 0.28

const sine = (k: number) => 0.5 - 0.5 * Math.cos(Math.PI * k)

function ease(m: Motion, k: number): number {
  const p = m.power
  if (m.ease === 'in') return Math.pow(k, p)
  if (m.ease === 'out') return 1 - Math.pow(1 - k, p)
  return k < 0.5 ? Math.pow(2, p - 1) * Math.pow(k, p) : 1 - Math.pow(-2 * k + 2, p) / 2
}

/** Where along the move (0 = start, 1 = end; a little outside for anticipation and overshoot) at time u (0..1). */
export function motionCurve(m: Motion, u: number): number {
  const ant = m.anticipate ?? 0
  const over = m.overshoot ?? 0
  const a = ant ? ANTICIPATE_TIME : 0
  const s = over ? SETTLE_TIME : 0
  if (u <= 0) return 0
  if (u >= 1) return 1
  // wind back first
  if (u < a) return -ant * sine(u / a)
  // settle back from just past the end
  if (u > 1 - s) return 1 + over * (1 - sine((u - (1 - s)) / s))
  // the move itself, from the wound-back point to just past the end
  const k = (u - a) / (1 - a - s)
  return -ant + (1 + over + ant) * ease(m, k)
}

/** The pose at time u, each joint on its own clock (leading joints ahead, trailing ones behind). */
export function motionPose(move: MoveDef, m: Motion, u: number): Pose {
  const d = m.overlap ?? 0
  const lead = new Set(m.lead)
  const lag = new Set(m.lag)
  const out: Pose = {}
  const keys = move.keys
  for (const id of Object.keys(keys[0])) {
    const delay = lead.has(id) ? 0 : lag.has(id) ? d : d / 2
    const uj = d ? Math.min(1, Math.max(0, (u - delay) / (1 - d))) : u
    out[id] = jointAt(keys, id, motionCurve(m, uj) * 100)
  }
  return out
}

/*
 * One joint at t (0..100). The keys are joined by a smooth curve (Catmull-Rom), not straight
 * lines, so a joint that passes through an in-between key keeps its speed instead of jerking
 * as it changes direction. Just outside 0..100 (anticipation, overshoot) it carries straight on
 * the way it was going.
 */
export function jointAt(keys: Pose[], id: string, t: number): number {
  const n = keys.length
  const v = (i: number) => keys[i][id]
  const at = (t / 100) * (n - 1)
  const i = Math.min(n - 2, Math.max(0, Math.floor(at)))
  const p1 = v(i)
  const p2 = v(i + 1)
  // past the first or last key there is no neighbour: mirror the one on the other side
  const p0 = i > 0 ? v(i - 1) : 2 * p1 - p2
  const p3 = i + 2 < n ? v(i + 2) : 2 * p2 - p1
  const m1 = (p2 - p0) / 2
  const m2 = (p3 - p1) / 2
  const raw = at - i
  const k = Math.min(1, Math.max(0, raw))
  const k2 = k * k
  const k3 = k2 * k
  const on = (2 * k3 - 3 * k2 + 1) * p1 + (k3 - 2 * k2 + k) * m1 + (-2 * k3 + 3 * k2) * p2 + (k3 - k2) * m2
  // beyond the ends: keep going along the curve's own direction there
  if (raw < 0) return on + raw * m1
  if (raw > 1) return on + (raw - 1) * m2
  return on
}

/** Easing for the quick glide back to the start before a move plays. */
export const settle = sine
