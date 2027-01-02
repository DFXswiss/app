import type { JSX } from 'react';
import { useErrorHint } from '../hooks/error-hint.hook';
import { Notice } from './design';

// A failed request on a page that is built from DESIGN.md: the texts of ErrorHint, in the look of a notice.
export function ErrorNotice({ message, code }: { message: string; code?: string }): JSX.Element {
  const { text, detail } = useErrorHint(message, code);
  return (
    <Notice kind="error" title={text}>
      {detail}
    </Notice>
  );
}
