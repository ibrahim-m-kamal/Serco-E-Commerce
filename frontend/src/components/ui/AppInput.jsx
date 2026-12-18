import { forwardRef, useState } from "react";
import Form from "react-bootstrap/Form";
import { FiEye, FiEyeOff } from "react-icons/fi";

import { FormField, useFieldDescriptionIds } from "./FormField.jsx";

export const AppInput = forwardRef(function AppInput(
  {
    id,
    label,
    error,
    helpText,
    required = false,
    requiredTooltipText,
    passwordToggle = false,
    showPasswordLabel = "Show password",
    hidePasswordLabel = "Hide password",
    type = "text",
    className = "",
    ...rest
  },
  ref
) {
  const [passwordVisible, setPasswordVisible] = useState(false);

  const isPasswordToggleEnabled = Boolean(passwordToggle && type === "password");
  const resolvedType = isPasswordToggleEnabled && passwordVisible ? "text" : type;

  const { helpId, errorId, describedBy } = useFieldDescriptionIds({
    hasHelp: Boolean(helpText),
    hasError: Boolean(error),
  });

  const inputClasses = [isPasswordToggleEnabled ? "th-input--with-toggle" : "", className]
    .filter(Boolean)
    .join(" ");

  const control = (
    <Form.Control
      ref={ref}
      type={resolvedType}
      isInvalid={Boolean(error)}
      aria-invalid={Boolean(error) || undefined}
      aria-describedby={describedBy}
      required={required}
      className={inputClasses || undefined}
      {...rest}
    />
  );

  return (
    <FormField
      id={id}
      label={label}
      error={error}
      helpText={helpText}
      helpId={helpId}
      errorId={errorId}
      required={required}
      requiredTooltipText={requiredTooltipText}
    >
      {isPasswordToggleEnabled ? (
        <div className="th-password-input-wrap">
          {control}
          <button
            type="button"
            className="th-password-toggle-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setPasswordVisible((prev) => !prev)}
            aria-pressed={passwordVisible}
            data-testid="password-visibility-toggle"
          >
            <span className="visually-hidden">
              {passwordVisible ? hidePasswordLabel : showPasswordLabel}
            </span>
            {passwordVisible ? (
              <FiEyeOff size={17} aria-hidden="true" />
            ) : (
              <FiEye size={17} aria-hidden="true" />
            )}
          </button>
        </div>
      ) : (
        control
      )}
    </FormField>
  );
});
