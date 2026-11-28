// Interrupteur avec libellé et description (Paramètres, Accès des familles).
export function Toggle({ checked, onChange, label, description }: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  description?: string;
}) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '12px 16px', background: 'var(--paper-2)',
      border: '1px solid var(--rule)', borderRadius: 'var(--r-md)',
    }}>
      <div>
        <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--ink)' }}>{label}</div>
        {description && <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 2 }}>{description}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-label={label}
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        style={{
          width: 44, height: 24, borderRadius: 12, padding: 0, border: 'none',
          background: checked ? 'var(--terra)' : 'var(--rule-2)',
          cursor: 'pointer', position: 'relative',
          transition: 'background 0.18s', flexShrink: 0,
        }}
      >
        <span style={{
          position: 'absolute', top: 3, width: 18, height: 18,
          insetInlineStart: checked ? 22 : 3, borderRadius: 9, background: 'var(--card)',
          transition: 'inset-inline-start 0.18s', boxShadow: '0 1px 4px rgba(0,0,0,0.18)',
          display: 'block',
        }} />
      </button>
    </div>
  );
}
