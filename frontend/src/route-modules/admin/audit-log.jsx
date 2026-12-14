import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Alert, Badge } from "react-bootstrap";
import { useSearchParams } from "react-router";

import { CursorPagination } from "../../components/storefront/CursorPagination.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminAuditLogQueryKeys,
  ALLOWED_AUDIT_OUTCOMES,
  fetchAdminAuditLog,
} from "../../services/adminAuditLogService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

const FORBIDDEN_METADATA_KEYS = new Set([
  "password",
  "password_hash",
  "token",
  "token_hash",
  "raw_token",
  "secret",
  "api_key",
]);

export function meta({ params }) {
  return buildPageMeta({
    title: "Audit Logs",
    locale: params.lang || "ar",
    noindex: true,
  });
}

function extractCursorFromUrl(urlString) {
  if (!urlString || typeof urlString !== "string") return null;
  try {
    const parsed = new URL(urlString, "http://localhost");
    return parsed.searchParams.get("cursor");
  } catch {
    return null;
  }
}

function sanitizeMetadataValue(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeMetadataValue(item));
  }
  if (typeof value === "object") {
    const safe = {};
    for (const [key, val] of Object.entries(value)) {
      if (!FORBIDDEN_METADATA_KEYS.has(String(key).toLowerCase())) {
        safe[key] = sanitizeMetadataValue(val);
      }
    }
    return safe;
  }
  return value;
}

function sanitizeMetadata(obj) {
  if (!obj || typeof obj !== "object") return null;
  const safe = sanitizeMetadataValue(obj);
  if (Array.isArray(safe)) {
    return safe.length > 0 ? safe : null;
  }
  return Object.keys(safe).length > 0 ? safe : null;
}

function formatMetadataSummary(entry) {
  const parts = [];
  if (entry.reason) {
    parts.push(entry.reason);
  }
  const safeNew = sanitizeMetadata(entry.new_values);
  if (safeNew) {
    parts.push(JSON.stringify(safeNew));
  }
  return parts.join(" · ");
}

