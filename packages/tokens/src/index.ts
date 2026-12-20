/**
 * Typed design tokens mirroring tokens.css — shared with Phase 2 React Native / Expo.
 */
export const colors = {
  bg: '#f6f3ec',
  bgSubtle: '#efeae0',
  surface: '#fffdf9',
  surface2: '#f1ece2',
  surface3: '#e9e2d5',
  border: '#e3dcd0',
  borderStrong: '#c9beaa',
  ink: '#1f1b16',
  inkSoft: '#3a342c',
  muted: '#6c6358',
  faint: '#8f8578',
  accent: '#8f5a1f',
  accentHover: '#734616',
  accentSoft: '#fbf2e4',
  accentLine: '#e4c9a2',
  success: '#24684f',
  successHover: '#1b503c',
  successSoft: '#eaf5f0',
  successLine: '#b9dccd',
  danger: '#a43b34',
  dangerSoft: '#fceeed',
  dangerLine: '#e6bdb9',
} as const;

export const radii = {
  xs: 6,
  sm: 8,
  media: 10,
  card: 14,
  sheet: 18,
  pill: 999,
} as const;

export const fonts = {
  serif: 'Newsreader',
  sans: 'Plus Jakarta Sans',
  mono: 'IBM Plex Mono',
} as const;

export const monogramPalette = [
  '#2e3a46',
  '#4f3c2d',
  '#294a3d',
  '#4e3540',
  '#3e4430',
  '#3b3854',
  '#5a4227',
  '#2a4649',
] as const;
