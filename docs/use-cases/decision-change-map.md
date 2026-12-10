# Decision to Change Map: Accounts and Authentication

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `decision-change-map.md` |
| Package | Use Case Design Package (Accounts and Authentication) v1.4 |
| Version | 1.4 |
| Status | **Approved** by the project owner on 10 December 2026, at version 1.4 after the independent review recorded in `decision-and-conflict-register.md` section 7 |
| Date | 10 December 2026 |
| Purpose | One table per decision, showing every document, section and element that changed because of it, so no change has to be found by searching |
| Scope | Documentation only. No application code, no migration, no database connection |

## 1. How to read this document

The project owner answered thirteen design questions on 9 December 2026. This document is the map from each answer to the places it landed. It exists because a reader should be able to take one decision, follow one row, and arrive at the exact heading and the exact column, constraint or index without searching a repository.

Three conventions:

1. **Paths are repository relative.** `docs/database/database-schema.md` means that file at the repository root.
2. **A schema change names the element, not the file.** A row that adds a column gives the table, the column, the type, the nullability, the default, every constraint and every index it touches. A row that adds a table gives its column count and the names of its constraints and indexes.
3. **Nothing here is a promise about code.** Every change is a document change. The implementation phase has not started, and no migration exists.

The registers this map refers to are in `decision-and-conflict-register.md`: `A-nn` are the owner's answers, `D-nn` are the design decisions this package took, `C-nn` are the conflicts, `Q-nn` are the questions, `AD-nn` are the architecture decision records, and `R-nn` are the answers recorded in `database-schema.md` section 10.

## 2. The answers, and the one-line summary of each change

| Answer | The decision | Summary of the change |
| --- | --- | --- |
| A-01 | Business approval lives on the customer profile | Four columns, four check constraints and one index on `customer_profile`; a review queue and a decision endpoint; approval gating in the permission model |
| A-02 | One central append-only audit trail | A new 15-column table with four indexes and six check constraints, plus an explicit exception to the no-JSONB convention |
| A-03 | Per-administrator `ALLOW` and `DENY` over the role baseline | A new 8-column table with two unique constraints, three check constraints and two indexes; a permission resolution order; two new escalation rules |
| A-04 | A token version that invalidates access tokens already issued | One column on `account`, one check constraint, and six events that raise it |
| A-05 | A session entity, one per device | A new 14-column table with six check constraints and two indexes; `refresh_token` loses three columns and gains one; the rotation and sign-in transactions are rewritten |
| A-06 | Password reset for every actor, one `account_token` table | A new 11-column table with five check constraints, three indexes, and two new transactions; SMTP becomes a deployment dependency |
| A-07 | No grace window on a rotated refresh token | No schema change; the client contract and the failure handling are stated explicitly |
| A-08 | The requirements baseline stays uncommitted *(superseded by A-20)* | Initially no change; superseded by A-20, which committed `docs/project-management/toolhub-requirements-v2.md` (see section 7 item 5) |
| A-09 | A rejected application may be resubmitted | Implementation notes on `customer_profile`, and the resubmission rule in the review use case |
| A-10 | A rejected upgrade returns the profile to individual | Implementation notes on `customer_profile`, and the distinction between a refused registration and a refused upgrade |
| A-11 | Three account states in a column | `account.is_active` removed, `account.status` added, two check constraints and one index renamed |
| A-12 | An email change revokes every session | The email change transaction, and the revocation reason set |
| A-13 | Guest availability is on hand minus reserved, in stock above zero | No schema change; the definition is stated once and traced |
| `AQ-04`, `AQ-14` | Customer self-reactivation | New use case UC-AA-25 with its catalogue, diagram, permission-matrix and traceability rows; the two-call endpoint, the single-use `REACTIVATION` token and the `ACCOUNT_REACTIVATED_BY_CUSTOMER` audit row. The account state it restores is `A-11` |

## 3. Change map: database package

### 3.1 `docs/database/database-schema.md`

