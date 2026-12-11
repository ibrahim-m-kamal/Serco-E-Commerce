import Button from "react-bootstrap/Button";

export function IconButton({
  icon,
  label,
  variant = "outline-secondary",
  size = "sm",
  type = "button",
  ...rest
}) {
  return (
    <Button type={type} variant={variant} size={size} aria-label={label} title={label} {...rest}>
      {icon}
    </Button>
  );
}
