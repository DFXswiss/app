'use strict';

// The build configuration of page-stack.sh: that of the app with less memory, so it fits a test VM of 2 GiB. The
// bundles are the same. The type check, a process of its own, is left out (the light checks run it). The bundles are
// minified one after the other: on one core the plugin starts all of them at once in this process. No loader keeps a
// cache: it would stay in the installed packages of the checkout, which this build only borrows.

const overrides = require('../../config-overrides');

const CHECKER = 'ForkTsCheckerWebpackPlugin';

function oneByOne(minify) {
  let last = Promise.resolve();
  return (...args) => {
    const next = last.then(() => minify(...args));
    last = next.catch(() => undefined);
    return next;
  };
}

function withoutCache(rules) {
  for (const rule of rules) {
    if (rule.options?.cacheDirectory) rule.options.cacheDirectory = false;
    withoutCache([rule.oneOf, rule.use].flat().filter((part) => part && typeof part === 'object'));
  }
}

module.exports = {
  ...overrides,
  webpack: (config, env) => {
    const next = overrides.webpack(config, env);
    const { options } = next.optimization.minimizer.find((plugin) => plugin.constructor.name === 'TerserPlugin');
    withoutCache(next.module.rules);
    options.parallel = false;
    options.minimizer.implementation = oneByOne(options.minimizer.implementation);
    return { ...next, cache: false, plugins: next.plugins.filter((plugin) => plugin.constructor.name !== CHECKER) };
  },
};