| Change | Section | Exact element |
| --- | --- | --- |
| Version and counts | header table | `Design version` 1.1 to 1.2; `Revision` 4 to 5 with the v1.2 summary; `Tables` 23 to 27; `Relationships` 37 to 45 |
| Authentication paragraph | §1 | `session` described as one row per device with two deadlines; `refresh_token` described as one row per token inside a session |
| New paragraph | §1 | The audit trail and per-account grants, inserted before "Documents that copy what they need" |
| Table map | §1.1 | Rows 24 `session`, 25 `audit_log`, 26 `admin_permission`, 27 `account_token` |
| JSONB convention | §2, "What is deliberately absent" | The single approved exception: `audit_log.previous_values` and `audit_log.new_values`, with the reason a fixed column set cannot hold them |
| Deletion policy | §2 | `account.status` replaces `is_active` in the sentence about deactivation |
| Account status | §3.1 `account` | `is_active BOOLEAN NOT NULL DEFAULT true` **removed**; `status VARCHAR(12) NOT NULL DEFAULT 'ACTIVE'` added |
| Token version | §3.1 `account` | `token_version INTEGER NOT NULL DEFAULT 0` added |
| Account constraints | §3.1 `account` | `ck_account_status` (`status IN ('ACTIVE','SUSPENDED','DEACTIVATED')`); `ck_account_token_version` (`token_version >= 0`) |
| Account index | §3.1 `account` | `ix_account_role_active (role, is_active)` replaced by `ix_account_role_status (role, status)` |
| Account notes | §3.1 `account` | Four notes: no `is_active` column, what `token_version` is for, the three states and their allowed transitions, and that Django's permission tables are still unused |
| Approval columns | §3.2 `customer_profile` | `approval_status VARCHAR(20) NOT NULL DEFAULT 'NOT_REQUIRED'`; `reviewed_by_id BIGINT NULL` FK `account.id` ON DELETE SET NULL; `reviewed_at TIMESTAMPTZ NULL`; `rejection_reason TEXT NULL` |
| Approval constraints | §3.2 `customer_profile` | `ck_customer_profile_approval_status`, `ck_customer_profile_approval_individual`, `ck_customer_profile_approval_decided`, `ck_customer_profile_rejection_reason` |
| Approval index | §3.2 `customer_profile` | `ix_customer_profile_approval (approval_status, updated_at DESC)` |
| Approval referential action | §3.2 `customer_profile` | `reviewed_by_id` → `account.id`, ON DELETE SET NULL, ON UPDATE RESTRICT |
| Approval notes | §3.2 `customer_profile` | Four notes: approval is a property of the profile not the account; a rejected profile keeps `BUSINESS`; resubmission clears the reviewer fields and the history lives in `audit_log`; a rejected upgrade reverts to `INDIVIDUAL` |
| Refresh token becomes session scoped | §3.22 `refresh_token` | `account_id` replaced by `session_id BIGINT NOT NULL` FK `session.id` ON DELETE CASCADE |
| Refresh token columns dropped | §3.22 `refresh_token` | `family_id`, `user_agent` and `ip_address` removed |
| Refresh token reasons | §3.22 `refresh_token` | `ck_refresh_token_revoked_reason` widened from 7 to 13 values, adding `SESSION_REVOKED`, `PASSWORD_RESET`, `EMAIL_CHANGED`, `ACCOUNT_SUSPENDED`, `IDLE_TIMEOUT` and `ABSOLUTE_TIMEOUT` |
| Refresh token indexes | §3.22 `refresh_token` | `ix_refresh_token_family` and `ix_refresh_token_account` replaced by `ix_refresh_token_session (session_id, expires_at)` |
| Refresh token notes | §3.22 `refresh_token` | The session is the family; reuse revokes one session; device metadata moved to `session` |
| Session table | §3.24 `session` (new) | 14 columns: `id`, `account_id`, `started_at`, `last_used_at`, `idle_expires_at`, `absolute_expires_at`, `device_label`, `user_agent`, `ip_address`, `revoked_at`, `revoked_reason`, `revoked_by_id`, `created_at`, `updated_at` |
| Session constraints | §3.24 `session` | `ck_session_deadlines_ordered`, `ck_session_absolute_window` (`<= started_at + INTERVAL '7 days'`), `ck_session_idle_window` (`<= last_used_at + INTERVAL '1 day'`), `ck_session_revoked_complete`, `ck_session_revoked_reason` (13 values), `ck_session_started_not_future` |
| Session indexes | §3.24 `session` | `ix_session_account_live (account_id, started_at DESC) WHERE revoked_at IS NULL`; `ix_session_deadline (absolute_expires_at, idle_expires_at)` |
| Audit table | §3.25 `audit_log` (new) | 15 columns: `id`, `actor_account_id`, `actor_role`, `action`, `target_type`, `target_id`, `target_label`, `outcome`, `reason`, `previous_values`, `new_values`, `ip_address`, `user_agent`, `request_id`, `created_at`; no `updated_at` |
| Audit constraints | §3.25 `audit_log` | `ck_audit_log_action_format`, `ck_audit_log_target_type`, `ck_audit_log_outcome`, `ck_audit_log_values_object`, `ck_audit_log_failure_changed_nothing`, `ck_audit_log_no_secrets` |
| Audit indexes | §3.25 `audit_log` | `ix_audit_log_actor`, `ix_audit_log_target`, `ix_audit_log_action`, `ix_audit_log_failures (created_at DESC) WHERE outcome = 'FAILURE'` |
| Permission table | §3.26 `admin_permission` (new) | 8 columns: `id`, `account_id`, `permission_code`, `effect`, `granted_by_id`, `reason`, `created_at`, `updated_at` |
| Permission constraints | §3.26 `admin_permission` | `ck_admin_permission_code_format`, `ck_admin_permission_effect`, `ck_admin_permission_not_self_grant`; unique `uq_admin_permission_account_code (account_id, permission_code)` |
| Permission indexes | §3.26 `admin_permission` | `ix_admin_permission_code (permission_code)` |
| Token table | §3.27 `account_token` (new) | 11 columns: `id`, `account_id`, `purpose`, `token_hash`, `payload`, `expires_at`, `consumed_at`, `requested_by_id`, `requested_ip`, `created_at`, `updated_at` |
| Token constraints | §3.27 `account_token` | `ck_account_token_hash`, `ck_account_token_purpose`, `ck_account_token_expiry`, `ck_account_token_short_lived` (`<= created_at + INTERVAL '15 minutes'`), `ck_account_token_payload`; unique `uq_account_token_hash` |
| Token indexes | §3.27 `account_token` | `ix_account_token_account_purpose`, `ix_account_token_expiry` |
| Rotation rewritten | §4.8 | Eight steps, session-aware: the session is loaded with the token, a reuse revokes that session only, the three deadlines are checked separately, rotation moves the idle deadline and never the absolute one |
| Sign-in transaction | §4.9 (new) | Five steps, creating the session and its first token in one transaction |
| Reset and email change | §4.10 (new) | Five steps, including the conditional-update single-use rule, the assisted reset, and the delivery-failure rule |
| Hot queries | §5.1 | Nine rows added or replaced: refresh by session, session list, expiry sweep, permission check, business review queue, token lookup, three audit reads |
| Index summary | §5.2 | Eleven rows added or corrected, including the `ix_account_role_status` rename |
| Security controls | §6 | Four rows added: single-use token ends its session, the token version, a stored denial, an audit row per action |
| Assumptions amended | §9 | A11, A24, A32, A37, A38 |
| Assumptions added | §9 | A39 to A47: reset for all actors, one `account_token`, three states, token version, audit trail, `admin_permission`, business approval, no grace window, guest availability |
| Decisions resolved | §10 | R10 to R18 added, and R9 moved back into sequence |
| Open decisions | §11 | Rewritten: five open product questions and two documentation gaps, each with what it would change |
| Validation counts | §12 | 27 tables, 45 relationships, 45 FK columns; rows 21 to 25 added for the new invariants |
| Traceability | §13 | Rule 28 rewritten for sessions; a trace table from R10 to R17 to their tables; the statement that no rule number outside the quoted RBv2 set is used |
| Scope note | §14 | The v1.2 additions named |

