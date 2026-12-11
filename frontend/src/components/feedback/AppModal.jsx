import Modal from "react-bootstrap/Modal";

export function AppModal({ show, onHide, title, footer, size, children }) {
  return (
    <Modal show={show} onHide={onHide} size={size} centered>
      {title && (
        <Modal.Header closeButton>
          <Modal.Title className="h5">{title}</Modal.Title>
        </Modal.Header>
      )}
      <Modal.Body>{children}</Modal.Body>
      {footer && <Modal.Footer>{footer}</Modal.Footer>}
    </Modal>
  );
}
