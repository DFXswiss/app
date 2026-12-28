// Temporary bridge: the React 19 types only let a callback ref return nothing or a cleanup function, while files
// under src/ still write the ref as an expression that returns the stored element
// (`ref={(el) => (refs.current[id] = el)}`). This lets such a callback return an element or null, as the React 18 types
// did. React 19 treats a returned value that is not a function exactly as React 18 did: it calls the ref with null
// when the element unmounts (src/__tests__/react19-callback-ref.test.tsx). It changes nothing at run time.
//
// A pull request that touches a file migrates its callback refs to a block body (`ref={(el) => { ... }}`) and covers
// the file fully (CONTRIBUTING.md, "Coverage"). Remove this bridge once no callback ref under src/ returns a value:
// delete the file and run `npm run build:dev`; the type check names every ref that still does.
import 'react';

declare module 'react' {
  interface DO_NOT_USE_OR_YOU_WILL_BE_FIRED_CALLBACK_REF_RETURN_VALUES {
    react18StoredElement: Element | null;
  }
}
