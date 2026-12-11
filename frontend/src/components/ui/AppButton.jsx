import Button from "react-bootstrap/Button";
import Spinner from "react-bootstrap/Spinner";

export function AppButton({
  children,
  variant = "primary",
  size,
  loading = false,
  disabled = false,
  type = "button",
  ...rest
}) {
  return (
    <Button type={type} variant={variant} size={size} disabled={disabled || loading} {...rest}>
      {loading && (
        <Spinner
          as="span"
          animation="border"
          size="sm"
          role="status"
          aria-hidden="true"
          className="th-inline-gap"
        />
      )}
      {children}
    </Button>
  );
}