### 3.2 `docs/database/data-dictionary.md`

| Change | Section | Exact element |
| --- | --- | --- |
| Version and counts | header | `Design version` 1.2; `Revision` 5; `Tables documented` 27; `Columns documented` 324 |
| Account columns | §1 `account` | `status` and `token_version` rows replace `is_active` |
| Approval columns | §2 `customer_profile` | `approval_status`, `reviewed_by_id`, `reviewed_at`, `rejection_reason` |
| Refresh token columns | §22 `refresh_token` | `session_id` replaces `account_id`; `family_id`, `user_agent`, `ip_address` removed; the reason list widened to 13 values |
| Session | §24 `session` (new) | 14 columns, six rules, connections |
| Audit trail | §25 `audit_log` (new) | 15 columns, three rules, connections |
| Permissions | §26 `admin_permission` (new) | 8 columns, two rules, connections |
| Account tokens | §27 `account_token` (new) | 11 columns, three rules, connections |
| Renumbered | §28 and §29 | The old §24 "Status and type values" and §25 "Glossary" |
| Glossary | §29 | Five terms added: session, token version, audit trail, permission grant, account token. Three amended: reuse detection, soft deactivation, token family removed |

### 3.3 `docs/database/ERD.md` and `docs/database/ERD.png`

| Change | Section | Exact element |
| --- | --- | --- |
| Version and counts | header | `Design version` 1.2; `Revision` 5; `Entities` 27 tables; the status note points at the five open questions |
| Relations | §1 Mermaid block | One replaced (`ACCOUNT ||--o{ REFRESH_TOKEN` becomes `SESSION ||--o{ REFRESH_TOKEN`) and nine added: account to session, session revoked by account, account reviews profile, account acts on the audit trail, two permission edges, two token edges |
| Entity blocks | §1 Mermaid block | Four added: `SESSION`, `AUDIT_LOG`, `ADMIN_PERMISSION`, `ACCOUNT_TOKEN`. Three amended: `ACCOUNT` (`status`, `token_version`), `CUSTOMER_PROFILE` (four approval fields), `REFRESH_TOKEN` (`session_id`, three fields removed) |
| Entity overview | §2 | Rows 24 to 27 |
| Relationships | §3 | Row 33 replaced; rows 38 to 45 added, so the table lists 45 |
| Assumptions | §5 | A11, A24, A32, A37 and A38 amended; A39 to A47 added |
| Regeneration command | §6 | Pinned to `npx --yes @mermaid-js/mermaid-cli@10.9.1 -i ERD.mmd -o ERD.png -b white -s 4`, with a line saying the old `-w 4000` flag is gone and why the version is pinned: 12.x changes the default theme and the entity layout |
| Rendered image | `docs/database/ERD.png` | Re-rendered from the updated Mermaid block, 3136 by 2464 at scale 4, white background. Inspected: 27 entity boxes render, the four new ones are present, no overlapping clusters |

