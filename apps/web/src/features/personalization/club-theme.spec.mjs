import assert from 'node:assert/strict';
import test from 'node:test';

import { clubThemeToCssProperties, getReadableTextColor, resolveClubTheme } from './club-theme.ts';

test('resolves all persisted club colors', () => {
  assert.deepEqual(
    resolveClubTheme({
      color1Hex: '#007A3D',
      color1Rgba: 'rgba(0, 122, 61, 1)',
      color2Hex: '#FFFFFF',
      color2Rgba: 'rgba(255, 255, 255, 1)',
      color3Hex: '#000000',
      color3Rgba: 'rgba(0, 0, 0, 1)',
      accentColorHex: '#D4AF37',
      accentColorRgba: 'rgba(212, 175, 55, 1)',
      logo: null,
    }),
    {
      color1: '#007A3D',
      color1Rgba: 'rgba(0, 122, 61, 1)',
      color2: '#FFFFFF',
      color2Rgba: 'rgba(255, 255, 255, 1)',
      color3: '#000000',
      color3Rgba: 'rgba(0, 0, 0, 1)',
      accent: '#D4AF37',
      accentRgba: 'rgba(212, 175, 55, 1)',
      onColor1: '#FFFFFF',
      onColor2: '#000000',
      onColor3: '#FFFFFF',
      onAccent: '#000000',
      logo: null,
    },
  );
});

test('keeps optional color 2 and color 3 empty', () => {
  const theme = resolveClubTheme({
    color1Hex: '#007A3D',
    color1Rgba: 'rgba(0, 122, 61, 1)',
    color2Hex: null,
    color2Rgba: null,
    color3Hex: null,
    color3Rgba: null,
    accentColorHex: null,
    accentColorRgba: null,
    logo: null,
  });

  assert.equal(theme.color2, null);
  assert.equal(theme.color2Rgba, null);
  assert.equal(theme.color3, null);
  assert.equal(theme.color3Rgba, null);
  assert.equal(theme.accent, '#007A3D');
  assert.equal(theme.accentRgba, 'rgba(0, 122, 61, 1)');
});

test('normalizes lowercase hex values', () => {
  const theme = resolveClubTheme({
    color1Hex: '#5b2c83',
    color1Rgba: 'rgba(91, 44, 131, 1)',
    color2Hex: '#ffffff',
    color2Rgba: 'rgba(255, 255, 255, 1)',
    color3Hex: null,
    color3Rgba: null,
    accentColorHex: '#d4af37',
    accentColorRgba: 'rgba(212, 175, 55, 1)',
    logo: null,
  });

  assert.equal(theme.color1, '#5B2C83');
  assert.equal(theme.color2, '#FFFFFF');
  assert.equal(theme.accent, '#D4AF37');
});

test('uses safe fallbacks for invalid required values', () => {
  const theme = resolveClubTheme({
    color1Hex: 'invalid',
    color1Rgba: 'invalid',
    color2Hex: null,
    color2Rgba: null,
    color3Hex: null,
    color3Rgba: null,
    accentColorHex: null,
    accentColorRgba: null,
    logo: null,
  });

  assert.equal(theme.color1, '#0F1113');
  assert.equal(theme.color1Rgba, 'rgba(15, 17, 19, 1)');
  assert.equal(theme.accent, '#0F1113');
  assert.equal(theme.accentRgba, 'rgba(15, 17, 19, 1)');
});

test('chooses a readable black or white foreground', () => {
  assert.equal(getReadableTextColor('#FFFFFF'), '#000000');
  assert.equal(getReadableTextColor('#000000'), '#FFFFFF');
  assert.equal(getReadableTextColor('#FFFF00'), '#000000');
  assert.equal(getReadableTextColor('#000080'), '#FFFFFF');
});

