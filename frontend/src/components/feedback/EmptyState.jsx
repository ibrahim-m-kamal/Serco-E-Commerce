export function EmptyState({ title, description, action }) {
  return (
    <div className="th-empty-state" role="status">
      <h2 className="h5 mb-2">{title}</h2>
      {description && <p className="text-muted mb-3">{description}</p>}
      {action && <div>{action}</div>}
    </div>
  );
}
