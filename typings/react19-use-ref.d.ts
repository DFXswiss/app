// Temporary bridge: the React 19 types require an initial value for useRef, while files under src/ still call
// `useRef<T>()`. This restores the signature of @types/react 18 for that call: the ref starts as undefined, which is
// also what React 19 does at run time. It changes no other type and nothing at run time.
//
// A pull request that touches a file migrates its calls to `useRef<T | undefined>(undefined)` and covers the file
// fully (CONTRIBUTING.md, "Coverage"). Remove this bridge once no file under src/ calls useRef without an argument:
// delete the file and run `npm run build:dev`; the type check names every call that still needs its initial value.
import 'react';

declare module 'react' {
  function useRef<T = undefined>(): RefObject<T | undefined>;
}