## 4. Change map: architecture package

### 4.1 `docs/architecture/authentication-authorization.md`

| Change | Section | Exact element |
| --- | --- | --- |
| Decision note | preamble | Records the owner's answers of 9 December 2026 and points at the sections that carry them |
| Requirement table | §2 | "A stolen credential must not stay useful" now says a replay ends that device's session; the storage row names `session` plus `refresh_token`; revocation is by session |
| Sign in | §3.1 | Step 3 creates a session with its two deadlines and device description, then the first token; step 5 writes a `SIGN_IN_FAILED` audit row |
| Refresh | §3.2 | Nine steps: session loaded with the token, reuse revokes one session, three deadlines distinguished, rotation moves the idle deadline only |
| Sign out | §3.3 | Revokes the session, not a family; other devices stay signed in |
| Session end table | §3.4 | Rewritten with 13 rows, including reset, email change, session revocation by the customer, suspension, idle and absolute timeouts |
| No grace window | §4 | The owner's decision stated, with the client's cross-tab single flight and the rule that a rotated token is never reused |
| Client behaviour | §5.3 | The cross-tab lock and the "treat ambiguity as expiry" rule |
| Token settings | §7.1 | Four rows added: `SESSION_IDLE_WINDOW`, `SESSION_ABSOLUTE_WINDOW` and, at the time, one lifetime per account-token purpose. The two per-purpose lifetimes were later replaced by the single `ACCOUNT_TOKEN_LIFETIME` under `AQ-16`, which is what section 7.1 now carries. The token version row lists all six raising events, and an account-states row was added |
| Cookie settings | §7.2 | `Max-Age` described as the session's absolute deadline |
| Password policy | §8.1 | The reset row is now in scope for every actor with an assisted reset available |
| Audit logging | §8.7 | Rewritten: rows in `audit_log`, append only, `ck_audit_log_no_secrets`, the action catalogue in one module |
| Alternative compared | §9 | Family language replaced with session language; storage row says one session row plus one token row per refresh |
| Actors | §10.1 | Super Admin row extended; the business-approval paragraph added, saying approval is not a role |
| Permission classes | §10.2 | `HasAdminPermission` added |
| Permission resolution | §10.2a (new) | Seven numbered rules: baseline, subtract `DENY`, add `ALLOW`, refused rows, no control bypassed, Super Admin implicit, who may write |
| Access matrix | §10.3 | Eight rows added or replaced: business applications, own sessions, own password, audit trail, administrator permissions, administrator accounts, customer account states |
| Escalation rules | §11 | Items 9, 10 and 11 added: a permission row cannot create a capability, cannot bypass a control, and is itself audited |
| Guest access | §12 | Item 8 no longer claims the database has no session table |
| Checklist | §13 | Sign out, session list, password reset, email change, reset disclosure and assisted reset rows added or replaced |
| Decisions | §14 | Rewritten as thirteen resolved decisions and five open questions, with the two documentation gaps |
| Implementation order | §15 | Item 2 now covers the session and refresh services together |

### 4.2 `docs/architecture/architecture-decisions.md`

| Change | Section | Exact element |
| --- | --- | --- |
| Index | §2 | Six rows added, AD-30 to AD-35, each marked approved by the owner on 9 December 2026 |
| AD-25 | §AD-25 | Title changed to "a reuse ends the session"; the decision is recorded as amended by AD-30; the consequences describe `session_id` and the absence of a grace window |
| AD-30 | new | A session entity, one per device, with the options considered and the two deadlines |
| AD-31 | new | Three account states and a token version, with the blacklist option rejected |
| AD-32 | new | One append-only audit trail with two approved JSONB columns |
| AD-33 | new | Per-administrator `ALLOW` and `DENY` over the role baseline |
| AD-34 | new | Password reset by email for every actor, and one `account_token` table |
| AD-35 | new | Business approval lives on the customer profile |

