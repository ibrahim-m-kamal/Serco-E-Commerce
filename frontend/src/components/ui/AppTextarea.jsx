import { forwardRef } from "react";
import Form from "react-bootstrap/Form";

import { FormField, useFieldDescriptionIds } from "./FormField.jsx";

export const AppTextarea = forwardRef(function AppTextarea(
  { id, label, error, helpText, required = false, rows = 3, ...rest },
  ref
) {
  const { helpId, errorId, describedBy } = useFieldDescriptionIds({
    hasHelp: Boolean(helpText),
    hasError: Boolean(error),
  });

  return (
    <FormField
      id={id}
      label={label}
      error={error}
      helpText={helpText}
      helpId={helpId}
      errorId={errorId}
      required={required}
    >
      <Form.Control
        ref={ref}
        as="textarea"
        rows={rows}
        isInvalid={Boolean(error)}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={describedBy}
        required={required}
        {...rest}
      />
    </FormField>
  );
});
