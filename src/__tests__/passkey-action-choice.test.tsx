import { fireEvent, render, screen } from '@testing-library/react';
import PasskeyActionChoice, { type ActionChoice } from '../components/home/wallet/passkey-action-choice';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (namespace: string, text: string) => `${namespace}:${text}` }),
}));

const row = (label: string, more: Partial<ActionChoice> = {}): ActionChoice => ({
  icon: 'M0 0',
  label,
  subtitle: `${label} hint`,
  ...more,
});

describe('PasskeyActionChoice', () => {
  it('runs the chosen row and none that cannot be chosen now', () => {
    const onChoose = jest.fn();
    render(<PasskeyActionChoice choices={[row('One', { onChoose }), row('Two')]} />);
    const one = screen.getByRole('button', { name: /^screens\/home:One screens\/home:One hint$/ });
    const two = screen.getByRole('button', { name: /Two/ });
    expect(two).toBeDisabled();
    fireEvent.click(two);
    expect(onChoose).not.toHaveBeenCalled();
    fireEvent.click(one);
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(document.body).toHaveFocus();
  });

  it('marks the first step and focuses the row the user came back from', () => {
    render(
      <PasskeyActionChoice
        choices={[
          row('One', { primary: true, onChoose: jest.fn() }),
          row('Two', { focused: true, onChoose: jest.fn() }),
        ]}
      />,
    );
    const [one, two] = screen.getAllByRole('button');
    expect(one).toHaveAttribute('data-primary', 'true');
    expect(two).not.toHaveAttribute('data-primary');
    expect(two).toHaveFocus();
  });
});
