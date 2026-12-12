import { fireEvent, render, screen } from '@testing-library/react';
import { SubmitReason } from 'src/components/submit-reason';

describe('SubmitReason', () => {
  it('validates the form when the disabled button area is clicked', () => {
    const onDisabledClick = jest.fn();
    render(
      <SubmitReason disabled onDisabledClick={onDisabledClick}>
        <button disabled>Next</button>
      </SubmitReason>,
    );

    const wrapper = screen.getByTestId('submit-reason');
    expect(wrapper.className).toContain('[&_button:disabled]:pointer-events-none');
    expect(wrapper.className).toContain('cursor-not-allowed');

    fireEvent.click(wrapper);
    expect(onDisabledClick).toHaveBeenCalledTimes(1);
  });

  it('leaves the click to the enabled button', () => {
    const onDisabledClick = jest.fn();
    const onClick = jest.fn();
    render(
      <SubmitReason disabled={false} onDisabledClick={onDisabledClick}>
        <button onClick={onClick}>Next</button>
      </SubmitReason>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onDisabledClick).not.toHaveBeenCalled();
    expect(screen.getByTestId('submit-reason').className).toBe('w-full');
  });
});
