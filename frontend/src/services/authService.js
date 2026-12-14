/**
 * Authentication & Account Security API service wrappers (API-001..015, API-018).
 */
import apiClient, { performSingleFlightRefresh } from "./apiClient.js";

const CSRF_CONFIG = {
  headers: { "X-Requested-With": "XMLHttpRequest" },
  _skipAuthRefresh: true,
};

export function registerAccount(payload) {
  return apiClient.post("/auth/register/", payload, CSRF_CONFIG);
}

export function loginAccount(payload) {
  return apiClient.post("/auth/login/", payload, CSRF_CONFIG);
}

export function refreshSession() {
  return performSingleFlightRefresh();
}

export function logoutAccount() {
  return apiClient.post("/auth/logout/", {}, CSRF_CONFIG);
}

export function logoutAllSessions() {
  return apiClient.post("/auth/logout-all/", {});
}

export function listActiveSessions() {
  return apiClient.get("/auth/sessions/");
}

export function revokeSessionById(sessionId) {
  return apiClient.delete(`/auth/sessions/${sessionId}/`);
}

export function requestPasswordReset(email) {
  return apiClient.post("/auth/password/reset/", { email }, { _skipAuthRefresh: true });
}

export function confirmPasswordReset({ token, new_password }) {
  return apiClient.post(
    "/auth/password/reset/confirm/",
    { token, new_password },
    { _skipAuthRefresh: true }
  );
}

export function requestEmailChange({ new_email, current_password }) {
  return apiClient.post("/auth/email/change/", { new_email, current_password });
}

export function confirmEmailChange({ token }) {
  return apiClient.post("/auth/email/change/confirm/", { token }, { _skipAuthRefresh: true });
}

export function fetchCurrentUser() {
  return apiClient.get("/auth/me/");
}

export function fetchMyProfile() {
  return apiClient.get("/me/");
}

export function changePassword({ current_password, new_password }) {
  return apiClient.post("/auth/password/change/", { current_password, new_password });
}

export function adminTriggerPasswordReset(accountId) {
  return apiClient.post(`/auth/admin/${accountId}/password-reset/`, {});
}

export function reactivateAccount(payload) {
  return apiClient.post("/auth/reactivate/", payload, { _skipAuthRefresh: true });
}

export function closeCustomerAccount({ current_password }) {
  return apiClient.post("/me/close/", { current_password });
}

export function acceptAdminInvitation({ token, new_password }) {
  return apiClient.post(
    "/auth/admin/invitations/accept/",
    { token, new_password },
    { _skipAuthHeader: true, _skipAuthRefresh: true }
  );
}
