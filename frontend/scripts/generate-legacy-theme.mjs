#!/usr/bin/env node
/**
 * Generates frontend/src/styles/legacy-theme.css, the light-theme bridge for
 * the existing AI Studio view components. Those components were authored
 * against Tailwind's built-in slate/indigo palette on a dark-only surface.
 *
 * The bridge scans the actual utility classes used in src/ and re-targets
 * the legacy palette utilities to Cuevell semantic tokens when the resolved
 * theme is light. Dark keeps the original palette (no overrides), so the
 * dark rendering of legacy views is unchanged. The file is imported after
 * `@tailwind utilities` and declares `!important`, so source order inside a
 * class string never matters.
 *
 * Run: node scripts/generate-legacy-theme.mjs
 */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const require = createRequire(resolve(root, 'package.json'));
const escapeClassName = require('tailwindcss/lib/util/escapeClassName').default;

// Legacy palette families and the shades present in the source.
const shadeTokens = {
  slate: [950, 900, 800, 700, 600, 500, 400, 300, 200, 100],
  neutral: [950, 900, 800, 700, 600, 500, 400, 300, 200, 100],
  indigo: [950, 900, 800, 700, 600, 500, 400, 300, 200],
  purple: [950, 900, 800, 600, 500, 400, 300, 200, 100],
  violet: [600, 500, 400, 300],
  blue: [500, 400],
  sky: [500, 400],
  emerald: [950, 900, 800, 600, 500, 400, 300],
  amber: [950, 800, 600, 500, 400, 300, 200],
  rose: [950, 900, 800, 700, 600, 500, 400, 300, 200],
  red: [950, 800, 700, 600, 500, 400, 300],
  orange: [500, 400, 300],
};

// Utility family -> palette group that supplies its token values.
const familyGroup = {
  bg: 'surface',
  text: 'surface',
  border: 'surface',
  ring: 'surface',
  placeholder: 'surface',
  divide: 'surface',
  decoration: 'surface',
  caret: 'surface',
  fill: 'surface',
  stroke: 'surface',
  outline: 'surface',
  accent: 'surface',
  from: 'surface',
  via: 'surface',
  to: 'surface',
};

// Dark values (the pre-Cuevell appearance, kept as-is).
const dark = {
  slate: { 950: '#020617', 900: '#0f172a', 800: '#1e293b', 700: '#334155', 600: '#475569', 500: '#64748b', 400: '#94a3b8', 300: '#cbd5e1', 200: '#e2e8f0', 100: '#f1f5f9' },
  indigo: { 950: '#1e1b4b', 900: '#312e81', 800: '#3730a3', 700: '#4338ca', 600: '#4f46e5', 500: '#6366f1', 400: '#818cf8', 300: '#a5b4fc', 200: '#c7d2fe', 100: '#e0e7ff' },
  emerald: { 950: '#022c22', 900: '#064e3b', 800: '#065f46', 600: '#059669', 500: '#10b981', 400: '#34d399', 300: '#6ee7b7' },
  amber: { 950: '#451a03', 800: '#92400e', 600: '#d97706', 500: '#f59e0b', 400: '#fbbf24', 300: '#fcd34d', 200: '#fde68a' },
  rose: { 950: '#4c0519', 900: '#881337', 800: '#9f1239', 700: '#be123c', 600: '#e11d48', 500: '#f43f5e', 400: '#fb7185', 300: '#fda4af', 200: '#fecdd3' },
  red: { 950: '#450a0a', 800: '#991b1b', 700: '#b91c1c', 600: '#dc2626', 500: '#ef4444', 400: '#f87171', 300: '#fca5a5' },
};
dark.neutral = dark.slate;
dark.purple = dark.indigo;
dark.violet = dark.indigo;
dark.blue = dark.indigo;
dark.sky = dark.indigo;
dark.orange = dark.amber;