test('passes club logo metadata through the resolved theme', () => {
  const theme = resolveClubTheme({
    color1Hex: '#007A3D',
    color1Rgba: 'rgba(0, 122, 61, 1)',
    color2Hex: '#FFFFFF',
    color2Rgba: 'rgba(255, 255, 255, 1)',
    color3Hex: null,
    color3Rgba: null,
    accentColorHex: '#D4AF37',
    accentColorRgba: 'rgba(212, 175, 55, 1)',
    logo: {
      externalUrl: 'https://media.example.test/clubs/sk-rapid-wien/logo.svg',
      storageKey: 'clubs/sk-rapid-wien/logo.svg',
      altText: 'SK Rapid Wien logo',
      mimeType: 'image/svg+xml',
      source: 'SK Rapid Wien',
      sourceUrl: 'https://example.test/media',
      copyright: '© SK Rapid Wien',
    },
  });

  assert.deepEqual(theme.logo, {
    url: 'https://media.example.test/clubs/sk-rapid-wien/logo.svg',
    externalUrl: 'https://media.example.test/clubs/sk-rapid-wien/logo.svg',
    storageKey: 'clubs/sk-rapid-wien/logo.svg',
    altText: 'SK Rapid Wien logo',
    mimeType: 'image/svg+xml',
    source: 'SK Rapid Wien',
    sourceUrl: 'https://example.test/media',
    copyright: '© SK Rapid Wien',
  });
});

test('converts theme to CSS custom properties', () => {
  const theme = resolveClubTheme({
    color1Hex: '#007A3D',
    color1Rgba: 'rgba(0, 122, 61, 1)',
    color2Hex: '#FFFFFF',
    color2Rgba: 'rgba(255, 255, 255, 1)',
    color3Hex: null,
    color3Rgba: null,
    accentColorHex: '#D4AF37',
    accentColorRgba: 'rgba(212, 175, 55, 1)',
    logo: null,
  });

  assert.deepEqual(clubThemeToCssProperties(theme), {
    '--kf-club-color-1': '#007A3D',
    '--kf-club-color-1-rgba': 'rgba(0, 122, 61, 1)',
    '--kf-club-color-2': '#FFFFFF',
    '--kf-club-color-2-rgba': 'rgba(255, 255, 255, 1)',
    '--kf-club-color-3': 'transparent',
    '--kf-club-color-3-rgba': 'rgba(0, 0, 0, 0)',
    '--kf-club-accent': '#D4AF37',
    '--kf-club-accent-rgba': 'rgba(212, 175, 55, 1)',
    '--kf-club-on-color-1': '#FFFFFF',
    '--kf-club-on-color-2': '#000000',
    '--kf-club-on-color-3': 'currentColor',
    '--kf-club-on-accent': '#000000',
    '--kf-club-emphasis-light': '#007A3D',
    '--kf-club-emphasis-light-on': '#FFFFFF',
    '--kf-club-emphasis-dark': '#007A3D',
    '--kf-club-emphasis-dark-on': '#FFFFFF',
    '--kf-club-link-light': '#007A3D',
    '--kf-club-link-dark': '#4FA379',
  });
});

test('resolves the default Kurvenfunk theme', async () => {
  const { resolveDefaultKurvenfunkTheme } = await import('./club-theme.ts');

  assert.deepEqual(resolveDefaultKurvenfunkTheme(), {
    color1: '#0F1113',
    color1Rgba: 'rgba(15, 17, 19, 1)',
    color2: null,
    color2Rgba: null,
    color3: null,
    color3Rgba: null,
    accent: '#A8E63E',
    accentRgba: 'rgba(168, 230, 62, 1)',
    onColor1: '#FFFFFF',
    onColor2: null,
    onColor3: null,
    onAccent: '#0F1113',
    logo: null,
  });
});

