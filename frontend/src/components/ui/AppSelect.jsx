import { forwardRef } from "react";
import Form from "react-bootstrap/Form";

import { FormField, useFieldDescriptionIds } from "./FormField.jsx";

export const AppSelect = forwardRef(function AppSelect(
  { id, label, error, helpText, required = false, options = [], ...rest },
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
      <Form.Select
        ref={ref}
        isInvalid={Boolean(error)}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={describedBy}
        required={required}
        {...rest}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </Form.Select>
    </FormField>
  );
});
