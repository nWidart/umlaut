// Selects on Base UI, for kinds: each option shows its icon, in the list and on the button. Plain
// lists of names (targets, packages, folders) stay native `<select>`s, which use the system's
// picker.
import { Select as BaseSelect } from '@base-ui/react/select';
import type { ReactNode } from 'react';
import { CheckIcon, Chevron } from '../icons';
import { KEEP_EVENTS, popupRoot } from './popups';
import { Tip } from './Tooltip';

export interface SelectOption<T> {
  value: T;
  label: string;
  icon?: ReactNode;
}

interface Props<T> {
  value: T;
  options: readonly SelectOption<T>[];
  onChange(value: T): void;
  /** For a `<label htmlFor>`. */
  id?: string;
  /** The button's name, when no label names it. */
  'aria-label'?: string;
  /** Marks the button for whoever looks it up (the inspector focuses `data-inspect="kind"`). */
  'data-inspect'?: string;
  /** Adds to `ui-select`, on the button. */
  className?: string;
  /** The button shows only the current option's icon, leaving the row to the field beside it: its
   *  name and tooltip are `iconOnly`, followed by the current option. */
  iconOnly?: string;
}

/** A value picked from `options`; picking the current one changes nothing. */
export function Select<T>({ value, options, onChange, className, iconOnly, 'aria-label': label, ...attrs }: Props<T>) {
  const current = options.find((o) => o.value === value);
  const name = iconOnly ? `${iconOnly}: ${current?.label}` : label;
  return (
    <BaseSelect.Root value={value} items={options} modal={false} onValueChange={(v) => { if (v !== value) onChange(v as T); }}>
      {/* The trigger renders the tooltip, not the reverse, as menu buttons do: a tooltip around
          the trigger breaks the keys of submenus opened elsewhere. A function, as an element's own
          `children` (the button) would replace the trigger's. */}
      <BaseSelect.Trigger
        {...attrs}
        className={['ui-select', iconOnly && 'icon-only', className].filter(Boolean).join(' ')}
        aria-label={name}
        render={iconOnly ? (props) => <Tip label={name} side="top"><button type="button" {...props} /></Tip> : undefined}
      >
        {current?.icon}
        {!iconOnly && <BaseSelect.Value className="ui-select-value" />}
        <Chevron open />
      </BaseSelect.Trigger>
      <BaseSelect.Portal container={popupRoot()}>
        <BaseSelect.Positioner className="ui-positioner" alignItemWithTrigger={false} align="start" sideOffset={4} collisionPadding={4} {...KEEP_EVENTS}>
          <BaseSelect.Popup className="ctx-menu ui-select-popup">
            <BaseSelect.List>
              {options.map((o) => (
                <BaseSelect.Item key={String(o.value)} value={o.value} label={o.label} className="ctx-item">
                  <span className="ctx-check"><BaseSelect.ItemIndicator><CheckIcon size={12} /></BaseSelect.ItemIndicator></span>
                  {o.icon}
                  <BaseSelect.ItemText className="ctx-label">{o.label}</BaseSelect.ItemText>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