### 4.3 `docs/architecture/backend-modules.md`

| Change | Section | Exact element |
| --- | --- | --- |
| Responsibility | §4.1 `accounts` | Extended to sessions, account tokens, permissions and the audit trail |
| Main features | §4.1 `accounts` | Seven bullets added or rewritten: sessions, revocation, the session list, recovery, email change, business approval, permissions and audit |
| Entities owned | §4.1 `accounts` | `account`, `customer_profile`, `address`, `session`, `refresh_token`, `account_token`, `admin_permission`, `audit_log` |
| APIs exposed | §4.1 `accounts` | The new endpoints named |
| Business rules | §4.1 `accounts` | Rules 5 to 14 rewritten or added: three states, the session, rotation, reuse, the six raising events, `account_token`, hashes only, approval, permissions, audit |
| Entity ownership | §5 | Rows 24 to 27 added |
| Service catalogue | §8 | Nine functions added (`revoke_session`, `revoke_all_sessions`, `request_password_reset`, `confirm_password_reset`, `request_email_change`, `confirm_email_change`, `change_password`, `submit_business_application`, `review_business_application`, `set_account_status`, `set_admin_permission`, `effective_permissions`, `record_audit`), and `sign_in`, `rotate_refresh_token` and `revoke_family` rewritten or replaced |

### 4.4 `docs/architecture/api-architecture.md`

| Change | Section | Exact element |
| --- | --- | --- |
| Actors | §4 | The Admin and Super Admin rows describe the permission layer and the new capabilities |
| Refresh failure | §4 | "The family is gone" becomes "the session is gone" |
| Auth endpoints | §9.1 | `auth/refresh/` and `auth/logout/` rewritten; eight rows added: `auth/logout-all/`, `GET auth/sessions/`, `DELETE auth/sessions/{id}/`, `auth/password/reset/`, `auth/password/reset/confirm/`, `auth/email/change/`, `auth/email/change/confirm/`, `auth/admin/{id}/password-reset/`; `auth/password/change/` rewritten |
| Profile endpoints | §9.2 | Two rows added: `POST me/business-application/` and `GET me/business-application/` |
| Administration | §9.9 | `PATCH customers/{id}/` now sets `status`; five rows added: the review queue, approve, reject, administrator permissions, the audit trail read |
| Count | §9 | 47 endpoints to 62 |

### 4.5 `docs/architecture/key-workflows.md`

| Change | Section | Exact element |
| --- | --- | --- |
| Workflow title | §8 | "Sign-in, sessions, token refresh and recovery" |
| Sequence diagram | §8.1 | Session creation, session-scoped rotation, idle deadline moved and absolute deadline untouched, reuse revoking one session |
| Transaction reasoning | §8.2 | The session's idle deadline joins the commit |
| Replay outcome | §8.3 | That device only; the cross-tab single flight; no grace window |
| Session end table | §8.4 | Eight rows |
| Password reset | §8.6 (new) | Six steps, including the conditional update and the assisted reset |
| Email change | §8.7 (new) | Four steps, with the address read from the token row |
| Cross-workflow table | §10 | Three rows updated for sessions |
| Open points | §12 | Rows 4 to 8 added: one contact person, closure with an open document, forced first password change, audit read grantability, compromised-password check |

### 4.6 `docs/architecture/architecture-overview.md`

| Change | Section | Exact element |
| --- | --- | --- |
| Version | header | Package v1.2, version 1.2, depends on database revision 5 with 27 tables and 45 foreign keys |
| Change log | "Changes in version 1.2" (new) | Eight numbered changes, each naming where it lands |
| Approved decisions | §6 | A19 to A24 added |
| Unresolved decisions | §12 | O1 row updated; O10 to O14 added for the five open questions |
| Findings | §13 | F4 added: the ERD regeneration command did not work and is corrected |
| Reading order | §14 | 23 tables to 27 tables |

### 4.7 `docs/architecture/ERD-architecture-mapping.md` and `docs/architecture/system-diagrams.md`

| Change | Section | Exact element |
| --- | --- | --- |
| Version | header | Revision 5, 27 tables, 45 foreign keys |
| Mapping rows | §3 | Rows 24 to 27 added, each with its owner, what crosses the boundary and the constraint it imposes |
| Counts | §3 | 27 tables; `accounts` owns 8 |
| Foreign key counts | §6 | 45 foreign keys, 23 of them crossing a module boundary |
| Consistency statement | §8 | 27 tables, each with exactly one owner |
| Diagram label | `system-diagrams.md` §7 | "Models 27 tables across 9 modules" |

