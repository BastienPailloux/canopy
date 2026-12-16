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

/**
 * Wheeling up always stops following: a trackpad moves a few pixels per event, and
 * streaming renders would otherwise pull the list back down before the user ever
 * gets past the follow distance.
 */
export function followAfterWheel(following: boolean, deltaY: number): boolean {
  return deltaY < 0 ? false : following
}

/**
 * Following after a scroll event. Between the end and the follow distance the state is
 * kept: content growing below must not stop following, and a user who just scrolled up
 * must not be caught again until they come back to the end.
 */
export function followAfterScroll(following: boolean, pos: ScrollPosition): boolean {
  const distance = pos.scrollHeight - pos.scrollTop - pos.clientHeight
  if (distance <= END_PX) return true
  if (distance >= FOLLOW_PX) return false
  return following
}
