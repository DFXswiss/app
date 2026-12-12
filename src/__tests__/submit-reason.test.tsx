import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { JSX } from 'react';
import { useForm } from 'react-hook-form';
import { SubmitReason } from 'src/components/submit-reason';

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));

const HINT = 'Please complete the marked fields.';

// The pattern of the affected forms: the submit button stays enabled and focusable and submits through handleSubmit.
function Harness({ onValid }: { readonly onValid: (data: { country: string }) => void }): JSX.Element {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitted },
  } = useForm<{ country: string }>({ mode: 'onTouched' });

  return (
    <form onSubmit={(event) => event.preventDefault()}>
      <input aria-label="Country" {...register('country', { required: 'required' })} />
      {errors.country && <p>{errors.country.message}</p>}
      <SubmitReason isSubmitted={isSubmitted} errors={errors} />
      <button type="submit" onClick={handleSubmit(onValid)}>
        Next
      </button>
    </form>
  );
}

describe('SubmitReason', () => {
  it('shows nothing before a submit attempt or while the form has no errors', () => {
    const { rerender } = render(<SubmitReason isSubmitted={false} errors={{ country: { type: 'required' } }} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    rerender(<SubmitReason isSubmitted errors={{}} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('announces the reason after a submit attempt that left errors', () => {
    render(<SubmitReason isSubmitted errors={{ country: { type: 'required' } }} />);
    expect(screen.getByRole('alert')).toHaveTextContent(HINT);
  });

  it.each([
    ['Enter', '{enter}'],
    ['Space', ' '],
  ])('lets a keyboard user submit an incomplete form with %s and hear why it was not sent', async (_key, keys) => {
    const onValid = jest.fn();
    render(<Harness onValid={onValid} />);
    const button = screen.getByRole('button', { name: 'Next' });
    expect(button).toBeEnabled();

    button.focus();
    expect(button).toHaveFocus();
    await act(async () => {
      userEvent.keyboard(keys);
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(HINT);
    expect(screen.getByText('required')).toBeInTheDocument();
    expect(onValid).not.toHaveBeenCalled();
  });

  it('submits once the field is filled and the hint disappears', async () => {
    const onValid = jest.fn();
    render(<Harness onValid={onValid} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    });
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'CH' } });
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    });
    expect(onValid).toHaveBeenCalledWith({ country: 'CH' }, expect.anything());
  });
});
