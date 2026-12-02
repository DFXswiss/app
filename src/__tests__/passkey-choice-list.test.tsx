import { fireEvent, render, screen } from '@testing-library/react';
import PasskeyChoiceList from '../components/home/wallet/passkey-choice-list';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => `t:${text}` }),
}));

function choices() {
  return [
    { label: 'First way', hint: 'First hint.', icon: 'M0 0', onSelect: jest.fn() },
    { label: 'Second way', hint: 'Second hint.', icon: 'M1 1', onSelect: jest.fn() },
  ];
}

it('names every way with its hint and opens the chosen one', () => {
  const ways = choices();
  render(<PasskeyChoiceList choices={ways} busy={false} />);

  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getAllByRole('button')).toHaveLength(2);
  const second = screen.getByRole('button', { name: /^t:Second way\s*t:Second hint\.$/ });
  expect(second).toBeEnabled();
  expect(screen.getByRole('button', { name: /t:First way/ })).toBeEnabled();
  fireEvent.click(second);
  expect(ways[1].onSelect).toHaveBeenCalledTimes(1);
  expect(ways[0].onSelect).not.toHaveBeenCalled();
});

it('disables every way while busy', () => {
  render(<PasskeyChoiceList choices={choices()} busy />);
  for (const name of [/t:First way/, /t:Second way/]) {
    expect(screen.getByRole('button', { name })).toBeDisabled();
  }
});
