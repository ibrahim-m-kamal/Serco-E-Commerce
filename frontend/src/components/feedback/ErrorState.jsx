import { AppButton } from "../ui/AppButton.jsx";

export function ErrorState({ title, message, retryLabel = "Retry", onRetry }) {
  return (
    <div className="th-error-state" role="alert">
      <h2 className="h5 text-danger mb-2">{title}</h2>
      {message && <p className="text-muted mb-3">{message}</p>}
      {onRetry && (
        <AppButton variant="outline-primary" onClick={onRetry}>
          {retryLabel}
        </AppButton>
      )}
    </div>
  );
}
