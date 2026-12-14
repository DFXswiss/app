import type { Locator } from '@playwright/test';

/**
 * Fills a field the way a browser's autofill does: the value is set without focusing or clicking the field, and only
 * the `input` and `change` events follow. `fill()` would focus the field first, which an autofill does not, so a
 * screen that only reacts to focus or blur would pass with `fill()` and fail for the customer. A disabled or read-only
 * field is refused: neither a visitor nor a browser's autofill can fill it, so a case that does would test nothing real.
 */
export async function autofill(field: Locator, value: string): Promise<void> {
  await field.evaluate((element, text) => {
    const input = element as HTMLInputElement;
    if (input.disabled || input.readOnly) throw new Error(`autofill: field "${input.name}" is disabled or read-only`);
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('autofill: HTMLInputElement has no value setter');
    setValue.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
