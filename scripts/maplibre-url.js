// MapLibre's bundle contains `new URL(e, import.meta.url)` on its path for a cross-origin worker URL (it wraps such a
// URL in a Blob). Neither the app nor the widget takes that path today: both pass the root-relative
// `/maplibre-gl-worker.mjs` to setWorkerUrl (src/components/payment/spar-place-map.tsx). Webpack 5.113 (unlike 5.97)
// still compiles the expression, into an empty context module that would throw "Cannot find module" if the path ran,
// and warns "Critical dependency", which fails the CI=true widget build. applyMapLibreUrlRule turns url parsing off
// for MapLibre's bundle only, so the build compiles and webpack emits `new URL(e, "<file url of the module>")` as
// with 5.97, which returns an absolute worker URL unchanged should that path ever become live.
const MAPLIBRE_BUNDLE = /[\\/]node_modules[\\/]maplibre-gl[\\/]dist[\\/]maplibre-gl\.mjs$/;

function applyMapLibreUrlRule(config) {
  config.module.rules.push({ test: MAPLIBRE_BUNDLE, parser: { url: false } });
  return config;
}

module.exports = { applyMapLibreUrlRule };
