import Button from "react-bootstrap/Button";
import Spinner from "react-bootstrap/Spinner";

export function AppButton({
  children,
  variant = "primary",
  size,
  loading = false,
  disabled = false,
  type = "button",
  icon = null,
  loadingLabel,
  className = "",
  onClick,
  ...rest
}) {
  const isDisabled = Boolean(disabled || loading);

  return (
    <Button
      type={type}
      variant={variant}
      size={size}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={`th-app-btn${loading ? " is-loading" : ""}${className ? ` ${className}` : ""}`}
      onClick={isDisabled ? undefined : onClick}
      {...rest}
    >
      <span className="th-app-btn__content">
        {icon && (
          <span className="th-app-btn__icon" aria-hidden="true">
            {icon}
          </span>
        )}
        {children}
      </span>
      {loading && (
        <span
          className="th-app-btn__spinner"
          role="status"
          aria-label={loadingLabel || undefined}
          data-testid="app-button-spinner"
        >
          <Spinner as="span" animation="border" size="sm" aria-hidden="true" />
        </span>
      )}
    </Button>
  );
}