// Light values: surfaces become light panels, text shades become the ink
// ramp, indigo/purple/violet/blue action colors become brand electric blue,
// saturated status hues darken to keep text/tint contrast on white.
const light = {
  slate: { 950: '#fafafa', 900: '#ffffff', 800: '#efeff1', 700: '#dedede', 600: '#c9c9cc', 500: '#8a8a8a', 400: '#666666', 300: '#3d3d3d', 200: '#1f1f1f', 100: '#141414' },
  indigo: { 950: '#e6ecff', 900: '#d6e0ff', 800: '#b9caff', 700: '#2f5bff', 600: '#0038ff', 500: '#0038ff', 400: '#0038ff', 300: '#0038d6', 200: '#0038b3', 100: '#d9e2ff' },
  emerald: { 950: '#e3f6ee', 900: '#d0efe1', 800: '#a9e2c8', 600: '#1f8a5f', 500: '#1f8a5f', 400: '#1f8a5f', 300: '#176b49' },
  amber: { 950: '#fbf0da', 800: '#f1d9a8', 600: '#9a6200', 500: '#9a6200', 400: '#9a6200', 300: '#9a6200', 200: '#7a4d00' },
  rose: { 950: '#fbe9e7', 900: '#f6d5d1', 800: '#f0bdb7', 700: '#d96a60', 600: '#c0362c', 500: '#c0362c', 400: '#c0362c', 300: '#a52e26', 200: '#8a251f' },
  red: { 950: '#fbe9e7', 800: '#f0bdb7', 700: '#d96a60', 600: '#c0362c', 500: '#c0362c', 400: '#c0362c', 300: '#a52e26' },
};
light.neutral = light.slate;
light.purple = light.indigo;
light.violet = light.indigo;
light.blue = light.indigo;
light.sky = light.indigo;
light.orange = light.amber;

const tokenFor = (family, shade) => `--legacy-${family}-${shade}`;

// Collect the palette utilities actually used in the source.
function walk(dir, out) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (['tests', 'assets', '__tests__'].includes(entry)) continue;
      walk(full, out);
    } else if (/\.(tsx?|jsx?)$/.test(entry)) out.push(full);
  }
  return out;
}
const files = walk(resolve(root, 'src'), []);
const classRe = new RegExp(
  `(?<![\\w-])((?:[a-z-]+:)*)(bg|text|border|ring|from|via|to|fill|stroke|placeholder|divide|outline|decoration|accent|caret)-(${Object.keys(shadeTokens).join('|')})-(\\d{2,3})(?:/(\\d+|\\[[^\\]]+\\]))?(?![\\w-])`,
  'g',
);
const found = new Map(); // key -> { variants, family, color, shade, alpha }
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  for (const match of source.matchAll(classRe)) {
    const [, variants, family, color, shade, alpha] = match;
    if (!shadeTokens[color]?.includes(Number(shade))) continue;
    if (!(shade in dark[color])) continue;
    const key = `${variants}|${family}|${color}|${shade}|${alpha ?? ''}`;
    if (!found.has(key)) found.set(key, { variants: variants || '', family, color, shade: Number(shade), alpha });
  }
}

// `!word` guards against matching inside a longer class or a string like m-1.
const isLeadingVariant = (variants) => variants.split(':').filter(Boolean).length > 0;
const selectorFor = ({ variants, family, color, shade, alpha }) => {
  const cls = `${family}-${color}-${shade}${alpha ? `/${alpha}` : ''}`;
  const variantList = variants.split(':').filter(Boolean);
  const escapedVariants = variantList.map((v) => `${v}\\:`).join('');
  const pseudo = variantList.length ? `:${variantList.join(':')}` : '';
  return `html[data-resolved-theme="light"] .${escapedVariants}${escapeClassName(cls)}${pseudo}`;
};

const valueExpr = (color, shade, alpha) => {
  const token = `var(${tokenFor(color, shade)})`;
  if (alpha === undefined || alpha === '') return token;
  if (alpha.startsWith('[')) {
    const inner = alpha.slice(1, -1);
    const pct = inner.endsWith('%') ? inner : inner.startsWith('0.') ? `${Number(inner) * 100}%` : inner;
    return `color-mix(in srgb, ${token} ${pct}, transparent)`;
  }
  return `color-mix(in srgb, ${token} ${Number(alpha)}%, transparent)`;
};

const rules = [];
rules.push('/* GENERATED by scripts/generate-legacy-theme.mjs. Do not edit by hand. */');
rules.push('/* Cuevell light-theme bridge for legacy AI Studio view components. */');

rules.push(':root {');
for (const [family, shades] of Object.entries(shadeTokens)) {
  for (const shade of shades) {
    rules.push(`  ${tokenFor(family, shade)}: ${dark[family][shade]};`);
  }
}
rules.push('  --legacy-on-accent: #ffffff;', '  --legacy-scrim: #020617;', '}');
rules.push('html[data-resolved-theme="light"] {');
for (const [family, shades] of Object.entries(shadeTokens)) {
  for (const shade of shades) rules.push(`  ${tokenFor(family, shade)}: ${light[family][shade]};`);
}
rules.push('  --legacy-on-accent: #ffffff;', '  --legacy-scrim: #111111;', '}');
rules.push('');

