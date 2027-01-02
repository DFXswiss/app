import { useSettingsContext } from '../../contexts/settings.context';

type Values = Record<string, string | number>;

// The few texts the components bring themselves, translated. Without the settings context, as in an isolated render,
// they stay English (src/components/modal.tsx does the same).
export function useDesignText(): (text: string, values?: Values) => string {
  const settings = useSettingsContext() as ReturnType<typeof useSettingsContext> | undefined;
  return (text, values = {}) =>
    settings
      ? settings.translate('components/design', text, values)
      : text.replace(/{{(\w+)}}/g, (_, name: string) => String(values[name]));
}
