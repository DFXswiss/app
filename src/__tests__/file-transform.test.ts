import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fileTransform from '../../scripts/jest/file-transform';

// Evaluates the module code the transform returns, as Jest does, with the real React.
function load(filename: string): any {
  const code: string = fileTransform.process('', filename);
  const module = { exports: {} as any };
  // eslint-disable-next-line no-new-func
  new Function('module', 'exports', 'require', code)(module, module.exports, require);
  return module.exports;
}

describe('jest file transform', () => {
  it('turns any other file into its file name', () => {
    expect(load('/app/src/static/assets/logo.png')).toBe('logo.png');
  });

  it('turns an SVG into its file name and a component that React 19 renders', () => {
    const svg = load('/app/src/static/assets/path-arrow.svg');

    expect(svg.__esModule).toBe(true);
    expect(svg.default).toBe('path-arrow.svg');
    expect(svg.ReactComponent.render.name).toBe('SvgPathArrow');
    expect(renderToStaticMarkup(createElement(svg.ReactComponent, { className: 'h-4', title: 'x' }, 'ignored'))).toBe(
      '<svg class="h-4" title="x">path-arrow.svg</svg>',
    );
  });

  it('forwards the ref to the svg element', () => {
    const svg = load('/app/src/static/assets/path-arrow.svg');
    const ref = createRef<SVGSVGElement>();
    const element = svg.ReactComponent.render({}, ref);

    expect(element.type).toBe('svg');
    expect(element.props.ref ?? element.ref).toBe(ref);
  });
});
