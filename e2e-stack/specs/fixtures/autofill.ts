import type { Locator } from '@playwright/test';

/**
 * Fills a field the way a browser's autofill does: the value is set without focusing or clicking the field, and only
 * the `input` and `change` events follow. `fill()` would focus the field first, which an autofill does not, so a
 * screen that only reacts to focus or blur would pass with `fill()` and fail for the customer.
 */
export async function autofill(field: Locator, value: string): Promise<void> {
  await field.evaluate((element, text) => {
    const input = element as HTMLInputElement;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('autofill: HTMLInputElement has no value setter');
    setValue.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
