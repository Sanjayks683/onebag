/**
 * Typed design tokens mirroring tokens.css — shared with React Native / Expo
 * and web components for both Warm Daylight Editorial and Warm Espresso Dark themes.
 */
export const colors = {
  // Canvas
  bg: '#faf6f0',
  bgSubtle: '#f1ebe0',
  ribbonFade: '#faf6f0',

  // Surfaces
  surface: '#fffefd',
  surface2: '#f4eee4',
  surface3: '#e8e0d2',
  surfaceElevated: '#ffffff',
  surfaceGlass: 'rgba(250, 246, 240, 0.90)',
  surfaceHover: 'rgba(241, 236, 226, 0.42)',
  logoSurface: '#ffffff',
  scrim: 'rgba(31, 27, 22, 0.36)',

  // Borders
  border: '#e5ddd0',
  borderStrong: '#cbbfab',
  borderHover: '#b4a790',
  borderSubtle: 'rgba(31, 27, 22, 0.06)',

  // Ink
  ink: '#1f1b16',
  inkSoft: '#3a342c',
  muted: '#685f54',
  faint: '#746a5e',

  // Reversed & Brand Mark
  accentOn: '#fffdf9',
  accentOnSubtle: 'rgba(255, 253, 249, 0.20)',
  accentOnHover: 'rgba(255, 253, 249, 0.30)',
  ctaBg: '#1f1b16',
  ctaBgHover: '#2a241d',
  ctaInk: '#fffdf9',
  brandMarkBg: '#1f1b16',
  brandMarkStroke: '#f6f3ec',

  // Semantic Accents
  accent: '#9e6217',
  accentHover: '#7d4b0f',
  accentSoft: '#fdf3e2',
  accentLine: '#e9cfa0',

  success: '#1b6f52',
  successHover: '#13533d',
  successSoft: '#e9f6f0',
  successLine: '#b5dccb',

  warning: '#9a6408',
  warningSoft: '#fdf4e0',
  warningLine: '#e9cfa0',

  danger: '#a83232',
  dangerSoft: '#fdeeec',
  dangerLine: '#e9bcb8',

  // Department Accents
  wardrobe: '#b44a2c',
  wardrobeDeep: '#6f2a17',
  wardrobeSoft: '#fdf1ec',
  wardrobeLine: '#eccbc0',

  beauty: '#1b6f52',
  beautyDeep: '#114634',
  beautySoft: '#eaf7f1',
  beautyLine: '#b9dfd0',

  accessories: '#9e6217',
  accessoriesDeep: '#5e380b',
  accessoriesSoft: '#fdf4e2',
  accessoriesLine: '#ebd4a5',

  rose: '#b22e5f',
  slate: '#264f73',
  indigo: '#394877',
} as const;

export const darkPalette = {
  // Canvas
  bg: '#15120f',
  bgSubtle: '#1b1713',
  ribbonFade: '#15120f',

  // Surfaces
  surface: '#1f1b17',
  surface2: '#27221d',
  surface3: '#302a23',
  surfaceElevated: '#28231e',
  surfaceGlass: 'rgba(23, 19, 15, 0.90)',
  surfaceHover: 'rgba(245, 236, 224, 0.055)',
  logoSurface: '#f0e9de',
  scrim: 'rgba(8, 6, 4, 0.68)',

  // Borders
  border: 'rgba(245, 236, 224, 0.10)',
  borderStrong: 'rgba(245, 236, 224, 0.18)',
  borderHover: 'rgba(245, 236, 224, 0.28)',
  borderSubtle: 'rgba(245, 236, 224, 0.07)',

  // Ink (all >= 4.5:1 AA against #1f1b17)
  ink: '#f3ece2',
  inkSoft: '#c2b7a8',
  muted: '#aba091',
  faint: '#968a7b',

  // Reversed & Brand Mark
  accentOn: '#171411',
  accentOnSubtle: 'rgba(23, 20, 17, 0.14)',
  accentOnHover: 'rgba(23, 20, 17, 0.22)',
  ctaBg: '#efe7dc',
  ctaBgHover: '#f5eee4',
  ctaInk: '#171411',
  brandMarkBg: '#efe7dc',
  brandMarkStroke: '#171411',

  // Semantic Accents
  accent: '#dba14f',
  accentHover: '#e8b569',
  accentSoft: 'rgba(219, 161, 79, 0.13)',
  accentLine: 'rgba(219, 161, 79, 0.30)',

  success: '#54ba8c',
  successHover: '#6ccca0',
  successSoft: 'rgba(84, 186, 140, 0.13)',
  successLine: 'rgba(84, 186, 140, 0.30)',

  warning: '#dfb04c',
  warningSoft: 'rgba(223, 176, 76, 0.13)',
  warningLine: 'rgba(223, 176, 76, 0.30)',

  danger: '#e86c5a',
  dangerSoft: 'rgba(232, 108, 90, 0.13)',
  dangerLine: 'rgba(232, 108, 90, 0.30)',

  // Department Accents
  wardrobe: '#e0785a',
  wardrobeDeep: '#f2b4a0',
  wardrobeSoft: 'rgba(224, 120, 90, 0.13)',
  wardrobeLine: 'rgba(224, 120, 90, 0.30)',

  beauty: '#4cb58e',
  beautyDeep: '#96dec2',
  beautySoft: 'rgba(76, 181, 142, 0.13)',
  beautyLine: 'rgba(76, 181, 142, 0.30)',

  accessories: '#dba14f',
  accessoriesDeep: '#f0cfa0',
  accessoriesSoft: 'rgba(219, 161, 79, 0.13)',
  accessoriesLine: 'rgba(219, 161, 79, 0.30)',

  rose: '#e57a9f',
  slate: '#7baad4',
  indigo: '#8c9ee0',
} as const;

