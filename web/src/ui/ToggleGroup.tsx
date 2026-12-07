// Toggle groups on Base UI: buttons (`aria-pressed`) of which one at most is pressed; arrow keys
// move the focus along the group, which is one tab stop. Styled by `aria-pressed`.
import { Toggle as BaseToggle } from '@base-ui/react/toggle';
import { ToggleGroup as BaseToggleGroup } from '@base-ui/react/toggle-group';

type GroupProps<T extends string> = Omit<BaseToggleGroup.Props, 'value' | 'defaultValue' | 'onValueChange' | 'onChange' | 'multiple'> & {
  /** The pressed toggle's value, if one is. */
  value: T | null;
  /** A toggle was pressed (pressing the pressed one changes nothing). */
  onChange(value: T): void;
};

export function ToggleGroup<T extends string>({ value, onChange, ...rest }: GroupProps<T>) {
  return <BaseToggleGroup {...rest} value={value === null ? [] : [value]} onValueChange={([v]) => { if (v) onChange(v as T); }} />;
}

/** One button of a `ToggleGroup`, identified by `value`. */
export const Toggle = BaseToggle;
