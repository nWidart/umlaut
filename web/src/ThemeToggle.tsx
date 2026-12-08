import { AutoIcon, MoonIcon, SunIcon } from './icons';
import { setThemeSetting, useTheme, type ThemeSetting } from './theme';
import type { MenuItem } from './ui/Menu';
import { Toggle, ToggleGroup } from './ui/ToggleGroup';
import { Tip } from './ui/Tooltip';

const OPTIONS: [ThemeSetting, string, () => React.JSX.Element][] = [
  ['light', 'Light', SunIcon],
  ['dark', 'Dark', MoonIcon],
  ['system', 'Auto', AutoIcon],
];

/** Light / Dark / Auto (follow the system). */
export function ThemeToggle() {
  const { setting } = useTheme();
  return (
    <ToggleGroup className="theme-toggle" aria-label="Theme" value={setting} onChange={setThemeSetting}>
      {OPTIONS.map(([value, label, Icon]) => (
        <Tip key={value} label={value === 'system' ? 'Auto: follow the system' : `${label} theme`}>
          <Toggle value={value} className="opt" aria-label={label}>
            <Icon />
          </Toggle>
        </Tip>
      ))}
    </ToggleGroup>
  );
}

/** The same choice as menu items (a compact toolbar's More menu). */
export const themeMenu = (setting: ThemeSetting): MenuItem[] =>
  OPTIONS.map(([value, label]) => ({ label, checked: setting === value, action: () => setThemeSetting(value) }));
