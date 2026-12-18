export function PageHeader({ title, description, breadcrumbs, actions, badge, className = "" }) {
  return (
    <header className={`th-page-header ${className}`.trim()}>
      <div>
        {breadcrumbs ? <div className="mb-1 small text-muted">{breadcrumbs}</div> : null}
        <div className="d-flex flex-wrap align-items-center gap-2">
          <h1 className="th-page-header__title">{title}</h1>
          {badge || null}
        </div>
        {description ? <p className="th-page-header__description">{description}</p> : null}
      </div>
      {actions ? <div className="d-flex flex-wrap align-items-center gap-2">{actions}</div> : null}
    </header>
  );
}
