import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert, Badge } from "react-bootstrap";
import { useSearchParams } from "react-router";

import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { AppModal } from "../../components/feedback/AppModal.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { AppTextarea } from "../../components/ui/AppTextarea.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminAccountsQueryKeys,
  ALLOWED_ADMIN_ACCOUNT_STATUSES,
  createAdminInvitation,
  fetchAdminAccounts,
  invalidateAdminAccountsCache,
  resendAdminInvitation,
  triggerAdminPasswordReset,
  updateAdminAccountStatus,
} from "../../services/adminAccountsService.js";
import {
  adminPermissionsQueryKeys,
  fetchAdminPermissions,
  invalidateAdminPermissionsCache,
  submitAdminPermissionsWithConcurrencyHandling,
} from "../../services/adminPermissionsService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

const DEFAULT_GRANTABLE_PERMISSIONS = Object.freeze([
  "catalog.manage",
  "customers.business.review",
  "customers.deactivate",
  "customers.legal.review",
  "customers.read",
  "dashboard.read",
  "inventory.adjust",
  "inventory.read",
  "invoices.read",
  "orders.manage",
  "quotations.manage",
  "refunds.process",
  "settings.manage",
  "audit.read",
]);

const SUPER_ADMIN_ONLY_PREFIX = "admins.";

export function meta({ params }) {
  return buildPageMeta({
    title: "Admin Accounts & Permissions",
    locale: params.lang || "ar",
    noindex: true,
  });
}

