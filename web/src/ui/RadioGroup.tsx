// Radio groups on Base UI: one choice of a few, each a button (`role="radio"`); arrow keys move
// the choice along the group. Styled by `data-checked`.
import { Radio as BaseRadio } from '@base-ui/react/radio';
import { RadioGroup as BaseRadioGroup } from '@base-ui/react/radio-group';
import type { ReactNode } from 'react';

type GroupProps<T> = Pick<BaseRadioGroup.Props, 'className' | 'aria-label' | 'aria-labelledby' | 'title'> & {
  value: T | undefined;
  onChange(value: T): void;
  children: ReactNode;
};

/** A group of `Radio`s holding `value` (none checked while it matches none). */
export function RadioGroup<T>({ value, onChange, ...rest }: GroupProps<T>) {
  // Null, not undefined, for no value: the group stays controlled when the value matches none.
  return <BaseRadioGroup {...rest} value={value ?? null} onValueChange={(v) => { if (v != null) onChange(v as T); }} />;
}

/** One choice of a `RadioGroup`, named by its content (or `aria-label`). */
export function Radio<T>({ value, ...rest }: Pick<BaseRadio.Root.Props, 'className' | 'title' | 'aria-label' | 'children'> & { value: T }) {
  return <BaseRadio.Root {...rest} value={value} nativeButton render={<button type="button" />} />;
}
