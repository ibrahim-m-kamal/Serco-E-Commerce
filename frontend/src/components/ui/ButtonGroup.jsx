import BsButtonGroup from "react-bootstrap/ButtonGroup";

export function ButtonGroup({ children, ariaLabel = "Action group", ...rest }) {
  return (
    <BsButtonGroup role="group" aria-label={ariaLabel} {...rest}>
      {children}
    </BsButtonGroup>
  );
}
