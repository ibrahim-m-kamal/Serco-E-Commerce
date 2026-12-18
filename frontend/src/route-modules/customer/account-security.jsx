import { useCallback, useEffect, useState } from "react";
import { Alert } from "react-bootstrap";
import { useNavigate } from "react-router";

import { RequireAuth } from "../../app/RequireAuth.jsx";
import { ConfirmDialog } from "../../components/feedback/ConfirmDialog.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { PasswordRequirementsChecklist } from "../../components/ui/PasswordRequirementsChecklist.jsx";
import { useAuth } from "../../contexts/AuthContext.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  changePassword,
  closeCustomerAccount,
  listActiveSessions,
  requestEmailChange,
  revokeSessionById,
} from "../../services/authService.js";
import { formatDateTime } from "../../utils/dates.js";
import { notify } from "../../utils/notify.js";
import { buildPageMeta } from "../../utils/seo.js";

export function meta({ params }) {
  return buildPageMeta({ title: "Account Security", locale: params.lang || "ar", noindex: true });
}

function AccountSecurityContent({ onAccountClosed }) {
  const { locale, t } = useLocale();
  const { role, mustChangePassword, clearAuthState, logoutAll } = useAuth();
  const navigate = useNavigate();

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [pwError, setPwError] = useState(null);
  const [pwLoading, setPwLoading] = useState(false);

  const [newEmail, setNewEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [emailMsg, setEmailMsg] = useState(null);
  const [emailError, setEmailError] = useState(null);
  const [emailLoading, setEmailLoading] = useState(false);

  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(!mustChangePassword);
  const [sessionsError, setSessionsError] = useState(null);
  const [revokingId, setRevokingId] = useState(null);
  const [revokeError, setRevokeError] = useState(null);

  const [closePassword, setClosePassword] = useState("");
  const [closeError, setCloseError] = useState(null);
  const [closeLoading, setCloseLoading] = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true);
    setSessionsError(null);
    try {
      const data = await listActiveSessions();
      const list = Array.isArray(data) ? data : Array.isArray(data?.results) ? data.results : [];
      setSessions(list);
    } catch (err) {
      setSessionsError(err?.message || t("auth.sessionsLoadError"));
    } finally {
      setSessionsLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (mustChangePassword) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const data = await listActiveSessions();
        if (cancelled) return;
        const list = Array.isArray(data) ? data : Array.isArray(data?.results) ? data.results : [];
        setSessions(list);
        setSessionsError(null);
      } catch (err) {
        if (cancelled) return;
        setSessionsError(err?.message || t("auth.sessionsLoadError"));
      } finally {
        if (!cancelled) {
          setSessionsLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mustChangePassword, t]);

  async function handleChangePassword(e) {
    e.preventDefault();
    if (pwLoading) return;
    setPwError(null);
    setPwLoading(true);
    try {
      await changePassword({ current_password: currentPassword, new_password: newPassword });
      // Backend revokes all sessions & increments token_version: clear auth and require fresh sign-in.
      clearAuthState();
      notify.success(t("auth.passwordChangedRelogin"));
      navigate(`/${locale}/signin`, { replace: true });
    } catch (err) {
      setPwError(err.message);
    } finally {
      setPwLoading(false);
    }
  }

  async function handleRequestEmailChange(e) {
    e.preventDefault();
    if (emailLoading) return;
    setEmailError(null);
    setEmailMsg(null);
    setEmailLoading(true);
    try {
      await requestEmailChange({ new_email: newEmail, current_password: emailPassword });
      setEmailMsg(t("auth.emailChangeSent"));
      setNewEmail("");
      setEmailPassword("");
    } catch (err) {
      setEmailError(err.message);
    } finally {
      setEmailLoading(false);
    }
  }

  async function handleRevoke(sessionId) {
    if (revokingId !== null) return;
    setRevokeError(null);
    setRevokingId(sessionId);
    try {
      await revokeSessionById(sessionId);
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    } catch (err) {
      setRevokeError(err?.message || t("auth.revokeError"));
    } finally {
      setRevokingId(null);
    }
  }

  async function handleLogoutAll() {
    await logoutAll();
    navigate(`/${locale}/signin`, { replace: true });
  }

  function handleOpenCloseConfirm(e) {
    e.preventDefault();
    if (closeLoading) return;
    setCloseError(null);
    setShowCloseConfirm(true);
  }

  async function handleConfirmCloseAccount() {
    if (closeLoading) return;
    setShowCloseConfirm(false);
    setCloseError(null);
    setCloseLoading(true);
    try {
      await closeCustomerAccount({ current_password: closePassword });
      onAccountClosed();
      clearAuthState();
    } catch (err) {
      setCloseError(err);
    } finally {
      setCloseLoading(false);
    }
  }

  return (
    <section className="th-security-shell" data-testid="account-security-page">
      <h1 className="h3 mb-3">{t("auth.securityTitle")}</h1>

      {mustChangePassword && (
        <Alert variant="warning" role="alert" className="mb-3">
          {t("auth.mustChangePasswordBanner")}
        </Alert>
      )}

      <div className="th-security-card" data-testid="account-security-card">
        <div className="th-security-section">
          <h2 className="h5 mb-3">{t("auth.changePasswordBtn")}</h2>
          {pwError && (
            <Alert variant="danger" role="alert">
              {pwError}
            </Alert>
          )}
          <form onSubmit={handleChangePassword} noValidate>
            <AppInput
              id="sec-cur-pw"
              type="password"
              label={t("auth.currentPassword")}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              disabled={pwLoading}
              passwordToggle
              showPasswordLabel={t("auth.showPassword")}
              hidePasswordLabel={t("auth.hidePassword")}
              required
            />
            <AppInput
              id="sec-new-pw"
              type="password"
              label={t("auth.newPassword")}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              disabled={pwLoading}
              passwordToggle
              showPasswordLabel={t("auth.showPassword")}
              hidePasswordLabel={t("auth.hidePassword")}
              required
            />
            <PasswordRequirementsChecklist
              password={newPassword}
              labels={{
                minLength: t("auth.passwordRequirements.minLength"),
                lowercase: t("auth.passwordRequirements.lowercase"),
                uppercase: t("auth.passwordRequirements.uppercase"),
                number: t("auth.passwordRequirements.number"),
                special: t("auth.passwordRequirements.special"),
              }}
            />
            <AppButton
              type="submit"
              loading={pwLoading}
              disabled={pwLoading || !currentPassword || !newPassword}
            >
              {t("auth.changePasswordBtn")}
            </AppButton>
          </form>
        </div>

        {!mustChangePassword && (
          <>
            <div className="th-security-section">
              <h2 className="h5 mb-3">{t("auth.requestEmailChangeBtn")}</h2>
              {emailMsg && (
                <Alert variant="success" role="status">
                  {emailMsg}
                </Alert>
              )}
              {emailError && (
                <Alert variant="danger" role="alert">
                  {emailError}
                </Alert>
              )}
              <form onSubmit={handleRequestEmailChange} noValidate>
                <AppInput
                  id="sec-new-email"
                  type="email"
                  label={t("auth.newEmail")}
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  disabled={emailLoading}
                  required
                />
                <AppInput
                  id="sec-email-pw"
                  type="password"
                  label={t("auth.currentPassword")}
                  value={emailPassword}
                  onChange={(e) => setEmailPassword(e.target.value)}
                  disabled={emailLoading}
                  required
                />
                <AppButton
                  type="submit"
                  loading={emailLoading}
                  disabled={emailLoading || !newEmail.trim() || !emailPassword}
                >
                  {t("auth.requestEmailChangeBtn")}
                </AppButton>
              </form>
            </div>

            <div className="th-security-section" data-testid="active-sessions-section">
              <div className="d-flex justify-content-between align-items-center mb-3">
                <h2 className="h5 mb-0">{t("auth.sessionsTitle")}</h2>
                <AppButton variant="outline-secondary" size="sm" onClick={handleLogoutAll}>
                  {t("auth.logoutAllBtn")}
                </AppButton>
              </div>
              {sessionsError && (
                <Alert
                  variant="danger"
                  role="alert"
                  className="d-flex justify-content-between align-items-center"
                >
                  <span>{sessionsError}</span>
                  <AppButton variant="outline-danger" size="sm" onClick={loadSessions}>
                    {t("common.retry")}
                  </AppButton>
                </Alert>
              )}
              {revokeError && (
                <Alert variant="danger" role="alert">
                  {revokeError}
                </Alert>
              )}
              {sessionsLoading ? (
                <TableSkeleton rows={3} cols={3} />
              ) : !sessionsError && sessions.length === 0 ? (
                <p className="text-muted mb-0">{t("common.empty")}</p>
              ) : (
                <ul className="list-group">
                  {sessions.map((s) => (
                    <li
                      key={s.id}
                      className="list-group-item d-flex justify-content-between align-items-center"
                    >
                      <div>
                        <div className="fw-medium">
                          {s.device_label || `Session #${s.id}`}{" "}
                          {s.is_current && (
                            <span className="badge bg-primary">{t("auth.currentDevice")}</span>
                          )}
                        </div>
                        <small className="text-muted">
                          {formatDateTime(s.last_used_at, { locale })}
                        </small>
                      </div>
                      {!s.is_current && (
                        <AppButton
                          variant="outline-secondary"
                          size="sm"
                          loading={revokingId === s.id}
                          disabled={revokingId !== null}
                          onClick={() => handleRevoke(s.id)}
                        >
                          {t("auth.revokeSession")}
                        </AppButton>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {role === "CUSTOMER" && (
              <div className="th-security-section" data-testid="close-account-section">
                <h2 className="h5 mb-3">{t("auth.closeAccountTitle")}</h2>
                {closeError && (
                  <Alert variant="danger" role="alert">
                    <div>{closeError.message}</div>
                    {closeError.code === "OBLIGATIONS_PENDING" && closeError.details && (
                      <pre className="small mb-0 mt-2">
                        {JSON.stringify(closeError.details, null, 2)}
                      </pre>
                    )}
                  </Alert>
                )}
                <form onSubmit={handleOpenCloseConfirm} noValidate>
                  <AppInput
                    id="sec-close-pw"
                    type="password"
                    label={t("auth.currentPassword")}
                    value={closePassword}
                    onChange={(e) => setClosePassword(e.target.value)}
                    disabled={closeLoading}
                    required
                  />
                  <AppButton
                    type="submit"
                    variant="outline-secondary"
                    loading={closeLoading}
                    disabled={closeLoading || !closePassword.trim()}
                    data-testid="close-account-submit"
                  >
                    {t("auth.closeAccountBtn")}
                  </AppButton>
                </form>
                <ConfirmDialog
                  show={showCloseConfirm}
                  title={t("auth.closeConfirmTitle")}
                  message={t("auth.closeConfirmMessage")}
                  confirmLabel={t("auth.closeAccountBtn")}
                  cancelLabel={t("common.cancel")}
                  confirmVariant="danger"
                  onCancel={() => setShowCloseConfirm(false)}
                  onConfirm={handleConfirmCloseAccount}
                />
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export default function AccountSecurityRoute() {
  const { locale } = useLocale();
  const [postCloseRedirect, setPostCloseRedirect] = useState(null);

  return (
    <RequireAuth allowMustChangePassword unauthenticatedRedirect={postCloseRedirect}>
      <AccountSecurityContent onAccountClosed={() => setPostCloseRedirect(`/${locale}/`)} />
    </RequireAuth>
  );
}
