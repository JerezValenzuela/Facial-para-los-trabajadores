"use client";

/** Interruptor moderno y accesible (44 px de alto táctil). */
export function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="jc-switch"
    >
      <span className="jc-switch-track" aria-hidden>
        <span className="jc-switch-thumb" />
      </span>
      <span className="jc-switch-text" aria-hidden>
        {checked ? "Activado" : "Desactivado"}
      </span>
    </button>
  );
}
