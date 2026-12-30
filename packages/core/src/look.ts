// Export look of image files: pure helpers.
import type { Look } from './image'

export type { Look }

/** Scales offered in the export dialog and picked in "Picture in this file". */
export const SCALES = [1, 2, 3] as const

/** Excalidraw's export defaults, for a new file until the person picks a look. */
export const DEFAULT_LOOK: Look = Object.freeze({ scale: 1, background: true, dark: false })

export const isLook = (look: unknown): look is Look => {
  const candidate = look as Look | null | undefined
  return (
    (candidate?.scale === 1 || candidate?.scale === 2 || candidate?.scale === 3) &&
    typeof candidate.background === 'boolean' &&
    typeof candidate.dark === 'boolean'
  )
}

export const nextScale = (scale: number): number => SCALES[(SCALES.indexOf(scale as (typeof SCALES)[number]) + 1) % SCALES.length]

/** The nearest of 1, 2 or 3 for an arbitrary export ratio. */
export function snapScale(ratio: number): number {
  return SCALES.reduce((best, next) => (Math.abs(next - ratio) < Math.abs(best - ratio) ? next : best))
}

export const LOOK_PADDING = 10