export default function AdminAuditLogRoute() {
  const { locale, t } = useLocale();
  const [searchParams, setSearchParams] = useSearchParams();

  // Active applied filters from URL (NO mandatory 90-day default filter)
  const actor = searchParams.get("actor") || "";
  const action = searchParams.get("action") || "";
  const targetId = searchParams.get("target_id") || "";
  const outcomeParam = searchParams.get("outcome") || "";
  const outcome = ALLOWED_AUDIT_OUTCOMES.includes(outcomeParam) ? outcomeParam : "";
  const createdAfter = searchParams.get("created_after") || "";
  const createdBefore = searchParams.get("created_before") || "";
  const cursor = searchParams.get("cursor") || "";

  // Draft filter inputs
  const [draft, setDraft] = useState({
    actor,
    action,
    targetId,
    outcome,
    createdAfter,
    createdBefore,
  });
  const [filterError, setFilterError] = useState(null);

  const auditQuery = useQuery({
    queryKey: adminAuditLogQueryKeys.list({
      actor: actor || null,
      action,
      targetId: targetId || null,
      outcome: outcome || null,
      createdAfter: createdAfter || null,
      createdBefore: createdBefore || null,
      cursor: cursor || null,
    }),
    queryFn: ({ signal }) =>
      fetchAdminAuditLog({
        actor: actor || null,
        action,
        targetId: targetId || null,
        outcome: outcome || null,
        createdAfter: createdAfter || null,
        createdBefore: createdBefore || null,
        cursor: cursor || null,
        signal,
      }),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  function handleApplyFilters(e) {
    e.preventDefault();
    const actorTrim = draft.actor.trim();
    const targetTrim = draft.targetId.trim();

    if (actorTrim && (!/^\d+$/.test(actorTrim) || Number(actorTrim) <= 0)) {
      setFilterError(t("admin.auditLog.invalidNumericId"));
      return;
    }
    if (targetTrim && (!/^\d+$/.test(targetTrim) || Number(targetTrim) <= 0)) {
      setFilterError(t("admin.auditLog.invalidNumericId"));
      return;
    }
    if (draft.createdAfter && draft.createdBefore && draft.createdAfter > draft.createdBefore) {
      setFilterError(t("admin.auditLog.invalidDateRange"));
      return;
    }

    setFilterError(null);
    const next = new URLSearchParams();
    if (actorTrim) next.set("actor", actorTrim);
    if (draft.action.trim()) next.set("action", draft.action.trim());
    if (targetTrim) next.set("target_id", targetTrim);
    if (draft.outcome && ALLOWED_AUDIT_OUTCOMES.includes(draft.outcome)) {
      next.set("outcome", draft.outcome);
    }
    if (draft.createdAfter) next.set("created_after", draft.createdAfter);
    if (draft.createdBefore) next.set("created_before", draft.createdBefore);
    // Reset cursor whenever filters change
    setSearchParams(next);
  }

  function handleClearFilters() {
    setDraft({
      actor: "",
      action: "",
      targetId: "",
      outcome: "",
      createdAfter: "",
      createdBefore: "",
    });
    setFilterError(null);
    setSearchParams(new URLSearchParams());
  }

  function navigateCursor(nextCursor) {
    const next = new URLSearchParams(searchParams);
    if (nextCursor) {
      next.set("cursor", nextCursor);
    } else {
      next.delete("cursor");
    }
    setSearchParams(next);
  }

  const results = auditQuery.data?.results || [];
  const nextCursor = extractCursorFromUrl(auditQuery.data?.next);
  const previousCursor = extractCursorFromUrl(auditQuery.data?.previous);
  const hasPreviousUrl = Boolean(auditQuery.data?.previous);
  const hasNextUrl = Boolean(auditQuery.data?.next);
  const isForbidden = auditQuery.error?.status === 403;
  const hasActiveFilters = Boolean(
    actor || action || targetId || outcome || createdAfter || createdBefore
  );

  return (
    <div className="d-flex flex-column gap-4" data-testid="admin-audit-log-page">
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-2">
        <div>
          <div className="d-flex align-items-center gap-2">
            <h1 className="h3 mb-1">{t("admin.auditLog.title")}</h1>
            <Badge bg="secondary">{t("admin.auditLog.readOnlyBadge")}</Badge>
          </div>
          <p className="text-muted mb-0">{t("admin.auditLog.subtitle")}</p>
        </div>
      </div>

      <div className="card border-0 shadow-sm">
        <div className="card-body">
          <form onSubmit={handleApplyFilters} noValidate data-testid="audit-log-filter-form">
            {filterError ? (
              <Alert variant="danger" data-testid="audit-filter-error">
                {filterError}
              </Alert>
            ) : null}

            <div className="row g-3">
              <div className="col-md-2">
                <AppInput
                  id="audit-filter-actor"
                  label={t("admin.auditLog.filterActorLabel")}
                  placeholder={t("admin.auditLog.filterActorPlaceholder")}
                  value={draft.actor}
                  onChange={(e) => setDraft((d) => ({ ...d, actor: e.target.value }))}
                />
              </div>
              <div className="col-md-3">
                <AppInput
                  id="audit-filter-action"
                  label={t("admin.auditLog.filterActionLabel")}
                  placeholder={t("admin.auditLog.filterActionPlaceholder")}
                  value={draft.action}
                  onChange={(e) => setDraft((d) => ({ ...d, action: e.target.value }))}
                />
              </div>
              <div className="col-md-2">
                <AppInput
                  id="audit-filter-target-id"
                  label={t("admin.auditLog.filterTargetIdLabel")}
                  placeholder={t("admin.auditLog.filterTargetIdPlaceholder")}
                  value={draft.targetId}
                  onChange={(e) => setDraft((d) => ({ ...d, targetId: e.target.value }))}
                />
              </div>
              <div className="col-md-2">
                <AppSelect
                  id="audit-filter-outcome"
                  label={t("admin.auditLog.filterOutcomeLabel")}
                  value={draft.outcome}
                  onChange={(e) => setDraft((d) => ({ ...d, outcome: e.target.value }))}
                  options={[
                    { value: "", label: t("admin.auditLog.allOutcomes") },
                    { value: "SUCCESS", label: t("admin.auditLog.outcomeSuccess") },
                    { value: "FAILURE", label: t("admin.auditLog.outcomeFailure") },
                  ]}
                />
              </div>
              <div className="col-md-3">
                <AppInput
                  id="audit-filter-created-after"
                  type="datetime-local"
                  label={t("admin.auditLog.filterAfterLabel")}
                  value={draft.createdAfter}
                  onChange={(e) => setDraft((d) => ({ ...d, createdAfter: e.target.value }))}
                />
              </div>
              <div className="col-md-3">
                <AppInput
                  id="audit-filter-created-before"
                  type="datetime-local"
                  label={t("admin.auditLog.filterBeforeLabel")}
                  value={draft.createdBefore}
                  onChange={(e) => setDraft((d) => ({ ...d, createdBefore: e.target.value }))}
                />
              </div>
              <div className="col-md-9 d-flex align-items-end justify-content-md-end gap-2">
                {hasActiveFilters ? (
                  <AppButton
                    type="button"
                    variant="outline-secondary"
                    onClick={handleClearFilters}
                    data-testid="audit-clear-filters-btn"
                  >
                    {t("admin.auditLog.clearFiltersBtn")}
                  </AppButton>
                ) : null}
                <AppButton type="submit" variant="primary" data-testid="audit-apply-filters-btn">
                  {t("admin.auditLog.applyFiltersBtn")}
                </AppButton>
              </div>
            </div>
          </form>
        </div>
      </div>

      {auditQuery.isLoading ? (
        <TableSkeleton rows={6} cols={6} />
      ) : auditQuery.isError ? (
        <ErrorState
          message={
            isForbidden
              ? t("admin.auditLog.forbiddenError")
              : auditQuery.error?.message || t("admin.auditLog.loadError")
          }
          onRetry={isForbidden ? undefined : () => auditQuery.refetch()}
        />
      ) : results.length === 0 ? (
        <EmptyState
          title={t("admin.auditLog.emptyTitle")}
          description={t("admin.auditLog.emptyBody")}
        />
      ) : (
        <div className="card border-0 shadow-sm">
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0">
              <thead className="table-light">
                <tr>
                  <th>{t("admin.auditLog.tableColTimestamp")}</th>
                  <th>{t("admin.auditLog.tableColActor")}</th>
                  <th>{t("admin.auditLog.tableColAction")}</th>
                  <th>{t("admin.auditLog.tableColTarget")}</th>
                  <th>{t("admin.auditLog.tableColOutcome")}</th>
                  <th>{t("admin.auditLog.tableColDetails")}</th>
                </tr>
              </thead>
              <tbody>
                {results.map((entry) => {
                  const summary = formatMetadataSummary(entry);
                  return (
                    <tr key={entry.id} data-testid={`audit-row-${entry.id}`}>
                      <td className="small text-muted text-nowrap">
                        {formatDateTime(entry.created_at, locale)}
                      </td>
                      <td>
                        {entry.actor ? (
                          <div>
                            <div className="fw-semibold small">
                              {entry.actor.name || entry.actor.email}
                            </div>
                            <div className="small text-muted">
                              {entry.actor.email} (#{entry.actor.id})
                            </div>
                          </div>
                        ) : (
                          <span className="small text-muted">
                            {t("admin.auditLog.systemActor")}
                          </span>
                        )}
                      </td>
                      <td>
                        <code>{entry.action}</code>
                      </td>
                      <td className="small">
                        <div>{entry.target_type}</div>
                        <div className="text-muted">
                          {entry.target_label || (entry.target_id ? `#${entry.target_id}` : "—")}
                        </div>
                      </td>
                      <td>
                        <Badge bg={entry.outcome === "SUCCESS" ? "success" : "danger"}>
                          {entry.outcome === "SUCCESS"
                            ? t("admin.auditLog.outcomeSuccess")
                            : t("admin.auditLog.outcomeFailure")}
                        </Badge>
                      </td>
                      <td className="small text-muted" style={{ maxWidth: "280px" }}>
                        <span className="text-break">
                          {summary || t("admin.auditLog.noMetadata")}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {hasPreviousUrl || hasNextUrl ? (
            <div className="card-footer bg-white">
              <CursorPagination
                hasPrevious={hasPreviousUrl}
                hasNext={hasNextUrl}
                onPrevious={() => navigateCursor(previousCursor)}
                onNext={() => navigateCursor(nextCursor)}
                ariaLabel={t("admin.auditLog.paginationLabel")}
                t={t}
              />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
