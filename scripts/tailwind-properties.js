// PostCSS plugin that runs right after @tailwindcss/postcss (config-overrides.js).
//
// Tailwind CSS 4 gives its --tw-* variables their initial values through @property rules (for example
// --tw-border-style: solid, which every `border` class reads). It also emits the same values as plain declarations on
// every element, in `@layer properties`, but wrapped in @supports so that only browsers without @property use them.
// Browsers ignore @property inside a shadow root, and the widget renders in a closed one (src/index-widget.tsx): there
// borders, shadows, rings and transforms would lose their values. Without the @supports wrapper the declarations apply
// in every browser and every tree; they set the same values @property registers, in the lowest layer, so the app's
// rendering does not change.
module.exports = () => ({
  postcssPlugin: 'tailwind-properties-everywhere',
  OnceExit(root) {
    root.walkAtRules('layer', (layer) => {
      if (layer.params !== 'properties') return;
      layer.walkAtRules('supports', (supports) => {
        supports.replaceWith(supports.nodes);
      });
    });
  },
});
module.exports.postcss = true;