## 5. Change map: use case package

| Document | Section | Exact element |
| --- | --- | --- |
| `accounts-authentication-use-case-specification.md` | header | Package v1.1, version 1.1, dependencies at v1.2 and AD-01 to AD-35 |
| same | §4 | A paragraph stating the status of every `D-nn`, `C-nn` and `Q-nn` reference in the catalogue |
| same | §2 | The business approval row names the four columns; the account status paragraph describes three states |
| same | §5 | The audit paragraph names `audit_log`; the conflict markers in the business eligibility table and the access tables are replaced by the columns that carry them |
| same | UC-AA-01 | "One live refresh token family" becomes "one live session with its first refresh token" |
| same | UC-AA-02, UC-AA-03 | Approval columns named; the audit step names `audit_log`; the "more information" branch writes an audit note |
| same | UC-AA-07 | The lost-response branch records the owner's no-grace-window decision |
| same | UC-AA-08 | The empty-list branch replaces the "schema cannot answer" branch |
| same | UC-AA-09, UC-AA-12 | Session language and the token version |
| same | UC-AA-13 | `account_token` named, `EMAIL_CHANGED` as the revocation reason, the email path recorded as a dependency |
| same | UC-AA-14, UC-AA-15 | Approval columns named; the rejected-upgrade branch records the owner's answer |
| updated | UC-AA-16 | Closure is refused while a Pending Order or an Unpaid Invoice exists, the reason is stated, and a pending order is cancelled only on the customer's explicit confirmation (A-15, Q-12) |
| updated | UC-AA-17 | A new administrator must change the temporary password at first sign-in (A-16, Q-13) |
| same | UC-AA-18 | `admin_permission` named |
| same | UC-AA-20 | Both reset paths in scope |
| same | UC-AA-21 | `audit_log` named, append only |
| same | UC-AA-22 | Availability definition marked answered |
| same | §14 validation | The conflict row now records that C-01 to C-08 are resolved |
| `decision-and-conflict-register.md` | header | Version 1.1; contents 60 decisions, 20 answers, 11 conflicts (all resolved), 19 question IDs (all answered) |
| same | §2.2 (new) | Thirteen answer rows, A-01 to A-13, each with the artifact that carries it, and the note that two answers departed from the recommendations |
| same | C-01 to C-11 | A "Resolution, 9 December 2026" row added to each conflict record, naming the columns and constraints, or the reason it stays open |
| same | §4.1 (new) | The status of all nineteen question IDs in one table |
| `permission-matrix.md` | §2 rows C and D | The approval and account-status axes name the real columns |
| same | §5 | Session revocation language; the token version named |
| same | §6 | The three states described |
| same | §8 | `admin_permission.effect` named |
| same | §10 validation | Row 9 rewritten to check that every row names the column carrying its resolved conflict |
| `traceability-matrix.md` | §1 | The baseline gap, closed on 9 December 2026 |
| same | §4 | Twelve use-case rows updated to name the real tables and columns instead of conflict markers |
| same | §5 | The token-version row names `account.token_version` |
| same | §6 | The conflict list becomes a resolution list, each with the column that carries it |
| same | §8 | NFR-AA-08 names `audit_log` |
| same | §9 validation | Row 4 now lists the ten new entities and records that C-01 to C-08 are resolved |

## 6. Placeholders replaced

Every placeholder that stood in for an undecided element is now a named element. This is the full list.

