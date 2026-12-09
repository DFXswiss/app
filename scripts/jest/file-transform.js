'use strict';

// Jest transform for imported files other than code, CSS and JSON. It replaces react-scripts'
// config/jest/fileTransform.js (package.json `jest.transform`, same pattern) and produces the same modules: the file
// name as default export and, for an SVG, a `ReactComponent` that renders an <svg> holding the file name. The
// react-scripts transform builds that element by hand with the React 18 element type, which React 19 rejects ("A React
// Element from an older version of React was rendered"); here React creates it.
const path = require('path');
const camelcase = require('camelcase');

module.exports = {
  process(src, filename) {
    const assetFilename = JSON.stringify(path.basename(filename));

    if (filename.match(/\.svg$/)) {
      // Component name as SVGR derives it, as in react-scripts.
      const componentName = `Svg${camelcase(path.parse(filename).name, { pascalCase: true })}`;
      return `const React = require('react');
      module.exports = {
        __esModule: true,
        default: ${assetFilename},
        ReactComponent: React.forwardRef(function ${componentName}(props, ref) {
          return React.createElement('svg', Object.assign({}, props, { ref: ref }), ${assetFilename});
        }),
      };`;
    }

    return `module.exports = ${assetFilename};`;
  },
};
