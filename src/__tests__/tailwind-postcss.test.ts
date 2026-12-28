import tailwindPostcss from '@tailwindcss/postcss';
import { applyTailwind4 } from '../../scripts/tailwind-postcss';
import tailwindProperties from '../../scripts/tailwind-properties';
import tailwindSrgb from '../../scripts/tailwind-srgb';

// The plugin itself is Tailwind's (its ESM dependencies do not load in Jest); the test checks where it goes.
jest.mock('@tailwindcss/postcss', () => jest.fn());

function cssLoader(plugins: unknown[]) {
  return { loader: '/node_modules/postcss-loader/dist/cjs.js', options: { postcssOptions: { plugins } } };
}

describe('applyTailwind4', () => {
  it('replaces the hard-wired tailwindcss plugin in every postcss-loader, nested ones included', () => {
    const top = ['tailwindcss', 'postcss-flexbugs-fixes'];
    const nested = ['postcss-flexbugs-fixes', 'tailwindcss', ['postcss-preset-env', { stage: 3 }]];
    const config = {
      module: {
        rules: [
          { use: [{ loader: 'css-loader' }, cssLoader(top)] },
          { oneOf: [{ test: /\.css$/, use: ['style-loader', cssLoader(nested)] }, { loader: 'file-loader' }] },
        ],
      },
    };

    expect(applyTailwind4(config)).toBe(2);
    expect(top).toEqual([tailwindPostcss, tailwindProperties, tailwindSrgb, 'postcss-flexbugs-fixes']);
    expect(nested).toEqual([
      'postcss-flexbugs-fixes',
      tailwindPostcss,
      tailwindProperties,
      tailwindSrgb,
      ['postcss-preset-env', { stage: 3 }],
    ]);
  });

  it('leaves loaders without the plugin, other loaders and loaders without plugin options alone', () => {
    const withoutTailwind = ['postcss-flexbugs-fixes'];
    const config = {
      module: {
        rules: [
          { use: [cssLoader(withoutTailwind)] },
          { use: [{ loader: 'babel-loader', options: { postcssOptions: { plugins: ['tailwindcss'] } } }] },
          { use: [{ loader: 'postcss-loader' }, { loader: 'postcss-loader', options: {} }, null] },
          { use: 'sass-loader' },
          { use: [cssLoader(['tailwindcss'])] },
        ],
      },
    };

    expect(applyTailwind4(config)).toBe(1);
    expect(withoutTailwind).toEqual(['postcss-flexbugs-fixes']);
    expect(config.module.rules[1].use).toEqual([
      { loader: 'babel-loader', options: { postcssOptions: { plugins: ['tailwindcss'] } } },
    ]);
  });

  it('fails the build when react-scripts no longer adds the tailwindcss plugin', () => {
    const config = { module: { rules: [{ use: [cssLoader(['postcss-flexbugs-fixes'])] }] } };

    expect(() => applyTailwind4(config)).toThrow('react-scripts no longer adds the tailwindcss PostCSS plugin');
  });
});