// 1. Palette swaps.
for (const entry of [...found.values()].sort((a, b) => selectorFor(a).localeCompare(selectorFor(b)))) {
  const sel = selectorFor(entry);
  const value = valueExpr(entry.color, entry.shade, entry.alpha);
  const { family } = entry;
  if (family === 'bg') rules.push(`${sel} { background-color: ${value} !important; }`);
  else if (family === 'text' || family === 'placeholder') rules.push(`${sel} { color: ${value} !important; }`);
  else if (family === 'border' || family === 'divide') rules.push(`${sel} { border-color: ${value} !important; }`);
  else if (family === 'ring') rules.push(`${sel} { --tw-ring-color: ${value} !important; }`);
  else if (family === 'outline') rules.push(`${sel} { outline-color: ${value} !important; }`);
  else if (family === 'decoration') rules.push(`${sel} { text-decoration-color: ${value} !important; }`);
  else if (family === 'accent') rules.push(`${sel} { accent-color: ${value} !important; }`);
  else if (family === 'caret') rules.push(`${sel} { caret-color: ${value} !important; }`);
  else if (family === 'fill') rules.push(`${sel} { fill: ${value} !important; }`);
  else if (family === 'stroke') rules.push(`${sel} { stroke: ${value} !important; }`);
  else if (family === 'from') rules.push(`${sel} { --tw-gradient-from: ${value} var(--tw-gradient-from-position) !important; --tw-gradient-to: rgb(255 255 255 / 0) var(--tw-gradient-to-position) !important; --tw-gradient-stops: var(--tw-gradient-from), var(--tw-gradient-to) !important; }`);
  else if (family === 'via') rules.push(`${sel} { --tw-gradient-to: rgb(255 255 255 / 0) var(--tw-gradient-to-position) !important; --tw-gradient-stops: var(--tw-gradient-from), ${value} var(--tw-gradient-via-position), var(--tw-gradient-to) !important; }`);
  else if (family === 'to') rules.push(`${sel} { --tw-gradient-to: ${value} var(--tw-gradient-to-position) !important; }`);
}
rules.push('');

// 2. White text authored for dark surfaces follows the ink ramp in light mode.
const whiteVariants = new Set();
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  for (const match of source.matchAll(/(?<![\w-])((?:[a-z-]+:)*)text-white(?![\w/-])/g)) whiteVariants.add(match[1]);
}
for (const variants of [...whiteVariants].sort()) {
  const variantList = variants.split(':').filter(Boolean);
  const escapedVariants = variantList.map((v) => `${v}\\:`).join('');
  const pseudo = variantList.length ? `:${variantList.join(':')}` : '';
  rules.push(`html[data-resolved-theme="light"] .${escapedVariants}text-white${pseudo} { color: var(--legacy-slate-100) !important; }`);
}
rules.push('');

// 3. Colored action fills keep white text and their solid fill in light mode.
const actionFills = new Set();
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  for (const match of source.matchAll(/(?<![\w-])(bg|from|to)-(indigo|purple|violet|blue|emerald|amber|rose|red)-(?:400|500|600|700)(?:\/\d+)?(?![\w-])/g)) {
    actionFills.add(match[0]);
  }
}
for (const cls of [...actionFills].sort()) {
  const variantList = [];
  const escaped = escapeClassName(cls);
  // Target elements carrying the fill and their hover state.
  rules.push(`html[data-resolved-theme="light"] .${escaped} { color: var(--legacy-on-accent) !important; }`);
  rules.push(`html[data-resolved-theme="light"] .${escaped}:hover { color: var(--legacy-on-accent) !important; }`);
}
rules.push('');

// 4. Dark scrims keep a dark translucent overlay in both themes.
for (const scrim of ['bg-black/60', 'bg-black/70', 'bg-black/75', 'bg-black/80', 'bg-slate-950/80', 'bg-slate-950/70', 'bg-slate-950/85', 'bg-slate-950/75', 'bg-slate-950/60', 'bg-slate-950/40', 'bg-slate-950/30']) {
  rules.push(`html[data-resolved-theme="light"] .${escapeClassName(scrim)} { background-color: color-mix(in srgb, var(--legacy-scrim) ${scrim.includes('/75') || scrim.includes('/80') || scrim.includes('/85') ? 55 : 30}%, transparent) !important; }`);
}
rules.push('html[data-resolved-theme="light"] .bg-black { background-color: #000000 !important; }');
rules.push('');

const target = resolve(root, 'src/styles/legacy-theme.css');
writeFileSync(target, rules.join('\n') + '\n', 'utf8');
console.log(`wrote ${target}: ${rules.length} lines, ${found.size} palette utilities from ${files.length} files`);
