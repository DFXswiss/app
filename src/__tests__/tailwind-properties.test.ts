import postcss from 'postcss';
import tailwindProperties from '../../scripts/tailwind-properties';

async function run(css: string): Promise<string> {
  const result = await postcss([tailwindProperties()]).process(css, { from: undefined });
  return result.css;
}

describe('tailwind-properties', () => {
  it('applies the --tw-* defaults of the properties layer in every browser, without the @supports guard', async () => {
    const css =
      '@layer properties{@supports ((-webkit-hyphens:none) and (not (margin-trim:inherit))){*,:before,:after,::backdrop{--tw-border-style:solid;--tw-shadow:0 0 #0000}}}';

    expect(await run(css)).toBe(
      '@layer properties{*,:before,:after,::backdrop{--tw-border-style:solid;--tw-shadow:0 0 #0000}}',
    );
  });

  it('keeps @supports rules of every other layer and outside layers', async () => {
    const css =
      '@layer utilities{@supports (color:color-mix(in lab, red, red)){.a{color:red}}}@layer properties;@supports (display:grid){.b{display:grid}}';

    expect(await run(css)).toBe(css);
  });

  it('is a PostCSS plugin', () => {
    expect(tailwindProperties.postcss).toBe(true);
    expect(tailwindProperties().postcssPlugin).toBe('tailwind-properties-everywhere');
  });
});
