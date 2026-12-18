export function StatCard({
  label,
  value,
  icon,
  description,
  accent = false,
  className = "",
  testId,
}) {
  return (
    <div
      className={`th-stat-card ${accent ? "th-stat-card--accent" : ""} ${className}`.trim()}
      data-testid={testId}
    >
      <div className="d-flex align-items-center justify-content-between gap-2">
        <div className="th-stat-card__label">{label}</div>
        {icon ? <span aria-hidden="true">{icon}</span> : null}
      </div>
      <div className="th-stat-card__value">{value}</div>
      {description ? <div className="small text-muted mt-1">{description}</div> : null}
    </div>
  );
}
