const tailwindPostcss = require('@tailwindcss/postcss');
const tailwindProperties = require('./tailwind-properties');
const tailwindSrgb = require('./tailwind-srgb');

// react-scripts 5 ignores postcss.config.js and hard-wires the `tailwindcss` PostCSS plugin into its CSS loaders when
// tailwind.config.js exists (react-scripts/config/webpack.config.js). Tailwind CSS 4 moved that plugin to
// @tailwindcss/postcss. applyTailwind4 replaces it in every postcss-loader of the webpack configuration, followed by
// scripts/tailwind-properties.js (the widget's shadow root) and scripts/tailwind-srgb.js (the v3 colour values), and
// returns how many loaders it changed. It throws when it finds none, so a react-scripts change cannot silently build
// without Tailwind.
function applyTailwind4(config) {
  let loaders = 0;
  const visit = (rules) =>
    rules.forEach((rule) => {
      if (rule.oneOf) visit(rule.oneOf);
      (Array.isArray(rule.use) ? rule.use : []).forEach((use) => {
        const plugins = use && use.options && use.options.postcssOptions && use.options.postcssOptions.plugins;
        if (!String(use && use.loader).includes('postcss-loader') || !Array.isArray(plugins)) return;
        const index = plugins.indexOf('tailwindcss');
        if (index < 0) return;
        plugins.splice(index, 1, tailwindPostcss, tailwindProperties, tailwindSrgb);
        loaders++;
      });
    });
  visit(config.module.rules);
  if (!loaders)
    throw new Error('react-scripts no longer adds the tailwindcss PostCSS plugin; update scripts/tailwind-postcss.js');
  return loaders;
}

module.exports = { applyTailwind4 };
