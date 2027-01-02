import type { JSX } from 'react';
import { MAX_SEGMENTS, SegmentedChoice, Select } from 'src/components/design';
import { useSettingsContext } from 'src/contexts/settings.context';

interface Choice {
  label: string;
  options: { value: string; label: string }[];
  value?: string;
  onChange: (value: string) => void;
}

// One of several short names: side by side while there is room for all of them, else a list (DESIGN.md, "Select"). How
// many currencies there are is the API's answer.
export function SettingChoice({ options, ...choice }: Choice): JSX.Element {
  const { translate } = useSettingsContext();
  return options.length > 1 && options.length <= MAX_SEGMENTS ? (
    <SegmentedChoice labelled options={options} {...choice} />
  ) : (
    <Select options={options} placeholder={`${translate('general/actions', 'Select')}...`} {...choice} />
  );
}
