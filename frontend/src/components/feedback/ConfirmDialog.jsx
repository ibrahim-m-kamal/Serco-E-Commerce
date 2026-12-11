import { AppButton } from "../ui/AppButton.jsx";
import { AppModal } from "./AppModal.jsx";

export function ConfirmDialog({
  show,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  confirmVariant = "danger",
  loading = false,
  onConfirm,
  onCancel,
}) {
  return (
    <AppModal
      show={show}
      onHide={onCancel}
      title={title}
      footer={
        <>
          <AppButton variant="outline-secondary" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </AppButton>
          <AppButton variant={confirmVariant} onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </AppButton>
        </>
      }
    >
      <p className="mb-0">{message}</p>
    </AppModal>
  );
}