test('converts the default Kurvenfunk theme to CSS properties', async () => {
  const { clubThemeToCssProperties, resolveDefaultKurvenfunkTheme } =
    await import('./club-theme.ts');

  assert.deepEqual(clubThemeToCssProperties(resolveDefaultKurvenfunkTheme()), {
    '--kf-club-color-1': '#0F1113',
    '--kf-club-color-1-rgba': 'rgba(15, 17, 19, 1)',
    '--kf-club-color-2': 'transparent',
    '--kf-club-color-2-rgba': 'rgba(0, 0, 0, 0)',
    '--kf-club-color-3': 'transparent',
    '--kf-club-color-3-rgba': 'rgba(0, 0, 0, 0)',
    '--kf-club-accent': '#A8E63E',
    '--kf-club-accent-rgba': 'rgba(168, 230, 62, 1)',
    '--kf-club-on-color-1': '#FFFFFF',
    '--kf-club-on-color-2': 'currentColor',
    '--kf-club-on-color-3': 'currentColor',
    '--kf-club-on-accent': '#0F1113',
    '--kf-club-emphasis-light': '#0F1113',
    '--kf-club-emphasis-light-on': '#FFFFFF',
    '--kf-club-emphasis-dark': '#A8E63E',
    '--kf-club-emphasis-dark-on': '#000000',
    '--kf-club-link-light': '#0F1113',
    '--kf-club-link-dark': '#939495',
  });
});

// 282: every club colour, however light or saturated, must yield readable pairs.
function luminance(hex) {
  const value = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const channel = parseInt(value.slice(i, i + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(first, second) {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}
const toRgba = (hex) => {
  const v = hex.replace('#', '');
  return `rgba(${parseInt(v.slice(0, 2), 16)}, ${parseInt(v.slice(2, 4), 16)}, ${parseInt(v.slice(4, 6), 16)}, 1)`;
};

test('club themes keep WCAG AA contrast for hard club colours', () => {
  const hardColours = [
    '#FFFFFF',
    '#FFD700',
    '#FFEE00',
    '#00A3E0',
    '#C0C0C0',
    '#A8E63E',
    '#FF6600',
    '#E30613',
    '#007A3D',
    '#6A0DAD',
    '#000000',
    '#8B0000',
    '#003399',
    '#7F7F7F',
  ];
  const failures = [];
  for (const color1 of hardColours) {
    for (const accent of [color1, '#FFFFFF', '#FFEE00', '#000000']) {
      const theme = resolveClubTheme({
        color1Hex: color1,
        color1Rgba: toRgba(color1),
        color2Hex: null,
        color2Rgba: null,
        color3Hex: null,
        color3Rgba: null,
        accentColorHex: accent,
        accentColorRgba: toRgba(accent),
      });
      const css = clubThemeToCssProperties(theme);
      const pairs = [
        ['color1/on', theme.color1, theme.onColor1, 4.5],
        ['accent/on', theme.accent, theme.onAccent, 4.5],
        [
          'emphasis light/on',
          css['--kf-club-emphasis-light'],
          css['--kf-club-emphasis-light-on'],
          4.5,
        ],
        [
          'emphasis dark/on',
          css['--kf-club-emphasis-dark'],
          css['--kf-club-emphasis-dark-on'],
          4.5,
        ],
        // Club-coloured links as text on the page surface. Emphasis fills always
        // carry their own readable text, so they need no contrast to the page.
        ['link on white', css['--kf-club-link-light'], '#FFFFFF', 4.5],
        ['link on light muted', css['--kf-club-link-light'], '#F3F4F4', 4.5],
        ['link on dark', css['--kf-club-link-dark'], '#171A1D', 4.5],
        ['link on dark muted', css['--kf-club-link-dark'], '#2A2D31', 4.5],
      ];
      for (const [name, a, b, min] of pairs) {
        const ratio = contrast(a, b);
        if (ratio < min)
          failures.push(`${color1}/${accent} ${name}: ${a} vs ${b} = ${ratio.toFixed(2)}`);
      }
    }
  }
  assert.deepEqual(failures, []);
});
