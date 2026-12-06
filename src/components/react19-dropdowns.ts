import {
  StyledDropdown as PackageStyledDropdown,
  StyledDropdownMultiChoice as PackageStyledDropdownMultiChoice,
  StyledSearchDropdown as PackageStyledSearchDropdown,
} from '@dfx.swiss/react-components';
import type { JSX, RefObject } from 'react';

// @dfx.swiss/react-components 1.3.x types `rootRef` as `RefObject<HTMLElement>`. React 19 types `useRef(null)` as
// `RefObject<T | null>`, which that type no longer accepts, although the components only read `rootRef.current`
// and fall back to the document while it is null. These are the same components, with `rootRef` typed as the
// fixed package types it (DFXswiss/packages#302). Temporary: once that release is in package.json, delete this file
// and import the three components from @dfx.swiss/react-components again.
type WithNullableRootRef<P> = Omit<P, 'rootRef'> & { rootRef?: RefObject<HTMLElement | null> };

export const StyledDropdown = PackageStyledDropdown as <T>(
  props: WithNullableRootRef<Parameters<typeof PackageStyledDropdown<T>>[0]>,
) => JSX.Element;

export const StyledDropdownMultiChoice = PackageStyledDropdownMultiChoice as <T>(
  props: WithNullableRootRef<Parameters<typeof PackageStyledDropdownMultiChoice<T>>[0]>,
) => JSX.Element;

export const StyledSearchDropdown = PackageStyledSearchDropdown as <T>(
  props: WithNullableRootRef<Parameters<typeof PackageStyledSearchDropdown<T>>[0]>,
) => JSX.Element;
