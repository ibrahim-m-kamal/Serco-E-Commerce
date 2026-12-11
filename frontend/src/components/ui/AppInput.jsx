import { forwardRef } from "react";
import Form from "react-bootstrap/Form";

import { FormField, useFieldDescriptionIds } from "./FormField.jsx";

export const AppInput = forwardRef(function AppInput(
  { id, label, error, helpText, required = false, type = "text", ...rest },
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
        type={type}
        isInvalid={Boolean(error)}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={describedBy}
        required={required}
        {...rest}
      />
    </FormField>
  );
});