function resolvePage(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

function parseSuperuserParam(raw) {
  if (raw === "true") return true;
  if (raw === "false") return false;
  return null;
}

function buildOverridesMap(permissionsData) {
  const map = {};
  for (const code of permissionsData?.allow || []) {
    map[code] = "ALLOW";
  }
  for (const code of permissionsData?.deny || []) {
    map[code] = "DENY";
  }
  return map;
}

function buildGrantableCodeList(permissionsData) {
  const codes = new Set(DEFAULT_GRANTABLE_PERMISSIONS);
  for (const list of [
    permissionsData?.baseline,
    permissionsData?.allow,
    permissionsData?.deny,
    permissionsData?.effective,
  ]) {
    for (const code of list || []) {
      if (typeof code === "string" && !code.startsWith(SUPER_ADMIN_ONLY_PREFIX)) {
        codes.add(code);
      }
    }
  }
  return Array.from(codes).sort();
}

export default function AdminAccountsRoute() {
  const { locale, t } = useLocale();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const statusParam = searchParams.get("status") || "";
  const statusFilter = ALLOWED_ADMIN_ACCOUNT_STATUSES.includes(statusParam) ? statusParam : "";
  const superuserRaw = searchParams.get("is_superuser") || "";
  const isSuperuserFilter = parseSuperuserParam(superuserRaw);
  const page = resolvePage(searchParams.get("page"));

  const [bannerSuccess, setBannerSuccess] = useState(null);
  const [bannerError, setBannerError] = useState(null);

  // Invite modal state (API-077: no password or is_superuser fields)
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState({
    email: "",
    first_name: "",
    last_name: "",
    phone: "",
  });
  const [inviteValidationError, setInviteValidationError] = useState(null);

  // Resend / Reset / Status modal state
  const [resendTarget, setResendTarget] = useState(null);
  const [resetTarget, setResetTarget] = useState(null);
  const [statusModal, setStatusModal] = useState(null); // { account, nextStatus }
  const [statusReason, setStatusReason] = useState("");
  const [statusReasonError, setStatusReasonError] = useState(null);

  // Permissions modal state (API-079/080 + R4 ETag concurrency)
  const [permissionsTarget, setPermissionsTarget] = useState(null);
  const [permissionsSnapshotOverride, setPermissionsSnapshotOverride] = useState(null);
  const [permissionEdits, setPermissionEdits] = useState(null); // { [code]: "DEFAULT"|"ALLOW"|"DENY" }
  const [permissionsConflictMessage, setPermissionsConflictMessage] = useState(null);
  const [permissionsError, setPermissionsError] = useState(null);

  const accountsQuery = useQuery({
    queryKey: adminAccountsQueryKeys.list({
      status: statusFilter || null,
      isSuperuser: isSuperuserFilter,
      page,
    }),
    queryFn: ({ signal }) =>
      fetchAdminAccounts({
        status: statusFilter || undefined,
        isSuperuser: isSuperuserFilter,
        page,
        signal,
      }),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const permissionsQuery = useQuery({
    queryKey: permissionsTarget
      ? adminPermissionsQueryKeys.byAccount(permissionsTarget.id)
      : ["admin", "accounts", "permissions", "idle"],
    queryFn: ({ signal }) => fetchAdminPermissions(permissionsTarget.id, { signal }),
    enabled: Boolean(permissionsTarget),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const inviteMutation = useMutation({
    mutationFn: (payload) => createAdminInvitation(payload),
    onSuccess: async () => {
      setInviteOpen(false);
      setInviteForm({ email: "", first_name: "", last_name: "", phone: "" });
      setInviteValidationError(null);
      setBannerError(null);
      setBannerSuccess(t("admin.accounts.inviteSuccess"));
      await invalidateAdminAccountsCache(queryClient);
    },
    onError: (err) => {
      setInviteValidationError(err?.message || t("common.errorGeneric"));
    },
  });

  const resendMutation = useMutation({
    mutationFn: (accountId) => resendAdminInvitation(accountId),
    onSuccess: async () => {
      setResendTarget(null);
      setBannerError(null);
      setBannerSuccess(t("admin.accounts.resendSuccess"));
      await invalidateAdminAccountsCache(queryClient);
    },
    onError: async (err) => {
      setResendTarget(null);
      setBannerSuccess(null);
      setBannerError(err?.message || t("common.errorGeneric"));
      if (err?.status === 409) {
        await invalidateAdminAccountsCache(queryClient);
      }
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ accountId, status, reason }) =>
      updateAdminAccountStatus(accountId, { status, reason }),
    onSuccess: async (_data, vars) => {
      setStatusModal(null);
      setStatusReason("");
      setStatusReasonError(null);
      setBannerError(null);
      setBannerSuccess(
        vars.status === "SUSPENDED"
          ? t("admin.accounts.statusSuccessSuspended")
          : t("admin.accounts.statusSuccessReinstated")
      );
      await invalidateAdminAccountsCache(queryClient, vars.accountId);
    },
    onError: async (err, vars) => {
      setStatusModal(null);
      setBannerSuccess(null);
      setBannerError(err?.message || t("common.errorGeneric"));
      if (err?.status === 409) {
        await invalidateAdminAccountsCache(queryClient, vars.accountId);
      }
    },
  });

  const resetPasswordMutation = useMutation({
    mutationFn: (accountId) => triggerAdminPasswordReset(accountId),
    onSuccess: () => {
      setResetTarget(null);
      setBannerError(null);
      setBannerSuccess(t("admin.accounts.resetSuccess"));
    },
    onError: (err) => {
      setResetTarget(null);
      setBannerSuccess(null);
      setBannerError(err?.message || t("common.errorGeneric"));
    },
  });

  const savePermissionsMutation = useMutation({
    mutationFn: ({ accountId, permissions, etag }) =>
      submitAdminPermissionsWithConcurrencyHandling(accountId, {
        permissions,
        etag,
        expectedAccountId: accountId,
      }),
    onSuccess: async (outcome, vars) => {
      if (outcome.status === "saved") {
        setPermissionsSnapshotOverride(outcome.result);
        setPermissionEdits(null);
        setPermissionsConflictMessage(null);
        setPermissionsError(null);
        setPermissionsTarget(null);
        setBannerError(null);
        setBannerSuccess(t("admin.accounts.permissionsSuccess"));
        await Promise.all([
          invalidateAdminPermissionsCache(queryClient, vars.accountId),
          invalidateAdminAccountsCache(queryClient, vars.accountId),
        ]);
        return;
      }

      if (outcome.status === "conflict") {
        setPermissionsSnapshotOverride(outcome.latest);
        setPermissionEdits(null);
        setPermissionsError(null);
        setPermissionsConflictMessage(t("admin.accounts.permissionsConflictAlert"));
        return;
      }

      setPermissionsConflictMessage(null);
      setPermissionsError(t("admin.accounts.permissionsConflictRefreshError"));
    },
    onError: (err) => {
      setPermissionsConflictMessage(null);
      setPermissionsError(err?.message || t("common.errorGeneric"));
    },
  });

  function updateFilter(key, value) {
    const next = new URLSearchParams(searchParams);
    if (value) {
      next.set(key, value);
    } else {
      next.delete(key);
    }
    next.delete("page");
    setSearchParams(next);
  }

  function clearFilters() {
    setSearchParams(new URLSearchParams());
  }

  function goToPage(nextPage) {
    const next = new URLSearchParams(searchParams);
    if (nextPage <= 1) {
      next.delete("page");
    } else {
      next.set("page", String(nextPage));
    }
    setSearchParams(next);
  }

  function openInviteModal() {
    setInviteForm({ email: "", first_name: "", last_name: "", phone: "" });
    setInviteValidationError(null);
    setInviteOpen(true);
  }

  function handleInviteSubmit(e) {
    e.preventDefault();
    if (inviteMutation.isPending) return;
    const email = inviteForm.email.trim();
    const first_name = inviteForm.first_name.trim();
    const last_name = inviteForm.last_name.trim();
    if (!email || !first_name || !last_name) {
      setInviteValidationError(t("admin.accounts.inviteValidationRequired"));
      return;
    }
    setInviteValidationError(null);
    inviteMutation.mutate({
      email,
      first_name,
      last_name,
      phone: inviteForm.phone.trim() || null,
    });
  }

  function openStatusModal(account, nextStatus) {
    setStatusModal({ account, nextStatus });
    setStatusReason("");
    setStatusReasonError(null);
  }

  function handleStatusSubmit(e) {
    e.preventDefault();
    if (!statusModal || statusMutation.isPending) return;
    const trimmed = statusReason.trim();
    if (!trimmed) {
      setStatusReasonError(t("admin.accounts.statusReasonRequired"));
      return;
    }
    setStatusReasonError(null);
    statusMutation.mutate({
      accountId: statusModal.account.id,
      status: statusModal.nextStatus,
      reason: trimmed,
    });
  }

  function openPermissionsModal(account) {
    setPermissionsTarget(account);
    setPermissionsSnapshotOverride(null);
    setPermissionEdits(null);
    setPermissionsConflictMessage(null);
    setPermissionsError(null);
  }

  function closePermissionsModal() {
    if (savePermissionsMutation.isPending) return;
    setPermissionsTarget(null);
    setPermissionsSnapshotOverride(null);
    setPermissionEdits(null);
    setPermissionsConflictMessage(null);
    setPermissionsError(null);
  }

  async function handleReloadPermissions() {
    setPermissionsSnapshotOverride(null);
    setPermissionEdits(null);
    setPermissionsConflictMessage(null);
    setPermissionsError(null);
    await permissionsQuery.refetch();
  }

  const activePermissionsSnapshot = permissionsSnapshotOverride ?? permissionsQuery.data ?? null;
  const serverPermissionsData = activePermissionsSnapshot?.permissions ?? null;
  const baselineSet = new Set(serverPermissionsData?.baseline || []);
  const serverOverridesMap = buildOverridesMap(serverPermissionsData);
  const grantableCodes = buildGrantableCodeList(serverPermissionsData);

  function getCodeOverrideValue(code) {
    if (permissionEdits && Object.prototype.hasOwnProperty.call(permissionEdits, code)) {
      return permissionEdits[code];
    }
    return serverOverridesMap[code] || "DEFAULT";
  }

  function handleOverrideChange(code, value) {
    setPermissionsError(null);
    setPermissionEdits((prev) => ({
      ...(prev || {}),
      [code]: value,
    }));
  }

  function handleSavePermissions() {
    if (!permissionsTarget || !activePermissionsSnapshot || savePermissionsMutation.isPending) {
      return;
    }
    if (!activePermissionsSnapshot.hasValidEtag) {
      setPermissionsError(t("admin.accounts.permissionsEtagMissing"));
      return;
    }

    const entries = [];
    for (const code of grantableCodes) {
      const effect = getCodeOverrideValue(code);
      if (effect === "ALLOW" || effect === "DENY") {
        entries.push({ code, effect });
      }
    }

    savePermissionsMutation.mutate({
      accountId: permissionsTarget.id,
      permissions: entries,
      etag: activePermissionsSnapshot.etag,
    });
  }

  const results = accountsQuery.data?.results || [];
  const totalCount = accountsQuery.data?.count ?? 0;
  const hasNext = Boolean(accountsQuery.data?.next);
  const hasPrevious = Boolean(accountsQuery.data?.previous);
  const hasActiveFilters = Boolean(statusFilter || superuserRaw);
  const isForbidden = accountsQuery.error?.status === 403;

  return (
    <div className="d-flex flex-column gap-4" data-testid="admin-accounts-page">
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-3">
        <div>
          <h1 className="h3 mb-1">{t("admin.accounts.title")}</h1>
          <p className="text-muted mb-0">{t("admin.accounts.subtitle")}</p>
        </div>
        <AppButton
          variant="primary"
          onClick={openInviteModal}
          data-testid="invite-admin-btn"
          disabled={isForbidden}
        >
          {t("admin.accounts.inviteBtn")}
        </AppButton>
      </div>

      {bannerSuccess ? (
        <Alert
          variant="success"
          dismissible
          onClose={() => setBannerSuccess(null)}
          data-testid="accounts-success-alert"
        >
          {bannerSuccess}
        </Alert>
      ) : null}

      {bannerError ? (
        <Alert
          variant="danger"
          dismissible
          onClose={() => setBannerError(null)}
          data-testid="accounts-error-alert"
        >
          {bannerError}
        </Alert>
      ) : null}

      <div className="card border-0 shadow-sm">
        <div className="card-body">
          <div className="row g-3 align-items-end">
            <div className="col-md-4">
              <AppSelect
                id="admin-accounts-status-filter"
                label={t("admin.accounts.filterStatusLabel")}
                value={statusFilter}
                onChange={(e) => updateFilter("status", e.target.value)}
                options={[
                  { value: "", label: t("admin.accounts.allStatuses") },
                  ...ALLOWED_ADMIN_ACCOUNT_STATUSES.map((st) => ({
                    value: st,
                    label: t(`admin.accounts.statusLabels.${st}`),
                  })),
                ]}
              />
            </div>
            <div className="col-md-4">
              <AppSelect
                id="admin-accounts-role-filter"
                label={t("admin.accounts.filterRoleLabel")}
                value={superuserRaw}
                onChange={(e) => updateFilter("is_superuser", e.target.value)}
                options={[
                  { value: "", label: t("admin.accounts.allRoles") },
                  { value: "true", label: t("admin.accounts.roleSuperAdmin") },
                  { value: "false", label: t("admin.accounts.roleAdmin") },
                ]}
              />
            </div>
            <div className="col-md-4 d-flex justify-content-md-end">
              {hasActiveFilters ? (
                <AppButton
                  variant="outline-secondary"
                  onClick={clearFilters}
                  data-testid="accounts-clear-filters"
                >
                  {t("admin.accounts.clearFilters")}
                </AppButton>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {accountsQuery.isLoading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : accountsQuery.isError ? (
        <ErrorState
          message={
            isForbidden
              ? t("admin.accounts.forbiddenError")
              : accountsQuery.error?.message || t("admin.accounts.loadError")
          }
          onRetry={isForbidden ? undefined : () => accountsQuery.refetch()}
        />
      ) : results.length === 0 ? (
        <EmptyState
          title={t("admin.accounts.emptyTitle")}
          description={t("admin.accounts.emptyBody")}
        />
      ) : (
        <div className="card border-0 shadow-sm">
          <div className="card-header bg-white d-flex justify-content-between align-items-center">
            <span className="small text-muted">
              {t("admin.accounts.totalCount")}: <strong>{totalCount}</strong>
            </span>
          </div>
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0">
              <thead className="table-light">
                <tr>
                  <th>{t("admin.accounts.tableColAccount")}</th>
                  <th>{t("admin.accounts.tableColRole")}</th>
                  <th>{t("admin.accounts.tableColStatus")}</th>
                  <th>{t("admin.accounts.tableColOverrides")}</th>
                  <th>{t("admin.accounts.tableColLastLogin")}</th>
                  <th className="text-end">{t("admin.accounts.tableColActions")}</th>
                </tr>
              </thead>
              <tbody>
                {results.map((account) => {
                  const allowCount = account.permission_summary?.allow?.length || 0;
                  const denyCount = account.permission_summary?.deny?.length || 0;
                  const fullName = [account.first_name, account.last_name]
                    .filter(Boolean)
                    .join(" ")
                    .trim();

                  return (
                    <tr key={account.id} data-testid={`admin-account-row-${account.id}`}>
                      <td>
                        <div className="fw-semibold">{fullName || account.email}</div>
                        <div className="small text-muted">{account.email}</div>
                        {account.phone ? (
                          <div className="small text-muted">{account.phone}</div>
                        ) : null}
                      </td>
                      <td>
                        <Badge bg={account.is_superuser ? "dark" : "secondary"}>
                          {account.is_superuser
                            ? t("admin.accounts.roleSuperAdmin")
                            : t("admin.accounts.roleAdmin")}
                        </Badge>
                      </td>
                      <td>
                        <StatusBadge
                          status={account.status}
                          label={t(`admin.accounts.statusLabels.${account.status}`)}
                        />
                      </td>
                      <td>
                        {allowCount === 0 && denyCount === 0 ? (
                          <span className="small text-muted">
                            {t("admin.accounts.overridesNone")}
                          </span>
                        ) : (
                          <div className="d-flex flex-wrap gap-1">
                            {allowCount > 0 ? (
                              <Badge bg="success">
                                {t("admin.accounts.overridesAllow")}: {allowCount}
                              </Badge>
                            ) : null}
                            {denyCount > 0 ? (
                              <Badge bg="danger">
                                {t("admin.accounts.overridesDeny")}: {denyCount}
                              </Badge>
                            ) : null}
                          </div>
                        )}
                      </td>
                      <td className="small text-muted">
                        {account.last_login
                          ? formatDateTime(account.last_login, locale)
                          : t("admin.accounts.neverLoggedIn")}
                      </td>
                      <td className="text-end">
                        <div className="d-inline-flex flex-wrap justify-content-end gap-2">
                          {account.status === "PENDING_INVITATION" ? (
                            <AppButton
                              size="sm"
                              variant="outline-primary"
                              onClick={() => setResendTarget(account)}
                              data-testid={`resend-invite-btn-${account.id}`}
                            >
                              {t("admin.accounts.resendBtn")}
                            </AppButton>
                          ) : null}

                          {account.status === "ACTIVE" ? (
                            <AppButton
                              size="sm"
                              variant="outline-warning"
                              onClick={() => openStatusModal(account, "SUSPENDED")}
                              data-testid={`suspend-admin-btn-${account.id}`}
                            >
                              {t("admin.accounts.suspendBtn")}
                            </AppButton>
                          ) : null}

                          {account.status === "SUSPENDED" ? (
                            <AppButton
                              size="sm"
                              variant="outline-success"
                              onClick={() => openStatusModal(account, "ACTIVE")}
                              data-testid={`reinstate-admin-btn-${account.id}`}
                            >
                              {t("admin.accounts.reinstateBtn")}
                            </AppButton>
                          ) : null}

                          {account.status === "ACTIVE" ? (
                            <AppButton
                              size="sm"
                              variant="outline-secondary"
                              onClick={() => setResetTarget(account)}
                              data-testid={`reset-password-btn-${account.id}`}
                            >
                              {t("admin.accounts.resetPasswordBtn")}
                            </AppButton>
                          ) : null}

                          <AppButton
                            size="sm"
                            variant="outline-dark"
                            onClick={() => openPermissionsModal(account)}
                            data-testid={`manage-permissions-btn-${account.id}`}
                          >
                            {t("admin.accounts.permissionsBtn")}
                          </AppButton>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {hasPrevious || hasNext ? (
            <div className="card-footer bg-white d-flex justify-content-between align-items-center">
              <AppButton
                size="sm"
                variant="outline-secondary"
                disabled={!hasPrevious}
                onClick={() => goToPage(page - 1)}
              >
                {t("admin.accounts.prevPage")}
              </AppButton>
              <span className="small text-muted">
                {t("admin.accounts.pageLabel")} {page}
              </span>
              <AppButton
                size="sm"
                variant="outline-secondary"
                disabled={!hasNext}
                onClick={() => goToPage(page + 1)}
              >
                {t("admin.accounts.nextPage")}
              </AppButton>
            </div>
          ) : null}
        </div>
      )}

      {/* Invite Admin Modal (API-077) */}
      <AppModal
        show={inviteOpen}
        onHide={() => {
          if (!inviteMutation.isPending) setInviteOpen(false);
        }}
        title={t("admin.accounts.inviteModalTitle")}
      >
        <form onSubmit={handleInviteSubmit} noValidate data-testid="invite-admin-form">
          <p className="small text-muted mb-3">{t("admin.accounts.inviteModalHint")}</p>
          {inviteValidationError ? (
            <Alert variant="danger" data-testid="invite-error-alert">
              {inviteValidationError}
            </Alert>
          ) : null}
          <div className="d-flex flex-column gap-3">
            <AppInput
              id="invite-admin-email"
              type="email"
              label={t("admin.accounts.emailLabel")}
              value={inviteForm.email}
              onChange={(e) => setInviteForm((f) => ({ ...f, email: e.target.value }))}
              required
            />
            <AppInput
              id="invite-admin-first-name"
              label={t("admin.accounts.firstNameLabel")}
              value={inviteForm.first_name}
              onChange={(e) => setInviteForm((f) => ({ ...f, first_name: e.target.value }))}
              required
            />
            <AppInput
              id="invite-admin-last-name"
              label={t("admin.accounts.lastNameLabel")}
              value={inviteForm.last_name}
              onChange={(e) => setInviteForm((f) => ({ ...f, last_name: e.target.value }))}
              required
            />
            <AppInput
              id="invite-admin-phone"
              label={t("admin.accounts.phoneLabel")}
              value={inviteForm.phone}
              onChange={(e) => setInviteForm((f) => ({ ...f, phone: e.target.value }))}
            />
          </div>
          <div className="d-flex justify-content-end gap-2 mt-4">
            <AppButton
              type="button"
              variant="outline-secondary"
              disabled={inviteMutation.isPending}
              onClick={() => setInviteOpen(false)}
            >
              {t("admin.accounts.cancelBtn")}
            </AppButton>
            <AppButton
              type="submit"
              variant="primary"
              loading={inviteMutation.isPending}
              data-testid="invite-admin-submit"
            >
              {t("admin.accounts.inviteSubmitBtn")}
            </AppButton>
          </div>
        </form>
      </AppModal>

      {/* Resend Invitation Modal (R2) */}
      <AppModal
        show={Boolean(resendTarget)}
        onHide={() => {
          if (!resendMutation.isPending) setResendTarget(null);
        }}
        title={t("admin.accounts.resendModalTitle")}
      >
        <p className="mb-2">{t("admin.accounts.resendModalBody")}</p>
        {resendTarget ? <p className="fw-semibold mb-4">{resendTarget.email}</p> : null}
        <div className="d-flex justify-content-end gap-2">
          <AppButton
            variant="outline-secondary"
            disabled={resendMutation.isPending}
            onClick={() => setResendTarget(null)}
          >
            {t("admin.accounts.cancelBtn")}
          </AppButton>
          <AppButton
            variant="primary"
            loading={resendMutation.isPending}
            onClick={() => resendTarget && resendMutation.mutate(resendTarget.id)}
            data-testid="resend-invite-confirm"
          >
            {t("admin.accounts.resendConfirmBtn")}
          </AppButton>
        </div>
      </AppModal>

      {/* Status Governance Modal (API-078) */}
      <AppModal
        show={Boolean(statusModal)}
        onHide={() => {
          if (!statusMutation.isPending) setStatusModal(null);
        }}
        title={
          statusModal?.nextStatus === "SUSPENDED"
            ? t("admin.accounts.statusModalTitleSuspend")
            : t("admin.accounts.statusModalTitleReinstate")
        }
      >
        <form onSubmit={handleStatusSubmit} noValidate data-testid="admin-status-form">
          {statusModal ? <p className="fw-semibold mb-3">{statusModal.account.email}</p> : null}
          <AppTextarea
            id="admin-status-reason"
            label={t("admin.accounts.statusReasonLabel")}
            placeholder={t("admin.accounts.statusReasonPlaceholder")}
            value={statusReason}
            onChange={(e) => {
              setStatusReason(e.target.value);
              if (statusReasonError) setStatusReasonError(null);
            }}
            error={statusReasonError}
            rows={3}
          />
          <div className="d-flex justify-content-end gap-2 mt-4">
            <AppButton
              type="button"
              variant="outline-secondary"
              disabled={statusMutation.isPending}
              onClick={() => setStatusModal(null)}
            >
              {t("admin.accounts.cancelBtn")}
            </AppButton>
            <AppButton
              type="submit"
              variant={statusModal?.nextStatus === "SUSPENDED" ? "warning" : "success"}
              loading={statusMutation.isPending}
              data-testid="admin-status-confirm"
            >
              {statusModal?.nextStatus === "SUSPENDED"
                ? t("admin.accounts.statusConfirmSuspend")
                : t("admin.accounts.statusConfirmReinstate")}
            </AppButton>
          </div>
        </form>
      </AppModal>

      {/* Assisted Password Reset Modal (API-014) */}
      <AppModal
        show={Boolean(resetTarget)}
        onHide={() => {
          if (!resetPasswordMutation.isPending) setResetTarget(null);
        }}
        title={t("admin.accounts.resetModalTitle")}
      >
        <p className="mb-2">{t("admin.accounts.resetModalBody")}</p>
        {resetTarget ? <p className="fw-semibold mb-4">{resetTarget.email}</p> : null}
        <div className="d-flex justify-content-end gap-2">
          <AppButton
            variant="outline-secondary"
            disabled={resetPasswordMutation.isPending}
            onClick={() => setResetTarget(null)}
          >
            {t("admin.accounts.cancelBtn")}
          </AppButton>
          <AppButton
            variant="primary"
            loading={resetPasswordMutation.isPending}
            onClick={() => resetTarget && resetPasswordMutation.mutate(resetTarget.id)}
            data-testid="reset-password-confirm"
          >
            {t("admin.accounts.resetConfirmBtn")}
          </AppButton>
        </div>
      </AppModal>

      {/* Permissions Matrix Modal (API-079 / API-080 + R4 ETag Concurrency) */}
      <AppModal
        show={Boolean(permissionsTarget)}
        onHide={closePermissionsModal}
        title={t("admin.accounts.permissionsModalTitle")}
        size="lg"
      >
        {permissionsTarget ? (
          <div className="d-flex flex-column gap-3" data-testid="permissions-modal-body">
            <div className="d-flex justify-content-between align-items-center">
              <span className="fw-semibold">{permissionsTarget.email}</span>
              <Badge bg={permissionsTarget.is_superuser ? "dark" : "secondary"}>
                {permissionsTarget.is_superuser
                  ? t("admin.accounts.roleSuperAdmin")
                  : t("admin.accounts.roleAdmin")}
              </Badge>
            </div>

            {permissionsTarget.is_superuser ? (
              <Alert variant="info" data-testid="permissions-superuser-notice">
                {t("admin.accounts.permissionsSuperAdminNotice")}
              </Alert>
            ) : null}

            {permissionsConflictMessage ? (
              <Alert variant="warning" data-testid="permissions-conflict-alert">
                {permissionsConflictMessage}
              </Alert>
            ) : null}

            {permissionsError ? (
              <Alert variant="danger" data-testid="permissions-error-alert">
                {permissionsError}
              </Alert>
            ) : null}

            {permissionsQuery.isLoading ? (
              <p className="text-muted mb-0">{t("admin.accounts.permissionsLoading")}</p>
            ) : permissionsQuery.isError ? (
              <ErrorState
                message={
                  permissionsQuery.error?.message || t("admin.accounts.permissionsLoadError")
                }
                onRetry={handleReloadPermissions}
              />
            ) : (
              <>
                {!permissionsTarget.is_superuser &&
                activePermissionsSnapshot &&
                !activePermissionsSnapshot.hasValidEtag ? (
                  <Alert variant="danger" data-testid="permissions-etag-missing-alert">
                    <div className="d-flex justify-content-between align-items-center gap-2">
                      <span>{t("admin.accounts.permissionsEtagMissing")}</span>
                      <AppButton
                        size="sm"
                        variant="outline-danger"
                        onClick={handleReloadPermissions}
                      >
                        {t("admin.accounts.permissionsReloadBtn")}
                      </AppButton>
                    </div>
                  </Alert>
                ) : null}

                <div className="table-responsive">
                  <table className="table table-sm align-middle mb-0">
                    <thead className="table-light">
                      <tr>
                        <th>{t("admin.accounts.permissionsColCode")}</th>
                        <th>{t("admin.accounts.permissionsColBaseline")}</th>
                        <th>{t("admin.accounts.permissionsColOverride")}</th>
                        <th>{t("admin.accounts.permissionsColEffective")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grantableCodes.map((code) => {
                        const isBaseline = baselineSet.has(code);
                        const currentEffect = getCodeOverrideValue(code);
                        const isEffective = permissionsTarget.is_superuser
                          ? true
                          : currentEffect === "ALLOW"
                            ? true
                            : currentEffect === "DENY"
                              ? false
                              : isBaseline;

                        return (
                          <tr key={code} data-testid={`permission-row-${code}`}>
                            <td>
                              <code>{code}</code>
                            </td>
                            <td>
                              <Badge
                                bg={isBaseline ? "secondary" : "light"}
                                text={isBaseline ? "white" : "dark"}
                              >
                                {isBaseline
                                  ? t("admin.accounts.permissionsBaselineYes")
                                  : t("admin.accounts.permissionsBaselineNo")}
                              </Badge>
                            </td>
                            <td>
                              <AppSelect
                                id={`perm-select-${code}`}
                                aria-label={code}
                                value={currentEffect}
                                disabled={
                                  permissionsTarget.is_superuser ||
                                  savePermissionsMutation.isPending
                                }
                                onChange={(e) => handleOverrideChange(code, e.target.value)}
                                options={[
                                  {
                                    value: "DEFAULT",
                                    label: t("admin.accounts.permissionsEffectDefault"),
                                  },
                                  {
                                    value: "ALLOW",
                                    label: t("admin.accounts.permissionsEffectAllow"),
                                  },
                                  {
                                    value: "DENY",
                                    label: t("admin.accounts.permissionsEffectDeny"),
                                  },
                                ]}
                              />
                            </td>
                            <td>
                              <Badge bg={isEffective ? "success" : "secondary"}>
                                {isEffective
                                  ? t("admin.accounts.permissionsEffectiveGranted")
                                  : t("admin.accounts.permissionsEffectiveDenied")}
                              </Badge>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="d-flex justify-content-end gap-2 mt-2">
                  <AppButton
                    variant="outline-secondary"
                    disabled={savePermissionsMutation.isPending}
                    onClick={closePermissionsModal}
                  >
                    {t("admin.accounts.closeBtn")}
                  </AppButton>
                  {!permissionsTarget.is_superuser ? (
                    <AppButton
                      variant="primary"
                      loading={savePermissionsMutation.isPending}
                      disabled={!activePermissionsSnapshot?.hasValidEtag}
                      onClick={handleSavePermissions}
                      data-testid="permissions-save-btn"
                    >
                      {t("admin.accounts.permissionsSaveBtn")}
                    </AppButton>
                  ) : null}
                </div>
              </>
            )}
          </div>
        ) : null}
      </AppModal>
    </div>
  );
}
