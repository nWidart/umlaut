import type { ComponentProps } from 'react';

// Every text field in the app holds diagram text, never credentials, so tell
// password managers to leave them alone. Without this, 1Password puts its
// autofill button on every field. Use these instead of a bare <input> or
// <textarea> for any field the user types text into.

export function TextInput(props: ComponentProps<'input'>) {
  return <input data-1p-ignore {...props} />;
}

export function TextArea(props: ComponentProps<'textarea'>) {
  return <textarea data-1p-ignore {...props} />;
}
