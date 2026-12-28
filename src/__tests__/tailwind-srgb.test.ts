import postcss from 'postcss';
import tailwindSrgb, { toSrgb } from '../../scripts/tailwind-srgb';

async function run(css: string): Promise<string> {
  const result = await postcss([tailwindSrgb()]).process(css, { from: undefined });
  return result.css;
}

describe('tailwind-srgb', () => {
  it('writes the oklab values of colours with an opacity modifier as the sRGB colours of the theme', async () => {
    // Values from the Tailwind CSS 4 build: dfxBlue-800 (#072440) at 40 %, white at 10 %, dfxGray-400 (#eaecf0) at 50 %.
    const css =
      '.a{color:oklab(25.5944% -.020499 -.0594727/.4)}.b{background-color:oklab(100% 0 5.96046e-8/.1)}' +
      '.c{border-color:oklab(94.2702% -.000551641 -.00576353/.5)}';

    expect(await run(css)).toBe(
      '.a{color:rgb(7 36 64 / 0.4)}.b{background-color:rgb(255 255 255 / 0.1)}.c{border-color:rgb(234 236 240 / 0.5)}',
    );
  });

  it('writes the color-mix of a development build (no optimizer) as the same sRGB colours', async () => {
    // Values from the Tailwind CSS 4 development build (npm start, the visual gate).
    const css =
      '.a{border-color:color-mix(in oklab, #072440 20%, transparent)}' +
      '.b{background-color:color-mix(in oklab, #EAECF0 50%, transparent)}.c{color:color-mix(in oklab, #fff 7.5%, transparent)}';

    expect(await run(css)).toBe(
      '.a{border-color:rgb(7 36 64 / 0.2)}.b{background-color:rgb(234 236 240 / 0.5)}.c{color:rgb(255 255 255 / 0.075)}',
    );
    // A mix with another colour than transparent is no opacity modifier and stays.
    expect(toSrgb('color-mix(in oklab, #072440 20%, white)')).toBe('color-mix(in oklab, #072440 20%, white)');
  });

  it('converts every oklab value of a declaration, with or without alpha, and leaves the rest alone', () => {
    expect(toSrgb('0 1px 2px oklab(0% 0 0/.25), 0 0 0 1px oklab(100% 0 0)')).toBe(
      '0 1px 2px rgb(0 0 0 / 0.25), 0 0 0 1px rgb(255 255 255)',
    );
    // Black with an opacity modifier, as the Tailwind CSS 4 build writes it.
    expect(toSrgb('oklab(0 none none/.2)')).toBe('rgb(0 0 0 / 0.2)');
    expect(toSrgb('linear-gradient(in oklab, red, blue)')).toBe('linear-gradient(in oklab, red, blue)');
  });

  it('is a PostCSS plugin', () => {
    expect(tailwindSrgb.postcss).toBe(true);
    expect(tailwindSrgb().postcssPlugin).toBe('tailwind-srgb');
  });
});
