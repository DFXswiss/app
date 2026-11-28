import { fireEvent, render, screen } from '@testing-library/react';
import PasskeyChoiceSheet from '../components/home/wallet/passkey-choice-sheet';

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
  const onClose = jest.fn();
  render(<PasskeyChoiceSheet title="Receive" choices={ways} busy={false} onClose={onClose} />);

  expect(screen.getByRole('dialog', { name: 't:Receive' })).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  const second = screen.getByRole('button', { name: /^t:Second way\s*t:Second hint\.$/ });
  expect(second).toBeEnabled();
  expect(screen.getByRole('button', { name: /t:First way/ })).toBeEnabled();
  fireEvent.click(second);
  expect(ways[1].onSelect).toHaveBeenCalledTimes(1);
  expect(ways[0].onSelect).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 't:Close' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('shows a note and disables every way while busy', () => {
  const ways = choices();
  render(<PasskeyChoiceSheet title="Send" choices={ways} busy note="Signature rejected" onClose={jest.fn()} />);

  expect(screen.getByRole('alert')).toHaveTextContent('t:Signature rejected');
  for (const name of [/t:First way/, /t:Second way/, 't:Close']) {
    expect(screen.getByRole('button', { name })).toBeDisabled();
  }
});
