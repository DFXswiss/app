// Temporary bridge: React 19 removed the global JSX namespace, which most files under src/ still use for their return
// types (`): JSX.Element`). This restores it as aliases of React's own JSX namespace, which is what @types/react 18
// declared under that name. It changes no type and nothing at run time.
//
// A pull request that touches a file migrates that file to `import type { JSX } from 'react'` and covers it fully
// (CONTRIBUTING.md, "Coverage"). Remove this bridge once no file under src/ uses the global namespace any more:
// delete the file and run `npm run build:dev`; the type check names every file that still needs the import.
import type { JSX as ReactJSX } from 'react';

declare global {
  namespace JSX {
    type ElementType = ReactJSX.ElementType;
    type Element = ReactJSX.Element;
    type ElementClass = ReactJSX.ElementClass;
    type ElementAttributesProperty = ReactJSX.ElementAttributesProperty;
    type ElementChildrenAttribute = ReactJSX.ElementChildrenAttribute;
    type LibraryManagedAttributes<C, P> = ReactJSX.LibraryManagedAttributes<C, P>;
    type IntrinsicAttributes = ReactJSX.IntrinsicAttributes;
    type IntrinsicClassAttributes<T> = ReactJSX.IntrinsicClassAttributes<T>;
    type IntrinsicElements = ReactJSX.IntrinsicElements;
  }
}