| Placeholder as it stood | Where it was | Replaced by |
| --- | --- | --- |
| "the business approval status on `customer_profile` (absent from v1.1, conflict C-01)" | permission matrix §2 row C | `customer_profile.approval_status`, `reviewed_by_id`, `reviewed_at`, `rejection_reason` |
| "`account.is_active`, `refresh_token.revoked_at`, `account.token_version` (absent from v1.1, conflict C-06)" | permission matrix §2 row D | `account.status`, `account.token_version`, `session.revoked_at` |
| "the audit entity (C-02)" | traceability matrix §4 and §8 | `audit_log` |
| "a custom permission table (C-03)" | traceability matrix §4 | `admin_permission` |
| "a verification token (C-08)" | traceability matrix §4 | `account_token` with `purpose = 'EMAIL_CHANGE'` |
| "`refresh_token` grouped by `family_id`; `last_used_at` and a device label are absent (C-04)" | traceability matrix §4 | `session` with `started_at`, `last_used_at`, `device_label`, `ip_address` |
| "not representable in v1.1 (C-01)" | specification §2, three rows | `customer_profile.approval_status` |
| "the v1.1 schema has no audit entity" | specification §5 | `audit_log`, append only |
| "the v1.1 schema cannot store the approval status: conflict C-01" | specification UC-AA-02 | `customer_profile.approval_status` |
| "no verification token entity exists in v1.1: conflict C-08" | specification UC-AA-13 | `account_token` |
| "v1.1 has no storage for custom permissions: conflict C-03" | specification UC-AA-18 | `admin_permission` |
| "self service reset is declared out of scope in architecture v1.1" | specification UC-AA-20 | In scope for every actor, with an assisted reset |
| "v1.1 stores no last used time and no device label: conflict C-04" | specification UC-AA-08 | `session.last_used_at` and `session.device_label` |
| "the token version cannot be raised because v1.1 has no such column" | specification UC-AA-12 | `account.token_version`, raised in the same transaction |
| "one live refresh token family" | specification UC-AA-01 | One live session with its first refresh token |
| "no session table" | database assumption A11 and A32 | The `session` table, described as authentication state only |
| "`is_active` on `account`" | database assumption A24, architecture §6 | `account.status` |
| "`family_id`" | refresh token, rotation, sign-in, key workflows, architecture §9 | `session_id` |

## 7. What did not change

Stated so that the absence of a change is not mistaken for an oversight.

1. **No business rule changed.** Prices, VAT at 14 percent, reservation at placement, deduction at confirmation, quotation conversion, refund rules, invoice immutability, and the guest rules are exactly as they were.
2. **Two role values remain.** Super Admin is still `is_superuser` on an `ADMIN` account. Per-administrator permissions are a separate table, not a third role.
3. **The access token still carries no role.** It carries the account id, the session identifier, the token version and the two times, and the role is read from the row on every request. The session check that goes with the identifier is `authentication-authorization.md` section 17.
4. **No code, migration or SQL was written.** The database package describes a design. Nothing was executed against a database.
5. **The requirements baseline was committed in the second pass.** A-20 and C-09 superseded A-08 the same day, and the file is at `docs/project-management/toolhub-requirements-v2.md`, verbatim as supplied.
6. **The five product questions were answered in the second pass.** One contact person, closure with an open document, forced first password change, audit read grantability and the compromised-password check are A-14 to A-19, recorded in `database-schema.md` section 11 and in the register. C-10 and C-11 are both resolved: the sensitive-operation list was approved and the baseline now carries 28 rules.
7. **Both documentation gaps are closed.** C-09 closed when the baseline was committed at `docs/project-management/toolhub-requirements-v2.md`. C-10 closed when the project owner approved the six-part sensitive-operation list, now defined in `authentication-authorization.md` section 16. C-11 closed when the baseline was revised in place to version 3 with BR-26 to BR-28, so section 13 of the database package traces 28 rules the file actually carries.

## 8. Validation performed on this map

| # | Check | Result |
| --- | --- | --- |
| 1 | Every answer A-01 to A-13 appears in section 2, and the reactivation row names the contract decisions behind it | Passed, thirteen answer rows and one contract-decision row |
| 2 | Every change in sections 3 to 5 names a file and a section | Passed |
| 3 | Every schema change names the table, column, type, nullability, constraint and index it touches | Passed for the ten new columns, the four new tables and the one renamed index |
| 4 | Every placeholder in section 6 has been replaced in the file it came from | Passed; the placeholder strings no longer appear in any package document except this map, where they are quoted as the record of what changed |
| 5 | No document in the package still describes the session as a token family | Passed. The remaining uses of "family" are in this map and in the register's evidence fields, where they describe what the earlier revision said |
| 6 | The table and column counts agree across the database documents | Passed. 27 tables and 45 foreign keys in `database-schema.md`, `ERD.md` and `ERD-architecture-mapping.md`; 324 columns in `data-dictionary.md` |
| 7 | The architecture documents and the schema agree on every new element | Passed for `session`, `audit_log`, `admin_permission` and `account_token`, each named in both packages with the same constraints |
| 8 | The use case documents agree with both packages | Passed. Every conflict marker that pointed at a missing element now names the element |

## 9. The independent review of 10 December 2026

The review recorded in `decision-and-conflict-register.md` section 7 corrected thirty-one findings inside this package and referred one to the architecture and contract packages. This table is the map from each group of corrections to the places they landed, in the same shape as the rest of this document.

