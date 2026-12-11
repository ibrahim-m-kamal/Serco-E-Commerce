import { useId } from "react";
import Form from "react-bootstrap/Form";

export function useFieldDescriptionIds({ hasHelp = false, hasError = false } = {}) {
  const uid = useId();
  const helpId = hasHelp && !hasError ? `${uid}-help` : undefined;
  const errorId = hasError ? `${uid}-error` : undefined;
  const ids = [helpId, errorId].filter(Boolean);
  return {
    helpId,
    errorId,
    describedBy: ids.length > 0 ? ids.join(" ") : undefined,
  };
}

export function FormField({
  id,
  label,
  error,
  helpText,
  helpId,
  errorId,
  required = false,
  children,
}) {
  return (
    <Form.Group className="mb-3" controlId={id}>
      {label && (
        <Form.Label className="th-field-label">
          {label}
          {required && (
            <span className="text-danger ms-1" aria-hidden="true">
              *
            </span>
          )}
        </Form.Label>
      )}
      {children}
      {helpText && !error && (
        <Form.Text id={helpId} className="text-muted d-block">
          {helpText}
        </Form.Text>
      )}
      {error && (
        <Form.Control.Feedback id={errorId} type="invalid" className="d-block" role="alert">
          {error}
        </Form.Control.Feedback>
      )}
    </Form.Group>
  );
}
