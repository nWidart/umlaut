// Check boxes and switches on Base UI, named by the `<label>` around them. Styled by
// `data-checked` and `data-disabled`.
import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox';
import { Switch as BaseSwitch } from '@base-ui/react/switch';
import { CheckIcon } from '../icons';

interface Props {
  checked: boolean;
  disabled?: boolean;
  onChange(checked: boolean): void;
}

export function Checkbox({ onChange, ...rest }: Props) {
  return (
    <BaseCheckbox.Root className="ui-checkbox" {...rest} onCheckedChange={onChange}>
      <BaseCheckbox.Indicator><CheckIcon size={12} /></BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  );
}

export function Switch({ onChange, ...rest }: Props) {
  return (
    <BaseSwitch.Root className="ui-switch" {...rest} onCheckedChange={onChange}>
      <BaseSwitch.Thumb className="ui-switch-thumb" />
    </BaseSwitch.Root>
  );
}
