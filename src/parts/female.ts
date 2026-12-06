import { DEG } from '../engine/frames'
import type { Vec3 } from '../engine/types'
import { PELVIS, femalePelvisPoint } from './pelvis'

/*
 * How the female body differs from the male one, in one place.
 *
 * Both figures are built at the same overall height, so every number here is a
 * PROPORTION: what is relatively narrower, wider, longer or bigger. (A real woman is
 * on average about 7% shorter than a man; that is a size, not a shape, and it is left out.)
 *
 *   shoulders and rib cage   narrower and a little shallower; the rib cage reads taller than wide
 *   waist                    narrower, and LONGER: more room between the ribs and the crest
 *   pelvis                   wider (most of all at the hip sockets) and lower - see pelvis.ts
 *   thigh                    slants in more from the wider hip to the knee: the Q angle is bigger
 *   elbow                    a wider carrying angle: the forearm swings out more from the elbow
 *   legs                     a little shorter against the trunk
 *   head                     an egg, not a box: small chin, soft jaw, round skull; relatively
 *                            bigger (about 8.5 heads tall instead of 9) - see FEMALE_HEAD in torso.ts
 *   hands and feet           a little smaller
 *   pelvis tilt              tipped a little further forward, so the small of the back curves more
 *
 * Note on the breastbone: on average it is in fact a little SHORTER in women. The chest
 * looks longer because it is narrower, and because the waist below it is longer.
 */

/** Rib cage and shoulder girdle, across. */
export const RIBS_X = 0.87
/** ... and front to back. */
export const RIBS_Z = 0.93
/** The waist, across (waist-to-hip ratio about 0.7 against about 0.9). */
export const WAIST_X = 0.78
/** How much longer the waist is: the rib cage rides this much higher above the pelvis. */
export const LUMBAR = 0.2

/** Where the hip joint sits from the midline: the socket of the wider female pelvis. */
export const femaleHipX = (maleHipX: number): number => maleHipX + femalePelvisPoint(PELVIS.socket)[0] - PELVIS.socket[0]

/**
 * Extra slant of the thigh bone, in degrees: the knee is brought in under the body
 * from the wider hip, and the shin turns back the same amount at the knee so it still
 * stands upright. With the wider pelvis this adds about 4 degrees to the Q angle
 * (roughly 17 against 13 degrees).
 */
export const Q_EXTRA = 2.6
/** Carrying angle at the elbow (the male arm uses 6 degrees in this model; about 4 more). */
export const CARRY_FEMALE = 10 * DEG
/** The whole leg, from the hip joint down, against the trunk. */
export const LEG_K = 0.97
/** The hand. */
export const HAND_K = 0.94
/** The extra forward tip of the pelvis at rest, in degrees (the rib cage stays upright). */
export const PELVIC_TILT = 6

/** A point in pelvis space moved onto the female pelvis. */
export const toFemalePelvis = (p: Vec3): Vec3 => femalePelvisPoint(p)
