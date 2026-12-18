import { FiMoon, FiSun } from "react-icons/fi";

const DEFAULT_LABELS = {
  group: "Color Theme",
  light: "Light",
  dark: "Dark",
};

const OPTIONS = [
  { value: "light", Icon: FiSun },
  { value: "dark", Icon: FiMoon },
];

export function ThemeSwitcher({
  preference = "system",
  resolvedTheme = "light",
  onChange,
  labels = DEFAULT_LABELS,
  className = "",
  testId = "theme-switcher",
}) {
  const merged = { ...DEFAULT_LABELS, ...labels };
  const effective = preference === "light" || preference === "dark" ? preference : resolvedTheme;

  return (
    <div
      className={`th-theme-switcher ${className}`.trim()}
      role="group"
      aria-label={merged.group}
      data-testid={testId}
    >
      {OPTIONS.map(({ value, Icon }) => {
        const active = effective === value;
        return (
          <button
            key={value}
            type="button"
            className={`th-theme-switcher__btn ${active ? "is-active" : ""}`}
            aria-pressed={active}
            aria-label={merged[value]}
            title={merged[value]}
            onClick={() => onChange?.(value)}
            data-testid={`${testId}-${value}`}
          >
            <Icon size={15} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
