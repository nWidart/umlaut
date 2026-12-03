import { AutoIcon, MoonIcon, SunIcon } from './icons';
import { setThemeSetting, useTheme, type ThemeSetting } from './theme';

const OPTIONS: [ThemeSetting, string, () => React.JSX.Element][] = [
  ['light', 'Light', SunIcon],
  ['dark', 'Dark', MoonIcon],
  ['system', 'Auto', AutoIcon],
];

/** Light / Dark / Auto (follow the system). */
export function ThemeToggle() {
  const { setting } = useTheme();
  return (
    <div className="theme-toggle" role="group" aria-label="Theme">
      {OPTIONS.map(([value, label, Icon]) => (
        <button
          key={value}
          type="button"
          className="opt"
          aria-pressed={setting === value}
          aria-label={label}
          title={value === 'system' ? 'Auto: follow the system' : `${label} theme`}
          onClick={() => setThemeSetting(value)}
        >
          <Icon />
        </button>
      ))}
    </div>
  );
}
