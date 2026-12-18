export function FilterBar({ children, actions, onSubmit, className = "", testId }) {
  const content = (
    <div className="d-flex flex-column gap-3">
      <div className="row g-3 align-items-end">{children}</div>
      {actions ? <div className="d-flex flex-wrap justify-content-end gap-2">{actions}</div> : null}
    </div>
  );

  if (onSubmit) {
    return (
      <form
        className={`th-filter-bar ${className}`.trim()}
        onSubmit={onSubmit}
        noValidate
        data-testid={testId}
      >
        {content}
      </form>
    );
  }

  return (
    <div className={`th-filter-bar ${className}`.trim()} data-testid={testId}>
      {content}
    </div>
  );
}
