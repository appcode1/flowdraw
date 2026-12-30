// Canvas & chrome theme preference: 'system' follows the OS theme.
export type ThemePreference = 'light' | 'dark' | 'system'
export type ConcreteTheme = 'light' | 'dark'

export const THEME_PREFERENCES: readonly ThemePreference[] = ['light', 'dark', 'system']

export const isThemePreference = (value: unknown): value is ThemePreference =>
  value === 'light' || value === 'dark' || value === 'system'

export const readThemePreference = (saved: unknown): ThemePreference => (isThemePreference(saved) ? saved : 'system')

/** The theme shown: the picked one, or the OS theme when the pick is 'system'. */
export const effectiveTheme = (preference: ThemePreference, systemTheme: ConcreteTheme): ConcreteTheme =>
  preference === 'system' ? systemTheme : preference
