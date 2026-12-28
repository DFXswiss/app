// PostCSS plugin that runs right after @tailwindcss/postcss (config-overrides.js).
//
// Tailwind CSS 4 writes a colour with an opacity modifier (text-dfxBlue-800/40, bg-white/10) as
// color-mix(in oklab, <colour> 40%, transparent), which its minifier folds into an oklab() value. Tailwind CSS 3 wrote
// rgb(7 36 64 / 0.4). The browser converts oklab back to sRGB to paint it, and the rounding moves some pixels by one
// colour step. Every colour of the theme is an 8-bit sRGB colour, so the oklab value converts back to exactly that
// colour; the plugin writes it as rgb(r g b / alpha), the value Tailwind CSS 3 generated. In development
// (npm start, the visual gate) Tailwind does not optimize and leaves the color-mix() of a hex colour with transparent;
// mixing with transparent keeps the colour and scales its alpha, so that becomes the same rgb(r g b / alpha).
// A component is a number, a percentage or `none` (black is oklab(0 none none/.2)), which counts as 0.
const COMPONENT = '([-+.\\deE]+%?|none)';
const OKLAB = new RegExp(
  `oklab\\(\\s*${COMPONENT}\\s+${COMPONENT}\\s+${COMPONENT}\\s*(?:\\/\\s*${COMPONENT}\\s*)?\\)`,
  'g',
);

function number(value) {
  if (value === 'none') return 0;
  return value.endsWith('%') ? parseFloat(value) / 100 : parseFloat(value);
}

// Björn Ottosson's oklab to sRGB (https://bottosson.github.io/posts/oklab/), the conversion of CSS Color 4.
function oklabToSrgb(L, a, b) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return linear.map((c) => {
    const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.abs(c) ** (1 / 2.4) * Math.sign(c) - 0.055;
    return Math.min(255, Math.max(0, Math.round(v * 255)));
  });
}

const COLOR_MIX = /color-mix\(\s*in oklab\s*,\s*#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\s+([\d.]+)%\s*,\s*transparent\s*\)/g;

function hexToRgb(hex) {
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}

function toSrgb(value) {
  return value
    .replace(COLOR_MIX, (match, hex, percent) => {
      const [r, g, b] = hexToRgb(hex);
      return `rgb(${r} ${g} ${b} / ${parseFloat(percent) / 100})`;
    })
    .replace(OKLAB, (match, L, a, b, alpha) => {
      const [r, g, bl] = oklabToSrgb(number(L), number(a), number(b));
      return alpha === undefined ? `rgb(${r} ${g} ${bl})` : `rgb(${r} ${g} ${bl} / ${number(alpha)})`;
    });
}

module.exports = () => ({
  postcssPlugin: 'tailwind-srgb',
  OnceExit(root) {
    root.walkDecls((decl) => {
      if (decl.value.includes('oklab')) decl.value = toSrgb(decl.value);
    });
  },
});
module.exports.postcss = true;
module.exports.toSrgb = toSrgb;
