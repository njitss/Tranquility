import { AlertCircle, Icon, Input } from "@tranquility/design-system";

export interface ThemeRoleRow<Role extends string> {
  key: Role;
  label: string;
  description: string;
}

export interface ThemeRoleColorListProps<Role extends string> {
  prefix: "app" | "reader";
  rows: readonly ThemeRoleRow<Role>[];
  hexDrafts: Record<Role, string>;
  hexErrors: Partial<Record<Role, string>>;
  contrastWarnings: Partial<Record<Role, readonly string[]>>;
  resolvedColors: Record<Role, string>;
  hexErrorPrefix: string;
  onRoleColorChange: (role: Role, value: string) => void;
  onPickerColorChange: (role: Role, value: string) => void;
}

export function ThemeRoleColorList<Role extends string>({
  prefix,
  rows,
  hexDrafts,
  hexErrors,
  contrastWarnings,
  resolvedColors,
  hexErrorPrefix,
  onRoleColorChange,
  onPickerColorChange,
}: ThemeRoleColorListProps<Role>) {
  return (
    <div className="rounded-default bg-surface-container-low/70 border border-outline-variant/60 divide-y divide-outline-variant/50 px-3">
      {rows.map((role) => {
        const roleWarnings = contrastWarnings[role.key] ?? [];
        const descriptionId = `${hexErrorPrefix}-desc-${role.key}`;
        const errorId = `${hexErrorPrefix}-error-${role.key}`;
        const hexError = hexErrors[role.key];
        return (
          <div
            key={role.key}
            data-testid={`${prefix}-role-${role.key}`}
            className="py-2 flex flex-col gap-1"
            title={role.description}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-label text-label-md font-medium text-on-surface">
                  {role.label}
                </span>
                <span id={descriptionId} className="sr-only">
                  {role.description}
                </span>
                {roleWarnings.length > 0 ? (
                  <output
                    aria-live="polite"
                    title={roleWarnings.join(" ")}
                    data-testid={`${prefix}-theme-warning-${role.key}`}
                    className="inline-flex items-center text-status-warn cursor-help"
                  >
                    <Icon icon={AlertCircle} size="xs" />
                    <span className="sr-only">{roleWarnings.join(" ")}</span>
                  </output>
                ) : null}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Input
                  type="text"
                  value={hexDrafts[role.key]}
                  aria-label={`${role.label} hex color`}
                  aria-invalid={hexError ? true : undefined}
                  aria-describedby={hexError ? `${descriptionId} ${errorId}` : descriptionId}
                  onChange={(event) => onRoleColorChange(role.key, event.target.value)}
                  className="w-16 border-0 bg-transparent p-0 text-right font-mono text-mono-sm uppercase text-on-surface-variant focus:text-on-surface"
                />
                <label
                  htmlFor={`${prefix}-theme-color-picker-${role.key}`}
                  className="relative w-5 h-5 rounded-full border border-outline-variant/80 shadow-control cursor-pointer overflow-hidden shrink-0 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary"
                  style={{ backgroundColor: resolvedColors[role.key] }}
                >
                  <Input
                    id={`${prefix}-theme-color-picker-${role.key}`}
                    type="color"
                    value={resolvedColors[role.key].toLowerCase()}
                    aria-label={`${role.label} color picker`}
                    onChange={(event) => onPickerColorChange(role.key, event.target.value)}
                    className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                  />
                </label>
              </div>
            </div>
            {hexError ? (
              <p id={errorId} role="alert" className="m-0 font-ui text-label-md text-error">
                {hexError}
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