| Group | Findings | What changed | Files and sections |
| --- | --- | --- | --- |
| Session behaviour | RF-01 | The `sid` claim, the per-request session check and the immediate effect of a revocation | Specification 5.1 and 5.2, UC-AA-05 BR3 and E5, UC-AA-09 BR4, `permission-matrix.md` section 7 |
| Revocation reasons | RF-03, RF-04, RF-05 | `SESSION_REVOKED` for a session-list revocation, `ACCOUNT_SUSPENDED` for a suspension, `PASSWORD_RESET` for a reset, and the reasons with no producer recorded | UC-AA-09, UC-AA-19, UC-AA-20, `permission-matrix.md` section 7, `traceability-matrix.md` 6.4 |
| Reactivation | RF-02, RF-13, RF-14, RF-30 | UC-AA-25 rewritten on the two-call endpoint with the `REACTIVATION` token, moved to Group 5, drawn in diagram 3, and its decisions cited correctly | Specification sections 4 and 10, `use-case-diagrams.md` 5 and 9, this map's section 2 |
| Password gate | RF-07 | A new cross-cutting section, a sign-in flow for a temporary password, and the mechanism named in the creation flow | Specification 5.7, UC-AA-04 A6 and BR8, UC-AA-17 A3 |
| Assisted reset | RF-06, RF-29 | The Super Admin triggers a reset and never sets or sees a password; the mailer named as a supporting actor | UC-AA-20, UC-AA-13 |
| Legal information change | RF-08 | The rule kept and the mechanism marked deferred, with the write refused as `FIELD_NOT_WRITABLE` | UC-AA-14, UC-AA-10, `permission-matrix.md` 5.1 and 5.2 |
| Business review | RF-09, RF-10 | Reject-with-reason replaces the paused application, resubmission has a flow, and reactivation of a deactivated customer is no longer an administrator action | UC-AA-02 A3, UC-AA-03 A2, A3 and E5 |
| Endpoints | RF-11 | Every operation named with its `API-nn` identifier and path from the approved contract | The API operations row of every use case that calls an endpoint |
| Counts and identifiers | RF-12, RF-15, RF-20, RF-21, RF-22 | Twenty five use cases, sixty decisions, and the headings and counts that stated otherwise | Specification 14, `traceability-matrix.md` 2.1, 6.2, 7.4, 8 and 9, `permission-matrix.md` 8.2, this package's README |
| Error and reason vocabulary | RF-24, RF-25, RF-26 | The right code for a missing credential, the whole closed reason set in the refresh flow, and 404 for a session that is already gone | Specification 5.6 and UC-AA-22 E4, UC-AA-07 E2, UC-AA-09 E2 and E3 |
| Residual statements | RF-16, RF-17, RF-18, RF-19, RF-23, RF-27, RF-28, RF-31 | The status cells, the C-10 and C-02 and C-07 and C-11 and email sentences, the two flags, the version typo and the guest-cart API row | Register D-11 and D-14, specification 2.1, 5.1 and UC-AA-01, `traceability-matrix.md` 3, 4 and 9, `permission-matrix.md` 11, UC-AA-20, UC-AA-23 |
| Referred upward | RF-32 | Nothing here; the two contradictions are in the approved architecture and contract | `authentication-authorization.md` section 2 against section 17, API-014 |

## 10. The version bump of 10 December 2026

The RF-32 corrections were made inside two approved packages without a version change, and the two packages now carry the versions that record them. `decision-and-conflict-register.md` section 8 says why; the table below lists every file the bump touched, so the change can be checked without a search.

| Document | Element | Change |
| --- | --- | --- |
| `docs/architecture/`, eight documents | header table | `Package` v1.3 to v1.3.1 and `Version` 1.3 to 1.3.1 |
| `docs/architecture/architecture-overview.md` | status note, section 1, changes list | The status note and section 1 state v1.3.1, and a "Changes in version 1.3.1" section records the bump |
| `docs/api/`, five documents | header table | `Package` v1.0 to v1.1.1 and `Version` 1.0 to 1.1.1 |
| `docs/api/api-contract-specification.md` | section 1, sections 4, 11 and 13 | A version note records the bump, and the three statements about the architecture package cite v1.3.1 |
| `docs/use-cases/README.md` | header table | The baseline row cites Architecture Design Package v1.3.1 |
| `docs/use-cases/accounts-authentication-use-case-specification.md` | header table, section 14 | The dependency row cites v1.3.1 and v1.1.1, and two validation rows cite the same |
| `docs/use-cases/decision-and-conflict-register.md` | header table, section 7, section 8 | The scope row and the section 7 lead cite the new versions, and section 8 records the bump |
| `docs/use-cases/decision-change-map.md` | this section | The bump itself |
| `tools/check_docs.py` | the version check | The check accepts a patch version, and it now covers the API contract package |

No document's content changed in this bump. The text of both packages is the text the owner approved.

**No business rule changed in this pass either.** Every correction either applies an approved decision, an owner answer or a contract decision, or removes a sentence that contradicted one.
