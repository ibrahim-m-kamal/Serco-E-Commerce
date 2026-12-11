import { forwardRef } from "react";
import Form from "react-bootstrap/Form";

export const AppCheckbox = forwardRef(function AppCheckbox({ id, label, error, ...rest }, ref) {
  return (
    <Form.Check
      ref={ref}
      id={id}
      type="checkbox"
      label={label}
      isInvalid={Boolean(error)}
      feedback={error}
      feedbackType="invalid"
      {...rest}
    />
  );
});

export const AppRadio = forwardRef(function AppRadio({ id, label, ...rest }, ref) {
  return <Form.Check ref={ref} id={id} type="radio" label={label} {...rest} />;
});

export const AppSwitch = forwardRef(function AppSwitch({ id, label, ...rest }, ref) {
  return <Form.Check ref={ref} id={id} type="switch" label={label} {...rest} />;
});
