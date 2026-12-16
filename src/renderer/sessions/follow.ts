/** Within this distance of the end, the list keeps following what arrives. */
export const FOLLOW_PX = 48

export interface ScrollPosition {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}

/**
 * Whether a render should still scroll the list to its end. `autoTop` is where the last
 * follow left the scroll: the scroll event fires on the next frame, so a render can come
 * first and must not pull the user back down from where they just scrolled to.
 */
export function stillFollowing(following: boolean, pos: ScrollPosition, autoTop: number | undefined): boolean {
  if (!following) return false
  if (pos.scrollHeight - pos.scrollTop - pos.clientHeight < FOLLOW_PX) return true
  return autoTop === undefined || pos.scrollTop > autoTop - FOLLOW_PX
}

/** At most this far from the end, a scroll counts as having reached it. */
const END_PX = 2

const distanceToEnd = (pos: ScrollPosition): number => pos.scrollHeight - pos.scrollTop - pos.clientHeight

/**
 * Wheeling up stops following, however little: a trackpad moves a few pixels per event,
 * and streaming renders would otherwise pull the list back down before the user ever
 * gets past the follow distance. A wheel that cannot move the list (up at the top, down
 * at the end) fires no scroll event, so it is the only signal there.
 */
export function followAfterWheel(following: boolean, deltaY: number, pos: ScrollPosition): boolean {
  if (deltaY < 0) return pos.scrollTop > 0 ? false : following
  if (deltaY > 0 && distanceToEnd(pos) <= END_PX) return true
  return following
}

/**
 * Following after a scroll event, `previousTop` being the scroll of the event before.
 * Near the end, only a scroll down brings following back: a one-pixel scroll up must not.
 * Between the end and the follow distance the state is kept, so content growing below
 * does not stop following either.
 */
export function followAfterScroll(following: boolean, pos: ScrollPosition, previousTop: number): boolean {
  const distance = distanceToEnd(pos)
  if (distance >= FOLLOW_PX) return false
  if (distance <= END_PX && pos.scrollTop > previousTop) return true
  return following
}
