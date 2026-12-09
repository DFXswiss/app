// MapLibre wraps a cross-origin worker URL in `new URL(e, import.meta.url)`, which the embedded widget uses
// (src/components/payment/spar-place-map.tsx). Webpack 5.113 (unlike 5.97) compiles that expression into an empty
// context module that throws "Cannot find module", and warns "Critical dependency", which fails the CI=true widget
// build. applyMapLibreUrlRule turns url parsing off for MapLibre's bundle only, so webpack emits
// `new URL(e, "<file url of the module>")` as before, which returns the absolute worker URL unchanged.
const MAPLIBRE_BUNDLE = /[\\/]node_modules[\\/]maplibre-gl[\\/]dist[\\/]maplibre-gl\.mjs$/;

function applyMapLibreUrlRule(config) {
  config.module.rules.push({ test: MAPLIBRE_BUNDLE, parser: { url: false } });
  return config;
}

module.exports = { applyMapLibreUrlRule };
