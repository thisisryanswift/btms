interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label: string;
  id?: string;
}

export function ToggleSwitch({ checked, onChange, disabled = false, label, id }: ToggleSwitchProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 dark:focus:ring-offset-gray-900 disabled:opacity-50 disabled:cursor-not-allowed ${
        checked ? 'bg-blue-600' : 'bg-gray-300 dark:bg-gray-600'
      }`}
    >
      <span
        aria-hidden="true"
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
  );
}

interface ToggleRowProps extends Pick<ToggleSwitchProps, 'label' | 'checked' | 'onChange'> {
  description: string;
  /** Draw a line above, to separate it from the row before */
  divider?: boolean;
}

/** Setting with a title and description on the left and its switch on the right */
export function ToggleRow({ description, divider = false, ...toggle }: ToggleRowProps) {
  return (
    <div
      className={`flex items-center justify-between gap-4 ${
        divider ? 'border-t border-gray-100 pt-4 dark:border-gray-700' : ''
      }`}
    >
      <div>
        <p className="text-sm font-medium text-gray-700 dark:text-gray-300">{toggle.label}</p>
        <p className="text-xs text-gray-500 dark:text-gray-400">{description}</p>
      </div>
      <ToggleSwitch {...toggle} />
    </div>
  );
}
