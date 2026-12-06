import { Form } from '@dfx.swiss/react-components';
import type { ComponentProps, FormEvent, JSX } from 'react';
import { useFormState } from 'react-hook-form';

type TradeFormProps = Omit<ComponentProps<typeof Form>, 'errors' | 'hasFormElement' | 'onSubmit'> & {
  onSubmit: (event?: FormEvent<HTMLFormElement>) => void;
};

export function TradeForm({ control, onSubmit, ...props }: TradeFormProps): JSX.Element {
  const { errors } = useFormState({ control });

  return (
    <form className="w-full" onSubmit={onSubmit}>
      <Form {...props} control={control} errors={errors} onSubmit={onSubmit} hasFormElement={false} />
    </form>
  );
}
