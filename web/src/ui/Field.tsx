// Fields on Base UI: a control with the reason its value is refused under it. `FieldControl`
// (rendering a `TextInput` or `TextArea`) gets `aria-invalid` and `aria-describedby` pointing at
// the reason, which is announced as it shows.
import { Field as BaseField } from '@base-ui/react/field';
import type { ReactNode } from 'react';

/** The control in `children` and, when there is one, `error` under it (`errorClass` styles it).
 *  Its wrapper takes no layout: the control and the reason are laid out by what holds them. */
export function Field({ error, errorClass = 'field-error', children }: { error: ReactNode; errorClass?: string; children: ReactNode }) {
  return (
    <BaseField.Root className="field-root" invalid={!!error}>
      {children}
      {error && <BaseField.Error match className={errorClass} role="alert">{error}</BaseField.Error>}
    </BaseField.Root>
  );
}

/** The control of a `Field`: `render` it as a `TextInput` or `TextArea`. */
export const FieldControl = BaseField.Control;
