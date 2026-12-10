import { useEffect, useId } from 'react';

let polyfillLoaded = false;

function ensureSwitchPolyfill(): void {
  if (polyfillLoaded || typeof window === 'undefined') return;
  polyfillLoaded = true;
  if (!('switch' in HTMLInputElement.prototype)) {
    void import('input-switch-polyfill');
  }
}

export interface SwitchControlProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

export function SwitchControl({
  label,
  checked,
  onChange,
  disabled = false,
}: SwitchControlProps) {
  const id = useId();

  useEffect(() => {
    ensureSwitchPolyfill();
  }, []);

  return (
    <div className="switch-field">
      <label htmlFor={id} className="switch-label">
        {label}
      </label>
      <input
        id={id}
        type="checkbox"
        className="native-switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        {...({ switch: '' } as Record<string, string>)}
      />
    </div>
  );
}