export const lightPalette = colors;

export type ThemePalette = { readonly [K in keyof typeof colors]: string };

export const departmentAccents = {
  light: {
    wardrobe: {
      accent: colors.wardrobe,
      deep: colors.wardrobeDeep,
      soft: colors.wardrobeSoft,
      line: colors.wardrobeLine,
    },
    beauty: {
      accent: colors.beauty,
      deep: colors.beautyDeep,
      soft: colors.beautySoft,
      line: colors.beautyLine,
    },
    accessories: {
      accent: colors.accessories,
      deep: colors.accessoriesDeep,
      soft: colors.accessoriesSoft,
      line: colors.accessoriesLine,
    },
  },
  dark: {
    wardrobe: {
      accent: darkPalette.wardrobe,
      deep: darkPalette.wardrobeDeep,
      soft: darkPalette.wardrobeSoft,
      line: darkPalette.wardrobeLine,
    },
    beauty: {
      accent: darkPalette.beauty,
      deep: darkPalette.beautyDeep,
      soft: darkPalette.beautySoft,
      line: darkPalette.beautyLine,
    },
    accessories: {
      accent: darkPalette.accessories,
      deep: darkPalette.accessoriesDeep,
      soft: darkPalette.accessoriesSoft,
      line: darkPalette.accessoriesLine,
    },
  },
} as const;

export const shadows = {
  sm: '0 1px 2px rgba(31, 27, 22, 0.04)',
  card: '0 1px 2px rgba(31, 27, 22, 0.04), 0 8px 24px rgba(31, 27, 22, 0.035)',
  cardHover: '0 2px 6px rgba(31, 27, 22, 0.05), 0 14px 34px rgba(31, 27, 22, 0.07)',
  cta: '0 1px 0 rgba(255, 253, 249, 0.14) inset, 0 6px 18px rgba(31, 27, 22, 0.16)',
  ctaHover: '0 1px 0 rgba(255, 253, 249, 0.2) inset, 0 10px 26px rgba(31, 27, 22, 0.22)',
  drawer: '-12px 0 40px rgba(31, 27, 22, 0.12)',
  thumb: '0 1px 3px rgba(31, 27, 22, 0.09), 0 0 0 1px rgba(31, 27, 22, 0.04)',
  menu: '0 12px 32px rgba(31, 27, 22, 0.14)',
  modal: '0 24px 64px rgba(31, 27, 22, 0.22)',
  toast: '0 12px 32px rgba(31, 27, 22, 0.28)',
} as const;

export const darkShadows = {
  sm: '0 1px 2px rgba(0, 0, 0, 0.24)',
  card: '0 1px 2px rgba(0, 0, 0, 0.28), 0 8px 24px rgba(0, 0, 0, 0.24)',
  cardHover: '0 4px 12px rgba(0, 0, 0, 0.34), 0 16px 36px rgba(0, 0, 0, 0.36)',
  cta: '0 1px 0 rgba(255, 255, 255, 0.35) inset, 0 6px 18px rgba(0, 0, 0, 0.36)',
  ctaHover: '0 1px 0 rgba(255, 255, 255, 0.45) inset, 0 10px 26px rgba(0, 0, 0, 0.44)',
  drawer: '-12px 0 44px rgba(0, 0, 0, 0.50)',
  thumb: '0 1px 3px rgba(0, 0, 0, 0.36), 0 0 0 1px rgba(245, 236, 224, 0.10)',
  menu: '0 14px 36px rgba(0, 0, 0, 0.50)',
  modal: '0 24px 68px rgba(0, 0, 0, 0.60)',
  toast: '0 12px 34px rgba(0, 0, 0, 0.54)',
} as const;

export const radii = {
  xs: 6,
  sm: 8,
  media: 10,
  card: 14,
  sheet: 18,
  pill: 999,
} as const;

export const motion = {
  ease: 'cubic-bezier(0.22, 1, 0.36, 1)',
  easeSpring: 'cubic-bezier(0.34, 1.4, 0.64, 1)',
  durFastMs: 140,
  durMs: 210,
  durSlowMs: 320,
  durFast: '140ms',
  dur: '210ms',
  durSlow: '320ms',
} as const;

export const fonts = {
  serif: 'Newsreader',
  sans: 'Plus Jakarta Sans',
  mono: 'ui-monospace',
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
