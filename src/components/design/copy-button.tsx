import copy from 'copy-to-clipboard';
import { useEffect, useState, type JSX } from 'react';
import { IconButton } from './button';
import { ICONS } from './icon';
import { useDesignText } from './text';

const SHOWN_FOR = 2_000;

async function write(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // No clipboard here, or the browser refused it: the older way, which says whether it worked.
    return copy(text);
  }
}

// Copies a value. For two seconds the icon is a check, and a live region says what happened.
export function CopyButton({ name, text }: { name: string; text: string }): JSX.Element {
  const translate = useDesignText();
  const [result, setResult] = useState<'Copied' | 'Not copied'>();
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(undefined), SHOWN_FOR);
    return () => clearTimeout(timer);
  }, [result]);
  return (
    <>
      <IconButton
        label={name}
        icon={result === 'Copied' ? ICONS.check : ICONS.copy}
        onClick={async () => setResult((await write(text)) ? 'Copied' : 'Not copied')}
      />
      <span role="status" className={result === 'Not copied' ? 'ds-copy-failed' : 'ds-unseen'}>
        {result && translate(result)}
      </span>
    </>
  );
}
