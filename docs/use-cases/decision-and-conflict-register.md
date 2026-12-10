# ToolHub Decision and Conflict Register: Accounts and Authentication

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `decision-and-conflict-register.md` |
| Package | Use Case Design Package (Accounts and Authentication) v1.4 |
| Version | 1.4 |
| Status | **Approved** by the project owner on 10 December 2026, at version 1.4 after the independent review recorded in section 7 |
| Date | 10 December 2026 |
| Contents | 60 design decisions, 20 owner answers of 9 December 2026, 11 conflicts (all resolved), 19 question IDs (all answered), 32 review findings of 10 December 2026 (31 corrected here, 1 referred to the architecture and contract packages), and the version bump of 10 December 2026 in section 8 |
| Scope | The decision record for this phase. No implementation. The database package was updated to v1.2 and the architecture package to v1.3.1 to carry the answers recorded here |

## 1. How to read this register

Three registers, kept apart because they carry different authority:

| Register | Meaning | Who decides | What it changes |
| --- | --- | --- | --- |
| **D-nn, approved decisions** | A decision that is already approved. This package applies it, and does not reopen it | Nobody. It is applied as given | Nothing. It is the basis of the use cases |
| **C-nn, conflicts** | A requirement that the approved v1.1 packages cannot satisfy. Both sides are preserved, the impact is stated, and options are given | The project owner | A database or architecture revision, if the owner chooses an option |
| **Q-nn, open questions** | Something the grounding does not answer: a business policy, a scope boundary, or a gap that only the owner can close | The project owner | The affected use case step, once answered |

A conflict is not a mistake in the v1.1 packages. Several of them exist because this phase adds requirements the packages were never asked to support, and the honest response is to say so rather than to assume the schema contains a field it does not. Where the two documents disagree with each other rather than with the brief, that is said too.

**Every option below was a proposal for the owner, and the owner's answers have since been applied.** The database and architecture packages were revised to v1.2 to carry them, as the header row and section 2.2 record. A resolution row is therefore the record of what was applied and where, and an option list is the record of what was considered.

## 2. Register D: approved decisions applied

Source abbreviations: **G1** to **G7** are the seven groups of the phase brief, **§5** is the session management section of the brief, **G4** also carries the authorization rules. Every decision below is applied in the use case specification and, where it concerns access, in the permission matrix. A dash, `—`, means not applicable: a package-wide decision that is not tied to a single one of the seven groups.

| ID | Approved decision | Source | Applied in | Status |
| --- | --- | --- | --- | --- |
| D-01 | Public registration creates Customer accounts only. It can never create an Admin or a Super Admin | G1 | UC-AA-01, UC-AA-02, matrix 5.2 | Applied |
| D-02 | A business registration creates one account with `role = 'CUSTOMER'` and one `BUSINESS` profile in `PENDING_REVIEW` | G1 | UC-AA-02 | Applied. `customer_profile.approval_status` stores it (C-01 resolved) |
| D-03 | Email and password are the registration credentials. No email verification at registration. An individual account is Active immediately | G1 | UC-AA-01 | Applied |
| D-04 | Account and profile creation are one atomic operation. Any failure rolls back the whole registration | G1 | UC-AA-01, UC-AA-02 | Applied |
| D-05 | A pending business customer signs in and uses ordinary customer functionality. Business privileges are withheld | G1, G4 | UC-AA-02, UC-AA-03, matrix 6 | Applied. Gating reads `customer_profile.approval_status` (C-01 resolved) |
| D-06 | A rejected business customer stays a business customer with status `REJECTED` and is never converted into an individual customer | G1 | UC-AA-02, UC-AA-03, matrix 6 | Applied. `approval_status = 'REJECTED'` (C-01 resolved) |
| D-07 | The login identifier is email and password only. No username login | G2 | UC-AA-04 | Applied |
| D-08 | Sign in verifies credentials and account status. A wrong email and a wrong password produce the same generic error | G2 | UC-AA-04 | Applied |
| D-09 | Hybrid JWT: access token in the body and in JavaScript memory, refresh token in a `Secure` `HttpOnly` cookie, refresh never in the body, no token in storage | G2 | UC-AA-04, UC-AA-07, spec 5.1 | Applied |
| D-10 | Sign out of the current device revokes that refresh session and clears the cookie and the memory token. Sign out of all devices revokes every session | G2 | UC-AA-05, UC-AA-06 | Applied |
| D-11 | An already issued access token stays usable until expiry, except for a suspended or deactivated account, which is rejected immediately, and except for sensitive operations | G2, G3 | UC-AA-05, UC-AA-06, UC-AA-19, matrix 7 | Applied. C-10 is resolved: the sensitive-operation list is `authentication-authorization.md` section 16, and section 17 closes the window entirely by validating the session on every request |
| D-12 | CSRF and cookie defence: `Secure`, `HttpOnly`, `SameSite`, Origin validation, CORS allowlist, POST only | G2 | UC-AA-04, UC-AA-05, UC-AA-07, spec 5.1 | Applied |
| D-13 | Access token lifetime is 15 minutes | G3 | UC-AA-07 | Applied |
| D-14 | Refresh idle timeout 1 day and absolute lifetime 7 days, whichever is reached first. Rotation does not reset the absolute limit, and the idle window extends only on a successful rotation | G3 | UC-AA-07 | Applied. `session.idle_expires_at` and `session.absolute_expires_at` store both deadlines (C-05 resolved) |
| D-15 | Rotation validates, issues a new pair, invalidates the old token and stores the new hash | G3 | UC-AA-07 | Applied |
| D-16 | A raw refresh token is never stored in the database | G3 | UC-AA-07, spec 5.1 | Applied |
| D-17 | Reuse of a rotated token revokes the affected family only, records a security event, requires re-authentication, and leaves other devices alone | G3 | UC-AA-07 | Applied |
| D-18 | Frontend refresh: proactive about a minute before expiry, reactive on a 401, single flight, cross tab coordination, no token persistence, paused while inactive | G3 | UC-AA-07 | Applied |
| D-19 | A failed refresh clears state, shows a session expired message and routes to Login | G3 | UC-AA-07 | Applied |
| D-20 | Recovery from a lost rotation response must be narrow and must not classify every retry as theft | G3 | UC-AA-07 E7 | Applied. No grace window; the client serialises (C-07 resolved by A-07) |
| D-21 | Only a Super Admin creates administrator accounts, and only an existing Super Admin creates another Super Admin | G4, G6 | UC-AA-17 | Applied |
| D-22 | Administrator authorization is the role baseline plus configurable custom permissions per account | G6 | UC-AA-18 | Applied. `admin_permission` (C-03 resolved) |
| D-23 | Custom permissions can restrict a permission the Admin baseline grants, and grant one it does not | G6 | UC-AA-18, matrix 8.1 | Applied. `admin_permission.effect` (C-03 resolved) |
| D-24 | Custom permissions never grant a Super Admin capability and never bypass a control or an invariant. Only a Super Admin manages them | G6 | UC-AA-18, matrix 8.3 | Applied as a design constraint |
| D-25 | An individual customer manages their own personal information and addresses | G5 | UC-AA-10, UC-AA-11 | Applied |
| D-26 | Password changes are handled through Security Settings | G5 | UC-AA-12 | Applied |
| D-27 | A customer can save multiple shipping addresses and select a default | G5 | UC-AA-11 | Applied |
| D-28 | Every order preserves its own shipping address snapshot | G5 | UC-AA-11 | Applied. Already provided by the `ship_*` columns on `sales_order` |
| D-29 | Strong password policy: adequate length, blocking of common or known compromised passwords where feasible, and login rate limiting | G1, G5 | UC-AA-01, UC-AA-12, UC-AA-20 | Applied. Django validators or an offline blocklist, no external service (A-19, Q-15 answered); validators in `authentication-authorization.md` 8.1 |
| D-30 | A password change revokes every refresh family and raises the token version | G5 | UC-AA-12, UC-AA-20 | Applied. `account.token_version` (C-06 resolved) |
| D-31 | An email change requires ownership verification of the new address, although registration does not | G5 | UC-AA-13 | Applied. `account_token` with the `EMAIL_CHANGE` purpose (C-08 resolved) |
| D-32 | A business customer can update contact and address information directly | G5 | UC-AA-14 | Applied |
| D-33 | A change to legal company information requires Admin approval | G5 | UC-AA-14 | Applied. `customer_profile.approval_status` and `audit_log` (C-01 and C-02 resolved) |
| D-34 | An individual customer may submit a Business Upgrade Request requiring Admin approval | G5 | UC-AA-15 | Applied. `customer_profile.approval_status` (C-01 resolved) |
| D-35 | Account closure deactivates the account and retains historical orders, invoices and legally required records | G5 | UC-AA-16 | Applied |
| D-36 | Account data and historical orders are retained. Accounts are deactivated, never deleted | G4, G5 | UC-AA-16 | Applied. Matches A24 |
| D-37 | Every administrator action is audited, not only the sensitive ones, with the actor, the action, the target entity and identifier, the time, the previous and new values, the outcome and a reason | G6 | UC-AA-03, 14, 17, 18, 19, 21, spec 5.3 | Applied. `audit_log` (C-02 resolved) |
| D-38 | Suspending an administrator revokes every refresh session and rejects protected requests immediately | G6 | UC-AA-19, matrix 7 | Applied |
| D-39 | A deactivated administrator account retains its historical actions and audit records | G6 | UC-AA-19 | Applied |
| D-40 | Reinstating a suspended administrator restores the account and its permissions, not its previous sessions | **Derived** from D-38 and D-39. The brief does not state it | UC-AA-19 A1 | Applied as a recommendation, not as an approved decision |
| D-41 | An administrator may recover access through Forgot Password | G6 | UC-AA-20 | Applied. `account_token` with the `PASSWORD_RESET` purpose (C-08 resolved) |
| D-42 | A Super Admin may assist a password reset for an administrator | G6 | UC-AA-20 | Applied. The Super Admin triggers a reset; the administrator completes it with a password of their own through the emailed token, and the Super Admin never sees the token or the password (`AQ-07`, C-08 resolved) |
| D-43 | A customer can view their active sessions and devices, with device information and last active time | §5 | UC-AA-08 | Applied. `session` (C-04 resolved) |
| D-44 | A customer can revoke a specific session | §5 | UC-AA-09 | Applied in the use case. Session identity is C-04 |
| D-45 | A customer can revoke the current session | §5 | UC-AA-09, UC-AA-05 | Applied |
| D-46 | A guest can view public listings, details, images, descriptions, categories and general availability only | G7 | UC-AA-22 | Applied |
| D-47 | A guest cannot see prices or exact quantities, cannot order or submit an RFQ, and cannot reach profiles, history, the dashboard or admin APIs | G7 | UC-AA-22, matrix 5.4 and 9 | Applied. Matches R10 and R11 |
| D-48 | A guest can add to a temporary guest cart. Guest checkout and guest RFQ submission are forbidden | G7 | UC-AA-23 | Applied. Matches A32 and O3 |
| D-49 | After a successful sign in or registration the guest cart is merged into the customer's cart | G7 | UC-AA-24 | Applied |
| D-50 | The merge handles duplicate products, allowed quantities, inactive products and stock constraints safely, and not every line merges unchanged | G7 | UC-AA-24 | Applied. Matches `key-workflows.md` 3.3 |
| D-51 | Individual and business customers share one baseline. Approved businesses gain privileges. The backend enforces authorization on every protected API and the frontend check is never the boundary | G4 | Spec 9, matrix 5 | Applied |
| D-52 | Guest is an anonymous actor and context, not a persisted role or account, and must still appear as an actor in the diagrams | G4, G7 | Spec 2.2, matrix 9, diagrams 1 and 7 | Applied |
| D-53 | Business privileges may include Business RFQ and Business Account Information. Approval introduces no special pricing, and bulk purchasing runs through RFQ | G4 | UC-AA-02, UC-AA-14, matrix 6 | Applied |
| D-54 | The session model supports user reference, session identifier, refresh hash, token family identifier, created, last used, expiry and revocation timestamps, device information and revocation reason, with minimised device metadata | §5 | UC-AA-08, matrix 2 | Applied. `session` and `refresh_token.session_id` (C-04 and C-05 resolved) |
| D-55 | Guest appears as an actor in the relevant use case diagrams | G4 | Diagrams section 1 | Applied |
| D-56 | Stock is reserved when an order is placed and deducted when the order is confirmed, and available stock is on hand minus reserved, so a placed order never drives availability below zero | — | `database-schema.md` section 10 S1, `inventory`, `stock_movement`, `ck_inventory_reserved_within_stock`, `ix_inventory_available` | Approved, 9 December 2026 |
| D-57 | Accepting a quotation creates the order, at the quoted prices | — | `sales_order.quotation_id` nullable and unique, `quotation.status`; `database-schema.md` section 10 R1 | Approved, 9 December 2026 |
| D-58 | Super Admin is `is_superuser` on an `ADMIN` account, and only a Super Admin creates administrators; escalation is prevented in the application layer, not by the column | — | `account.is_superuser`, `ck_account_role_staff`, `ck_account_superuser_staff`; `database-schema.md` section 10 R2 | Approved, 9 December 2026 |
| D-59 | The cart belongs to the customer, not to a session: a second sign-in shares the same cart, and signing out of one device does not empty it | — | `cart.customer_id` unique; `database-schema.md` section 10 R3; UC-AA-23, UC-AA-24 | Approved, 9 December 2026 |
| D-60 | Egyptian electronic invoicing is out of scope for v1.0, and invoice immutability and the void rule stay as specified | — | invoice tables unchanged; `database-schema.md` section 10 R4 | Approved, 9 December 2026 |

### 2.2 The project owner's answers of 9 December 2026

The owner answered the numbered batch in full on 9 December 2026, and answered the seven remaining items, Q-11 to Q-15 and conflict C-09, in a second pass the same day. Each answer is recorded here with the artifact that now carries it, so the record of what was decided and where it landed is in one place.

| # | Question | The owner's answer | Carried in |
| --- | --- | --- | --- |
| A-01 | Business approval status (Q-01) | Add it to the profile: a status, a reviewer, a time and a rejection reason. A rejected application may be corrected and resubmitted, and the status returns to `PENDING_REVIEW` with the earlier decision kept in the audit trail | `customer_profile` (4 columns, 4 constraints, 1 index), AD-35, UC-AA-02, UC-AA-03, UC-AA-14, UC-AA-15 |
| A-02 | Audit trail (Q-02) | One central table for every administrative action, success and failure, with the values before and after, and never a credential. The two JSONB columns are an approved exception to the no-JSONB convention | `audit_log`, AD-32, `authentication-authorization.md` section 8.7, UC-AA-21 |
| A-03 | Administrator permissions (Q-03) | `ALLOW` and `DENY` rows over the role baseline, from a catalogue defined in code that excludes Super Admin capabilities. `DENY` overrides the baseline, `ALLOW` adds beyond it, and neither bypasses a control or an invariant | `admin_permission`, AD-33, `authentication-authorization.md` section 10.2a, UC-AA-18 |
| A-04 | Token version (Q-04) | Add `account.token_version` | `account.token_version`, AD-31, UC-AA-06, UC-AA-12, UC-AA-19, UC-AA-20 |
| A-05 | Session entity (Q-05) | A session is its own entity: one session per device, refresh tokens belong to a session and rotate within it, idle one day, absolute seven days from creation, rotation does not reset the absolute window, and a reuse revokes that session only | `session`, `refresh_token.session_id`, AD-30, UC-AA-07, UC-AA-08, UC-AA-09 |
| A-06 | Verification token and email (Q-06) | One `account_token` table serves all three purposes, `EMAIL_CHANGE`, `PASSWORD_RESET` and `REACTIVATION`. Tokens are single use, purpose bound and stored as a hash, with one 15-minute lifetime from issuance for every purpose (`AQ-16`). SMTP becomes a real deployment dependency | `account_token`, AD-34, `key-workflows.md` sections 8.6 and 8.7, UC-AA-13, UC-AA-20 |
| A-07 | Lost refresh response (Q-07) | No backend grace window. The frontend keeps a single flight across tabs, an ambiguous failure is a session expiry, and a rotated token is never reused | `authentication-authorization.md` sections 4 and 8.3, `database-schema.md` section 4.8 |
| A-08 | Requirements baseline (Q-08) | Superseded the same day by A-20, which committed the baseline. Until then, trace to the RBv2 section 8 references as quoted and label any proposed identifier scheme explicitly as proposed | `traceability-matrix.md` sections 1, 2 and 7, `database-schema.md` section 13 |
| A-09 | Rejected application and resubmission (Q-09a) | A rejected business customer may resubmit; the status returns to `PENDING_REVIEW` and the history lives in the audit trail | `customer_profile` implementation notes, `audit_log`, UC-AA-02, UC-AA-03 |
| A-10 | Rejected upgrade (Q-09b) | The account stays `INDIVIDUAL` and the profile returns to individual with the company fields cleared. A rejected registration is distinguished from a rejected upgrade | `database-schema.md` section 3.2 notes, AD-35, UC-AA-15 |
| A-11 | Account states (Q-10a) | Three states, `ACTIVE`, `SUSPENDED` and `DEACTIVATED`, as a column. `is_active` cannot be the whole answer | `account.status`, `ck_account_status`, AD-31, UC-AA-19 |
| A-12 | Email change and sessions (Q-10b) | An email change revokes every session and raises the token version | `database-schema.md` section 4.10, `key-workflows.md` section 8.7, UC-AA-13 |
| A-13 | Guest availability (Q-10c) | Available quantity is on hand minus reserved, and a product reads as In Stock only when that figure is above zero | `database-schema.md` assumption A47, `ix_inventory_available`, UC-AA-22 |
| A-14 | Contact persons (Q-11) | Exactly one Contact Person per Business Customer for now. A second contact is a later schema change and is not part of this release | UC-AA-14 A2, `customer_profile` `contact_person_*` columns |
| A-15 | Account closure (Q-12) | Closure is refused while a Pending Order or an Unpaid Invoice exists, and the refusal states the reason. When a Pending Order exists the system offers cancellation and cancels only after the customer's explicit confirmation. Automatic cancellation is forbidden | UC-AA-16 A1 and its business rules, `database-schema.md` section 11 |
| A-16 | Temporary password (Q-13) | A new administrator must change the temporary password at first sign-in | UC-AA-17 A3, `database-schema.md` section 3.1 `account.password_changed_at` and decision R19, section 11 |
| A-17 | Administrator suspension (Q-14) | Only a Super Admin may suspend or deactivate an Admin | UC-AA-19, `permission-matrix.md` section 5.3 |
| A-18 | Audit read delegation (Q-14b) | A Super Admin may delegate the audit-log read permission to an ordinary administrator, every audit-log read is itself audited, and delegating any Super-Admin-only capability is forbidden | `permission-matrix.md` section 5.3 and the catalogue, UC-AA-18, UC-AA-21 |
| A-19 | Compromised passwords (Q-15) | No external breached-password service. Django's password validators or an offline blocklist only, and a password is never sent outside the system | UC-AA-01 E2, UC-AA-12, `authentication-authorization.md` section 8.1 |
| A-20 | Requirements baseline (C-09) | The original requirements baseline is committed to `docs/project-management/toolhub-requirements-v2.md` exactly as received, with its original identifiers preserved and no substitute identifier invented. It carries no requirement identifiers, so every citation keeps using its section and rule numbers | `docs/project-management/toolhub-requirements-v2.md`, `traceability-matrix.md` sections 1, 2 and 7 |

Two answers departed from this register's recommendations, and the owner's answer governs: password reset is in scope for **every** actor rather than administrators only (A-06), and account status is **three states** rather than one boolean (A-11).

### 2.1 Decisions that are derived rather than approved

Only one, and it is labelled so that it is not mistaken for the owner's words:

| ID | What was inferred | From | Risk if wrong |
| --- | --- | --- | --- |
| D-40 | Reinstatement does not restore previous sessions | D-38 revokes every session on suspension, and nothing in the brief says a reinstatement restores them. Restoring a revoked session would require storing a raw token, which D-16 forbids | Low. If the owner wanted sessions restored, the design would need a different session model, which C-04 already raises |
*This is the same D-40 as the row in Register D above: one decision, listed twice, here because it is the only derived decision. The identifier, the numbering and the total of 60 are unchanged.*

## 3. Register C: conflicts

Each conflict keeps both sides as evidence. The requirement is not edited down to fit the schema, and the schema is not edited to fit the requirement.

### C-01 The v1.1 schema cannot store a business approval status

| Field | Value |
| --- | --- |
| **Conflict** | The brief requires every business customer to carry an approval status of `PENDING_REVIEW`, `APPROVED` or `REJECTED`, and requires business privileges to depend on it. The approved schema has no such field |
| **Evidence, requirement side** | Phase brief G1 (business registration and review), G4 (business privileges), G5 (legal information approval, business upgrade). Decisions D-02, D-05, D-06, D-33, D-34 |
| **Evidence, schema side** | `docs/database/database-schema.md` section 3.2: `customer_profile` holds `customer_type` (`INDIVIDUAL` or `BUSINESS`), six company and contact columns, the preferred language and timestamps. Its three check constraints are `ck_customer_profile_type`, `ck_customer_profile_company_fields` and `ck_customer_profile_contact_reachable`. There is no status, no reviewer, no decision timestamp and no rejection reason. `docs/database/data-dictionary.md` describes the same table with the same columns |
| **Why it matters** | An approved business customer and a rejected one are identical rows. Four rules cannot be enforced or tested: business privileges withheld while pending, business privileges granted after approval, rejection retaining ordinary customer rights, and legal information changes needing approval. The permission matrix's business eligibility axis has nothing to read |
| **Affected artifacts** | UC-AA-02, UC-AA-03, UC-AA-14, UC-AA-15, `permission-matrix.md` section 6, `traceability-matrix.md` 6.3 |
| **Option A** | Add `approval_status VARCHAR(20) NOT NULL DEFAULT 'NOT_REQUIRED'` with a check constraint listing `NOT_REQUIRED`, `PENDING_REVIEW`, `APPROVED`, `REJECTED`, plus `reviewed_by_id`, `reviewed_at` and `rejection_reason`. One table changes, four columns, additive |
| **Option B** | A separate `business_application` table holding each submission and each decision, with the profile pointing at the current one. Supports resubmission history and multiple attempts, at the cost of a sixth accounts table and a join on every privilege check |
| **Option C** | Leave the schema and record the gap. Business privileges cannot be gated in this release |
| **Recommendation** | **Option A.** It is additive, it keeps one row per customer, it matches how every other approval in the system is modelled (a status column plus who decided and when), and every rule in the brief maps onto it. Option B is the right answer only if resubmission history must be kept as records, which is Q-09a |
| **Decision needed** | Yes, from the project owner. This is a database revision, so it belongs to a v1.2 of the database package, not to this one |
| **Resolution, 9 December 2026** | **Resolved, 9 December 2026: Option A, approved.** `customer_profile` gains `approval_status VARCHAR(20) NOT NULL DEFAULT 'NOT_REQUIRED'`, `reviewed_by_id BIGINT NULL` (FK `account.id` ON DELETE SET NULL), `reviewed_at TIMESTAMPTZ NULL` and `rejection_reason TEXT NULL`, with `ck_customer_profile_approval_status`, `ck_customer_profile_approval_individual`, `ck_customer_profile_approval_decided`, `ck_customer_profile_rejection_reason` and `ix_customer_profile_approval`. Resubmission returns the profile to `PENDING_REVIEW` and the earlier decision survives in `audit_log`. A rejected registration stays a business profile; a rejected upgrade returns the profile to `INDIVIDUAL`. Carried in `database-schema.md` section 3.2, `data-dictionary.md` section 2, AD-35, and UC-AA-02, UC-AA-03, UC-AA-14 and UC-AA-15. |

### C-02 There is no audit entity, and the brief makes audit logging mandatory for every administrator action

| Field | Value |
| --- | --- |
| **Conflict** | The brief requires every administrator action to be recorded with the actor, the action, the target, the time, the previous and new values, the outcome and a reason. No table exists to hold that record |
| **Evidence, requirement side** | Phase brief G6 (mandatory administrator audit logging, and the record contents). Decision D-37. Also G1: approval and rejection must be recorded in the audit log |
| **Evidence, schema side** | `database-schema.md` section 2, "What is deliberately absent": *"No audit table beyond `stock_movement`, because the requirements ask for stock integrity, not general auditing."* The table map in section 1.1 lists 23 tables and none is an audit table. Section 12 row 18 counts the assumptions and does not claim an audit trail |
| **Evidence, architecture side** | The architecture already assumes one. `architecture-decisions.md` AD-28 requires *"append-only audit rows for sign-in, administrative transitions, payments and refunds"*. `authentication-authorization.md` section 8.7 lists the events to record and states that *"Audit rows are append-only in the application: no endpoint updates or deletes them"*. So the architecture requires a table the database does not define |
| **Why it matters** | Every audited use case has a step that cannot be implemented. Worse, the two approved packages already disagree with each other: the architecture promises audit rows and the database says there is no audit table. A reader of either alone would not notice |
| **Affected artifacts** | UC-AA-03, UC-AA-14, UC-AA-17, UC-AA-18, UC-AA-19, UC-AA-20, UC-AA-21, `permission-matrix.md` 5.3, `traceability-matrix.md` 6.3 |
| **Option A1** | One `audit_log` table: `id`, `actor_account_id` (nullable for a system actor), `action_code`, `target_entity`, `target_id`, `occurred_at`, `outcome`, `reason`, `previous_values`, `new_values`, `ip_address`, `user_agent`, with `previous_values` and `new_values` as `JSONB` |
| **Option A2** | The same table, with the two value columns as `TEXT` holding a canonical serialised diff |
| **Option B** | A per-module audit table. More tables, harder to review across modules, and the same write path in five places |
| **Option C** | Application log files only. Not queryable from the dashboard, not a record, and it disappears with the log rotation |
| **Recommendation** | **Option A1.** A previous and new value pair is genuinely schemaless: the shape differs per action, and a JSONB column is the correct type for it. This does mean amending a stated convention, because section 2 also says *"No JSONB column, because no requirement needs a schemaless blob"*. That sentence was true when it was written; the audit requirement is the requirement that makes it false. Option A2 avoids the amendment and pays for it with a format nobody can query without parsing |
| **Decision needed** | Yes, from the project owner, and it is two decisions in one: whether an audit entity is added at all, and whether the JSONB convention is amended for it |
| **Resolution, 9 December 2026** | **Resolved, 9 December 2026: `audit_log` with two JSONB columns, approved as an explicit exception to the no-JSONB convention.** `audit_log` holds 15 columns, four indexes and six check constraints including `ck_audit_log_no_secrets` and `ck_audit_log_failure_changed_nothing`. The exception is recorded in `database-schema.md` section 2, not left implicit. Carried in AD-32, `authentication-authorization.md` section 8.7, `data-dictionary.md` section 25, and UC-AA-21. |

### C-03 There is no storage for custom administrator permissions, and AD-05 explicitly rejected the mechanism

| Field | Value |
| --- | --- |
| **Conflict** | The brief requires per administrator custom permissions that can both restrict the Admin baseline and grant beyond it, and never reach a Super Admin capability. The approved design stores no per administrator permission at all |
| **Evidence, requirement side** | Phase brief G6 (custom permissions, both directions, with the Super Admin prohibition). Decisions D-22, D-23, D-24. Matrix section 8 |
| **Evidence, schema side** | `database-schema.md` section 3.1, implementation notes: *"Django's built-in Groups and Permissions tables are not part of this design; authorisation is role-based."* `account` holds `role`, `is_staff` and `is_superuser` and nothing else that could carry a permission |
| **Evidence, architecture side** | `architecture-decisions.md` AD-05 considered *"a separate permissions table with per-user grants"* as option 3, rejected it, and recorded the consequence: *"a future need for a third kind of administrator, such as a read-only auditor, would need a new mechanism rather than a new role value."* The brief's requirement is that new mechanism. `authentication-authorization.md` section 10.2 defines three permission classes that read the role only |
| **Why it matters** | UC-AA-18 has nothing to write to. The permission matrix's custom permission column has nothing to read. The requirement is also the most security sensitive in the phase, because a wrong implementation is a privilege escalation |
| **Affected artifacts** | UC-AA-18, `permission-matrix.md` section 8, AD-05 (needs an amendment record) |
| **Option A** | An `admin_permission` table: `account_id`, `permission_code`, `effect` in (`ALLOW`, `DENY`), `granted_by_id`, `granted_at`, with a unique index on `(account_id, permission_code)` and a check constraint on the effect. The catalogue of valid codes lives in code, closed, and contains no Super Admin capability |
| **Option B** | A JSONB column on `account` holding a permission map. No referential integrity, no check constraint on the codes, and it conflicts with the section 2 convention |
| **Option C** | Django's `auth_permission`, `auth_group` and the user-permission join. Contradicts section 3.1 and needs exactly the tables AD-05 excluded |
| **Recommendation** | **Option A.** It is one table, the `effect` column is what makes *restrict* expressible (a grant-only model silently fails half the requirement), and a closed catalogue in code is what makes *never Super Admin* testable rather than aspirational. AD-05 needs an amendment record that says the mechanism now exists and why the earlier rejection no longer holds |
| **Decision needed** | Yes. It adds a table to an approved design and amends an approved decision record |
| **Resolution, 9 December 2026** | **Resolved, 9 December 2026: `admin_permission`, approved.** One row per administrator per capability, `effect` in `ALLOW`/`DENY`, unique on `(account_id, permission_code)`, with `ck_admin_permission_not_self_grant` and a code-defined catalogue that excludes every Super Admin capability. `DENY` overrides the role baseline, `ALLOW` adds to it, and neither bypasses a control or an invariant. AD-05 is amended by AD-33 rather than contradicted: roles stay two, and per-account variation is a separate table. Carried in `database-schema.md` section 3.26, `authentication-authorization.md` section 10.2a and 11, and UC-AA-18. |

### C-04 The refresh token entity cannot describe a session

| Field | Value |
| --- | --- |
| **Conflict** | The brief requires a session list showing device information and last active time, with revocation by session. The stored entity has neither a last used time nor a device identifier, and the session exists only as a UUID shared by a chain of token rows |
| **Evidence, requirement side** | Phase brief section 5 and decision D-54: the session data model must support a session identifier, a created timestamp, a last used timestamp, device information and a revocation reason. UC-AA-08 and UC-AA-09 |
| **Evidence, schema side** | `database-schema.md` section 3.22: `refresh_token` holds `account_id`, `token_hash`, `family_id` (a bare `UUID`), `issued_at`, `expires_at`, `revoked_at`, `revoked_reason`, `replaced_by_id`, `user_agent`, `ip_address` and timestamps. There is no `last_used_at`, no device label or identifier, and no row that represents the family itself, so there is no family `created_at`. Assumption A38 fixes *"no separate session table"* |
| **Why it matters** | The session list can show only the user agent string of the newest token in each family and the time that token was issued. "Last active" cannot be shown at all, because nothing is written on use except during a rotation. Revocation reasons exist and are adequate, which is the one part of the requirement the schema does meet |
| **Affected artifacts** | UC-AA-08, UC-AA-09, `permission-matrix.md` section 2, `traceability-matrix.md` 6.3 |
| **Option A** | Stay inside the existing entity: add `last_used_at TIMESTAMPTZ` and `family_started_at TIMESTAMPTZ` (copied forward on each rotation) to `refresh_token`, define the session as the family, and show device information from the newest live token's `user_agent` and `ip_address`. Two columns, no new table |
| **Option B** | A `session` table keyed by `family_id`: `account_id`, `created_at`, `last_used_at`, `absolute_expires_at`, `device_label`, `user_agent`, `ip_address`, `revoked_at`, `revoked_reason`, with `refresh_token` referencing it. One new table, and the revocation reasons split between the session (`LOGOUT`, `ADMIN_REVOKED`, `ACCOUNT_DEACTIVATED`, `PASSWORD_CHANGED`) and the token (`ROTATED`, `REUSE_DETECTED`, `EXPIRED`) |
| **Option C** | Keep v1.1 and document that device information is a user agent string and that last active time is not available |
| **Recommendation** | **Option B.** The brief's data model names both a session identifier and a token family identifier, which is exactly a session row plus its token chain. Option A works but leaves the session as a grouped query over a rotating chain, and a family whose rows are cleaned up by retention loses its device row, so a session can disappear from the list while still being live. This is the largest single decision in the register, because it adds an entity, and it is the owner's call |
| **Decision needed** | Yes. Option B changes the database package's table count and needs A38 replaced |
| **Resolution, 9 December 2026** | **Resolved, 9 December 2026: a session entity, approved.** `session` holds `started_at`, `last_used_at`, `idle_expires_at`, `absolute_expires_at`, `device_label`, `user_agent`, `ip_address`, `revoked_at`, `revoked_reason` and `revoked_by_id`. `refresh_token.session_id` replaces `family_id`, and `user_agent`/`ip_address` move off the token row. Carried in `database-schema.md` sections 3.24 and 3.22, AD-30, `data-dictionary.md` section 24, and UC-AA-08 and UC-AA-09. |

### C-05 The idle timeout and the absolute lifetime cannot be expressed with one expiry column

| Field | Value |
| --- | --- |
| **Conflict** | The brief requires a 1 day idle limit and a 7 day absolute limit, whichever comes first, with rotation extending the idle window but never the absolute deadline. The approved design has one flat 7 day lifetime and one expiry column per token |
| **Evidence, requirement side** | Phase brief G3 and D-14. UC-AA-07 business rules 1 and 2 |
| **Evidence, architecture side** | `authentication-authorization.md` section 2 gives the refresh token a *"Lifetime: 7 days"* and section 7.1 sets `REFRESH_TOKEN_LIFETIME` to 7 days. No idle concept appears anywhere in the package |
| **Evidence, schema side** | `database-schema.md` section 3.22 has one `expires_at` per token and no family level timestamp, so the absolute deadline of a session cannot be computed from the stored columns without walking the rotation chain back to its first row |
| **Why it matters** | The 1 day idle limit is a tightening of the approved design, not a restatement of it. Implementing it needs a second time reference: the moment the session started. Without it, a rotation can extend a session indefinitely, which is precisely what the absolute limit exists to prevent |
| **Affected artifacts** | UC-AA-07, `permission-matrix.md` section 4, `traceability-matrix.md` 6.3 |
| **Option A** | Add `family_started_at` to `refresh_token` and compute `expires_at = min(now + 1 day, family_started_at + 7 days)` on every rotation |
| **Option B** | Take option B of C-04, put `created_at` and `absolute_expires_at` on the session row, and let the token's `expires_at` be the idle deadline only |
| **Option C** | Keep the flat 7 day lifetime and record the 1 day idle limit as an unimplemented requirement |
| **Recommendation** | **Option B, and it is the same decision as C-04.** The two questions are one question: whether the session becomes a first class row. Answering C-04 with option B answers this one, and answering C-04 with option A needs option A here. They should be decided together |
| **Decision needed** | Yes, jointly with C-04 |
| **Resolution, 9 December 2026** | **Resolved, 9 December 2026: two deadlines, approved, both stored as instants.** `session.idle_expires_at` moves forward on each rotation and `session.absolute_expires_at` never moves, held by `ck_session_idle_window` and `ck_session_absolute_window`. A reuse revokes that session only. Carried in `database-schema.md` section 3.24, AD-30, and UC-AA-07. |

### C-06 `account.token_version` is required by the approved architecture and absent from the approved schema

| Field | Value |
| --- | --- |
| **Conflict** | The approved architecture invalidates live access tokens by raising a per account token version. The approved schema has no such column. This is the one conflict where the two v1.1 packages contradict each other rather than the brief |
| **Evidence, architecture side** | `authentication-authorization.md` section 7.1: *"Token version | `account.token_version`, raised on password change and on forced sign-out"*, with the stated purpose *"One write invalidates every access token of an account, without a per-request blacklist"*. Also section 2 (*"the account's token version invalidates every access token of that account at once"*), section 3.4, section 11 item 6, and the checklist in section 13. `backend-modules.md` section 4.1 rule 8. `key-workflows.md` section 8.4. `api-architecture.md` section 9.1 for the password change endpoint |
| **Evidence, schema side** | `database-schema.md` section 3.1 lists fourteen columns for `account`: `id`, `email`, `password`, `first_name`, `last_name`, `phone`, `role`, `is_staff`, `is_superuser`, `is_active`, `date_joined`, `last_login`, `created_at`, `updated_at`. There is no `token_version`, and section 12's validation of 20 points does not test for it |
| **Why it matters** | Two approved guarantees depend on it: a password change invalidating access tokens already issued, and a forced sign-out ending a session before the access token expires. Suspension is unaffected, because the permission classes read `is_active` on every request, so the brief's immediate rejection rule holds either way. But `authentication-authorization.md` section 3.4 promises that a password change raises the version, and nothing in the schema can |
| **Affected artifacts** | UC-AA-06, UC-AA-12, UC-AA-19, UC-AA-20, `permission-matrix.md` section 7, `traceability-matrix.md` 6.3 |
| **Option A** | Add `token_version INTEGER NOT NULL DEFAULT 0` to `account`, and include the version in the access token, which the architecture already says it does |
| **Option B** | Remove the token version from the architecture and accept that a password change leaves live access tokens valid for up to 15 minutes |
| **Recommendation** | **Option A.** One additive column with a default, and here the schema is the document that is out of date, not the architecture. Option B would weaken a security guarantee to avoid a one line migration, and it would leave `authentication-authorization.md` section 3.4 describing behaviour the system does not have |
| **Decision needed** | Yes, but the recommendation is narrow: this is a correction to the database package rather than a design choice |
| **Resolution, 9 December 2026** | **Resolved, 9 December 2026: `account.token_version`, approved.** An `INTEGER NOT NULL DEFAULT 0` with `ck_account_token_version`, raised on a password change, a password reset, an email change, a forced sign-out, a suspension and a deactivation, and compared on every request against the version the access token carries. Carried in `database-schema.md` section 3.1, AD-31, and UC-AA-06, UC-AA-12, UC-AA-19 and UC-AA-20. |

### C-07 The brief asks for recovery from a lost refresh response, and the approved architecture forbids the only mechanism that could provide it

| Field | Value |
| --- | --- |
| **Conflict** | The brief requires a narrowly scoped, secure recovery when the backend rotates a token but the response is lost, and requires that not every retry be classified as theft. The approved design stores only the hash of the successor, so the successor cannot be re-issued, and it explicitly refuses a grace window |
| **Evidence, requirement side** | Phase brief G3 (network failure recovery). Decision D-20. UC-AA-07 E7 |
| **Evidence, architecture side** | `authentication-authorization.md` section 4: *"the design does not add a grace window, because a grace window is a window for the attacker too"*, and *"What is not stored. The raw refresh token is never stored, never logged and never returned in a body."* Section 3.2 step 4 treats any presentation of a revoked row as a reuse. `key-workflows.md` section 8.3 confirms that the legitimate holder is signed out too |
| **Why it matters** | The two requirements are in genuine tension and the tension is technical, not stylistic. Because only the hash is kept, a lost response cannot be replayed to the client: the server has no copy of the token it issued. Real server side idempotency therefore needs either the raw successor stored (forbidden by the same section) or a grace window (forbidden by the same section). The brief asks for a guarantee that the approved design cannot express, and it also warns against inventing an unsupported guarantee |
| **Affected artifacts** | UC-AA-07 exception flow E7, `decision-and-conflict-register.md` Q-07 |
| **Option A** | Client side only. Single flight refresh, cross tab coordination through `BroadcastChannel` and the Web Locks API, and a retry only when the transport can prove the request never reached the server. Any ambiguous failure is treated as a lost session and the person signs in again. No change to the server or the schema |
| **Option B** | A short server side grace window: a `ROTATED` row presented again within N seconds, whose successor is still live and unused, issues a new successor instead of revoking the family |
| **Option C** | Defer the mechanism to the implementation phase and record it as an implementation level design detail |
| **Recommendation** | **Option A**, with the analysis written into the decision record, because it is the only option that keeps the approved reuse detection guarantee intact. Option B is a real weakening of the theft defence and would need the owner to decide that a lost response matters more than a stolen token. Option C is what the brief permits, but only if the reasoning above is recorded, otherwise the next reader will assume a guarantee exists |
| **Decision needed** | Yes, from the project owner. It is a security trade off, not a documentation preference |
| **Resolution, 9 December 2026** | **Resolved, 9 December 2026: no grace window, approved.** The client serialises refreshes with one in-flight request shared across tabs, treats an ambiguous network failure as a lost session, and never reuses a rotated token. No grace column exists on `refresh_token`. Carried in `database-schema.md` section 4.8, `authentication-authorization.md` sections 4 and 8.3, `key-workflows.md` section 8.3, and UC-AA-07. |

### C-08 Email change verification and self service password reset need a token entity and an email path, and the architecture puts reset out of scope

| Field | Value |
| --- | --- |
| **Conflict** | The brief requires ownership verification for an email change and a Forgot Password path for administrators. Neither can be built on v1.1: there is no token table for either purpose, and the architecture declares password reset out of scope and not even stubbed |
| **Evidence, requirement side** | Phase brief G5 (email changes require a separate ownership verification) and G6 (administrator Forgot Password). Decisions D-31 and D-41. UC-AA-13 and UC-AA-20 |
| **Evidence, architecture side** | `authentication-authorization.md` section 8.1: *"Reset: A single-use token with a short life, delivered by email, invalidated on use. Out of scope for the v1.1 demo, and the endpoint is not stubbed"*, and section 14 decision 6 keeps it out of scope because *"it needs an email path and a token table, and it is not part of the assessed scope"* |
| **Evidence, schema side** | No verification, reset or generic token table exists among the 23, and `account` has no `email_verified` column |
| **Why it matters** | Two use cases cannot complete. It also brings a new dependency into a deployment that deliberately has none: `AD-23` keeps the system to one host with no queue, no cache and no broker, and no email provider is configured anywhere in the package |
| **Affected artifacts** | UC-AA-13, UC-AA-20, `traceability-matrix.md` 6.3 |
| **Option A** | One `account_token` table serving both purposes: `account_id`, `purpose` in (`EMAIL_CHANGE`, `PASSWORD_RESET`), `token_hash CHAR(64)`, `target_email`, `expires_at`, `used_at`, `created_at`. Plus an email delivery path |
| **Option B** | `account_token` for the email change only, and administrator recovery limited to the Super Admin assisted reset, which needs no email |
| **Option C** | Defer both and record them as open questions |
| **Recommendation** | **Option B** for this phase. The assisted reset needs nothing new: a Super Admin sets a new password and every family is revoked with `PASSWORD_CHANGED`, which the schema already supports. *(Superseded on 10 December 2026: the owner's later decision `AQ-07` keeps the trigger with the Super Admin and has the administrator choose the password, and a reset revokes with `PASSWORD_RESET`. The resolution row below records what was actually decided.)* The email change still needs the token table, so the table is added either way; what option B avoids is the mail dependency. If the owner wants self service Forgot Password, that is option A plus an SMTP provider, and it is a scope decision rather than a design one |
| **Decision needed** | Yes. Two decisions: whether an `account_token` table is added, and whether an email delivery path enters the project's scope |
| **Resolution, 9 December 2026** | **Resolved, 9 December 2026: reset is in scope for every actor, and `account_token` is approved.** One `account_token` table serves all three purposes, `PASSWORD_RESET`, `EMAIL_CHANGE` and `REACTIVATION`; every token is single use, purpose bound and stored only as a hash, and all three purposes share one 15-minute lifetime from issuance under `AQ-16`, consumed by a conditional update inside the transaction that performs the change. A Super Admin may trigger an assisted reset for an administrator. SMTP becomes a real deployment dependency. Carried in `database-schema.md` sections 3.27 and 4.10, AD-34, `key-workflows.md` sections 8.6 and 8.7, `api-architecture.md` section 9.1, and UC-AA-13 and UC-AA-20. |

### C-09 The requirements baseline is not in the repository

| Field | Value |
| --- | --- |
| **Conflict** | The brief asks for traceability to existing requirement identifiers, and the repository contains no requirements document. Both approved packages cite one that a reader cannot open |
| **Evidence** | `docs/project-management/`, `docs/testing/` and `docs/ui-ux/` contain only a `.gitkeep`, in the current tree and in the full history of `main`. `database-schema.md` section 13 cites *"requirements baseline V3, section 8"* rules 1 to 28 by number and subject. `architecture-overview.md` finding F3 refers to the same baseline's section 11 and recommends updating it, which is not possible from this repository |
| **Why it matters** | Every traceability claim in the project rests on a document that is not under version control. The database package's section 13, the architecture package's section 12 O-points and finding F3, and this package's `traceability-matrix.md` all point at it. A reviewer cannot verify any of them |
| **Affected artifacts** | `traceability-matrix.md` sections 1, 2 and 7 |
| **Option A** | Trace to `R-n` as defined in this package, cite the decision records where the baseline has no rule, and recommend an identifier scheme for when the baseline is committed |
| **Option B** | Wait for the baseline to be committed before tracing |
| **Option C** | Invent an identifier scheme and apply it as though it were the project's |
| **Recommendation** | **Option A**, which is what `traceability-matrix.md` does. Option C is the fabrication the brief forbids. Option B would stop a phase that is otherwise complete |
| **Decision needed** | Yes: commit the baseline, and say whether the proposed scheme in `traceability-matrix.md` section 7 is adopted |
| **Resolution, 9 December 2026** | **Resolved, 9 December 2026: the baseline is committed.** The project owner approved committing it, and the file he approved is committed verbatim as `docs/project-management/toolhub-requirements-v2.md`, byte identical to the copy he supplied, with no identifier added, removed or invented. It carries no requirement identifiers of its own, so every citation keeps using its section and rule numbers, and the scheme proposed in `traceability-matrix.md` section 7 remains a proposal rather than being applied. Committing it exposed one new discrepancy, recorded as C-11. |

### C-10 "Sensitive operations" are required to validate session status, and neither the definition nor the mechanism exists

| Field | Value |
| --- | --- |
| **Conflict** | The brief requires that sensitive operations validate session and account status, and that a revoked session's access token not be enough for them. The approved design defines no set of sensitive operations, and the access token carries no session identifier, so a live access token cannot be tied back to a live session |
| **Evidence, requirement side** | Phase brief G2 (*"Sensitive operations must validate session/account status"*) and G3 (*"Sensitive operations must validate session/account status"*, and the suspension exception). Decision D-11 |
| **Evidence, architecture side** | `authentication-authorization.md` section 2 states the access token carries *"the account id, the token version, issue and expiry times"* and nothing else, so it does not identify its session. Section 3.4 ends a session by revoking the refresh family, which does not reach an already issued access token. Section 10.2's permission classes check role, staff and active state, and no session check |
| **Why it matters** | After a sign out of all devices, or a revocation of one session, the corresponding access token remains usable for up to 15 minutes on every endpoint, because there is nothing to check it against. The brief accepts that for ordinary requests and refuses it for sensitive ones, and the refusal needs a mechanism the design does not have |
| **Affected artifacts** | UC-AA-05, UC-AA-06, UC-AA-07, UC-AA-12, UC-AA-13, UC-AA-17, UC-AA-18, UC-AA-19, UC-AA-20, UC-AA-21, `permission-matrix.md` section 7, specification section 5.1 |
| **Option A** | Define the sensitive set in code, add the family identifier to the access token, and have the sensitive permission class check that the family is still live. This contradicts the architecture's statement that the token carries no session state and costs one indexed read per sensitive request |
| **Option B** | Use the token version as the mechanism: raise it on every sign out of all devices, every forced sign-out, every suspension and every password change. Then every access token of the account dies immediately, which is stronger than the brief requires and needs no new token claim. Ordinary sign out of one device still leaves other sessions untouched |
| **Option C** | Define sensitive operations as those that already require a fresh proof of identity, namely the current password for a credential change and Super Admin status for governance. No session check is added, because the operation cannot be reached on a stolen token alone |
| **Recommendation** | **Option B plus Option C.** Option B closes the case the brief names explicitly, a session revoked for security, at the cost of a column that C-06 already requires. Option C covers the operations where the real protection is the second factor of knowing the current password. Option A is the most precise and the least proportionate for this project, because it puts session state back into a token whose design deliberately keeps it out |
| **Decision needed** | Yes. The owner should confirm which operations the brief means by sensitive, because that list is a policy decision |
| **Resolution, 9 December 2026** | **Resolved: the project owner approved the list.** A sensitive operation is one of: a credential change (password change, password reset, email change); a permission or authorization change (granting, revoking or modifying a role or a custom permission); an account status change (deactivation, reactivation, suspension, unsuspension); a Super Admin-assisted password reset; a read of the audit log; or session management, meaning revoking one session or all sessions. Every one of them validates the current session state and the current authorization of the actor, not only the signature and expiry of the token, and every audit log read is itself audited. The definition lives in `docs/architecture/authentication-authorization.md` section 16. |

### C-11 `database-schema.md` section 13 traces three rules the committed baseline does not carry

| Field | Value |
| --- | --- |
| **Conflict** | Section 13 of the database package traced 28 numbered rules of the requirements baseline as it stood when this conflict was recorded, section 8, while the baseline the owner had approved and committed carried 25 rules in that section. Rows 26, 27 and 28 of section 13 had no source in the committed document. The baseline has since been revised in place to version 3, which carries all 28 |
| **Evidence** | `docs/project-management/toolhub-requirements-v2.md` section 8 numbered rules 1 to 25 at the time, and its section 12 change log records that v2 added rules 19 to 25. `database-schema.md` section 13 listed 28 rows, of which 26 (refunds are full or partial), 27 (order, payment and refund states are distinct) and 28 (sessions are revocable and refresh tokens are single use) matched no rule in the committed file. The baseline now carries 28 rules, so all three have a source |
| **Why it matters** | Committing the baseline was meant to make traceability verifiable. Three traced rows now point at a source that does not contain them, which is the fabrication the brief forbids, and a reviewer finds it on the first check |
| **Affected artifacts** | `database-schema.md` section 13, `traceability-matrix.md` section 7.3 |
| **Option A** | Leave the three rows as they are and relabel them as design decisions rather than baseline rules |
| **Option B** | Obtain the missing rules from the owner, if they exist in a later revision of the baseline, and commit that revision instead |
| **Option C** | Delete the three rows |
| **Recommendation** | **Option B, with Option A as the interim state.** Refunds, distinct payment and refund states, and revocable single-use sessions are approved elsewhere in the package (AD-27, AD-28, AD-30) and are very likely rules in a baseline revision newer than the copy supplied. Relabelling them as decisions is honest in the meantime; deleting them would drop real design coverage. Nothing in section 13 is changed by this phase |
| **Decision needed** | Yes: whether the owner confirms rules 26 to 28 as part of the baseline, or supplies the revision that contains them |
| **Resolution, 9 December 2026** | **Resolved: the baseline was revised in place.** `docs/project-management/toolhub-requirements-v2.md` is now version 3 and carries all 28 rules in its section 8. Rules 1 to 25 are unchanged in number and meaning. BR-26 (a refund may be full or partial and never exceeds what is still refundable), BR-27 (order, payment and refund statuses are three separate fields) and BR-28 (sessions are revocable and refresh tokens single-use) were written from decisions already approved. The version 2 text lives in git history rather than as a second active file. |

## 4. Register Q: open questions

Questions Q-01 to Q-10 are the numbered batch sent to the project owner during this phase. Q-11 to Q-15 were found while writing the package. All fifteen, and conflict C-09, were answered by the project owner on 9 December 2026 in two passes, and the answers are recorded in section 2.2. Each question keeps the record of what was blocked, the options and the recommendation.

| ID | Question | Blocks | Options | Recommendation |
| --- | --- | --- | --- | --- |
| Q-01 | Business approval status has no field in the schema. Add it? | UC-AA-02, 03, 14, 15, matrix 6 | Add `approval_status` plus reviewer columns to `customer_profile`; a separate application table; leave it | Add the columns to `customer_profile`. See C-01 |
| Q-02 | Is an audit log entity added, and may it use JSONB? | Every audited use case | `audit_log` with two JSONB columns; with two TEXT columns; application logs only | `audit_log` with JSONB, and an explicit exception to the section 2 convention. See C-02 |
| Q-03 | Is there storage for custom administrator permissions, and does AD-05 get amended? | UC-AA-18, matrix 8 | `admin_permission` table with `ALLOW` and `DENY`; a JSONB column; Django groups | `admin_permission` table plus a closed catalogue in code. See C-03 |
| Q-04 | Is `account.token_version` added? | UC-AA-06, 12, 19, 20 | Add the column; remove the claim from the architecture | Add the column. See C-06 |
| Q-05 | Does the session become its own row, and how are the idle and absolute limits expressed? | UC-AA-07, 08, 09 | Two columns on `refresh_token`; a `session` table keyed by `family_id`; keep v1.1 | A `session` table. C-04 and C-05 are one decision |
| Q-06 | Is an `account_token` table added, and does email delivery enter scope? | UC-AA-13, UC-AA-20 | One table for both purposes plus email; the table for the email change only, with assisted reset for recovery; defer both | The table, with assisted reset as the only recovery path in this release. See C-08 |
| Q-07 | How is a lost refresh response handled? | UC-AA-07 E7 | Client side only; a server side grace window; defer with the analysis recorded | Client side only. See C-07 |
| Q-08 | Where does the requirements baseline live, and is the proposed identifier scheme adopted? | `traceability-matrix.md` | Commit the baseline and adopt `FR-nn`, `NFR-nn`, `BR-nn`, `AC-nn`; commit it and keep the current numbering; leave it | Commit it, and map the 28 rules to `BR-01` to `BR-28` unchanged. See C-09 and `traceability-matrix.md` section 7 |
| Q-09a | May a rejected business application be corrected and resubmitted, and does that reuse the profile? | UC-AA-03 A2, UC-AA-02 | No resubmission; resubmission recorded in the audit log; resubmission as a new application row | Allow resubmission, recorded in the audit log, because one typo should not permanently cost a customer the business path and it needs no new table |
| Q-09b | A rejected business **upgrade** from an individual: revert to `INDIVIDUAL`, or stay `BUSINESS` with status `REJECTED`? | UC-AA-15 A3 | Revert to `INDIVIDUAL` and clear the company fields; stay `BUSINESS` and `REJECTED` | Revert to `INDIVIDUAL`. The customer had a working individual account before the request, and an upgrade is not a registration. Staying `BUSINESS` would leave an individual carrying company data and no business rights |
| Q-10a | Are suspension and deactivation one state? | Matrix 7, UC-AA-19 | One state, `is_active = false`, with the reason in the audit record; two states with a status column and a reason | One state. v1.1 has one boolean, the brief treats them as one row, and the reason belongs in the audit record |
| Q-10b | Does an email change revoke existing sessions? | UC-AA-13 step 7 | Yes, every family plus a token version raise; no, keep the sessions | Yes. The email is the login identifier, so a change is at least as sensitive as a password change |
| Q-10c | Is "In Stock" defined as available quantity greater than zero? | UC-AA-22 step 4 | Available quantity, on hand minus reserved, greater than zero; on hand greater than zero | Available quantity, because it matches the expression index the schema already defines and it is the figure a customer can actually buy |
| Q-11 | Can a business customer hold more than one contact person? | UC-AA-14 A2 | One contact person, as v1.1 stores; a contact people table | One for this release. A second contact is a schema change with no rule behind it yet |
| Q-12 | What happens to an account closure when an order is pending or an invoice is unpaid? | UC-AA-16 A1 | Refuse until resolved; allow and cancel a pending order; allow and keep the debt | Refuse with a clear list, and offer to cancel an order that is still pending. Closing an account with an unpaid invoice needs a debt policy this project does not have |
| Q-13 | Must a Super Admin set a temporary password on a new administrator account force a change at first sign in? | UC-AA-17 A3 | Force a change; do not force | Force it. It is one flag on the account and it removes a permanent shared secret from the process |
| Q-14 | Who may suspend an administrator, and may a Super Admin delegate the audit read? | UC-AA-19, matrix 5.3 | Super Admin only, as recommended; an Admin with a custom permission; a Super Admin may grant `audit.read` to a named administrator | Super Admin only for suspension. Allow `audit.read` to be granted, since the brief does not forbid delegation, and mark it **never** instead if the owner prefers a hard rule |
| Q-14b | Should the audit trail be readable by a non Super Admin administrator at all? | Matrix 5.3 | Grantable by a Super Admin; never grantable | Grantable. It is the only reading consistent with "custom permissions may grant beyond the baseline", and it is auditable itself |
| Q-15 | Is an external compromised-password check in scope? | D-29, UC-AA-01 E2 | Django's common-password validator only; an external breached-password service; a bundled offline list | The offline list or the Django validator. An external service adds a network dependency and a privacy question about sending password material off the system, which this project does not need |

### 4.1 Status of each question

| ID | Status | The answer, in one line |
| --- | --- | --- |
| Q-01 | Answered, A-01 | Approval status and reviewer columns on `customer_profile` |
| Q-02 | Answered, A-02 | `audit_log` with two approved JSONB columns |
| Q-03 | Answered, A-03 | `admin_permission` with `ALLOW`/`DENY` over the baseline |
| Q-04 | Answered, A-04 | `account.token_version` added |
| Q-05 | Answered, A-05 | A session entity with idle and absolute deadlines |
| Q-06 | Answered, A-06 | One `account_token` table, and email delivery is in scope |
| Q-07 | Answered, A-07 | No grace window; the client serialises and treats ambiguity as expiry |
| Q-08 | Answered, A-20 | Baseline committed verbatim at `docs/project-management/toolhub-requirements-v2.md`; citations use its section and rule numbers |
| Q-09a | Answered, A-09 | Resubmission allowed, history in the audit trail |
| Q-09b | Answered, A-10 | A rejected upgrade returns the profile to `INDIVIDUAL` |
| Q-10a | Answered, A-11 | Three account states in a column |
| Q-10b | Answered, A-12 | Yes: every session revoked and the token version raised |
| Q-10c | Answered, A-13 | Available quantity above zero |
| Q-11 | Answered, A-14 | Exactly one Contact Person per Business Customer for now |
| Q-12 | Answered, A-15 | Closure refused with a Pending Order or an Unpaid Invoice; a pending order is cancelled only on the customer's explicit confirmation, never automatically |
| Q-13 | Answered, A-16 | A new administrator must change the temporary password at first sign-in |
| Q-14 | Answered, A-17 | Only a Super Admin may suspend or deactivate an Admin |
| Q-14b | Answered, A-18 | Grantable by a Super Admin, audited on every read, and never for a Super-Admin-only capability |
| Q-15 | Answered, A-19 | No external service: Django validators or an offline blocklist, and passwords never leave the system |
| C-09 | Answered, A-20 | Baseline committed verbatim at `docs/project-management/toolhub-requirements-v2.md`; no substitute identifiers invented |
| C-11 | Resolved, 9 December 2026 | The baseline was revised in place to version 3: section 8 now carries 28 rules, including BR-26 to BR-28 |

## 5. What this register deliberately does not do

- **It does not resolve a conflict silently.** Every conflict keeps both the requirement and the evidence for the schema side, and every one is marked as needing the owner's decision.
- **It does not redesign the database or the architecture by itself.** The options were stated with their costs and the owner chose. The resulting edits are listed in `decision-change-map.md`, and each resolution row names the table, column or constraint that carries the answer.
- **It does not reopen an approved decision.** D-01 to D-60 are applied as given. Where a decision cannot be implemented, the conflict says so rather than proposing a different decision.
- **It does not treat a documentation gap as a design gap.** C-09 is a documentation finding, and it is recorded as one rather than as a schema problem.

## 6. Validation performed on this register

| # | Check | Result |
| --- | --- | --- |
| 1 | Every decision referenced by a use case or a matrix exists here | Passed. `D-01` to `D-60`, all 60 defined, and every one that a use case or a matrix cites is among them |
| 2 | Every conflict referenced by another document exists here | Passed. `C-01` to `C-11`, all defined; `C-01` to `C-09` are referenced by other documents, and `C-10` and `C-11` were resolved on 9 December 2026 |
| 3 | Every question referenced by another document exists here | Passed. `Q-07`, `Q-08`, `Q-09a`, `Q-09b`, `Q-10a`, `Q-10b`, `Q-10c`, `Q-11`, `Q-12`, `Q-13`, `Q-14`, `Q-14b` are referenced; `Q-01` to `Q-06` and `Q-15` are defined here for completeness. All nineteen question IDs are answered |
| 4 | Every conflict cites a section that exists in the cited document | Passed. Each was opened and read: `database-schema.md` sections 1.1, 2, 3.1, 3.2, 3.22, 12; `authentication-authorization.md` sections 2, 3.2, 3.4, 4, 7.1, 8.1, 8.7, 10.2, 11, 13, 14; `architecture-decisions.md` AD-05, AD-23, AD-28; `backend-modules.md` 4.1; `key-workflows.md` 8.3, 8.4; `api-architecture.md` 9.1; `architecture-overview.md` finding F3 |
| 5 | Every conflict names the documents and use cases it affects | Passed |
| 6 | Approved decisions, conflicts and questions are visually and structurally distinct | Passed. Three separate registers, three separate ID prefixes |
| 7 | A recommendation is given for every item | Passed. Ten conflicts and fifteen questions all carry one |
| 8 | Every applied answer names the artifact that carries it | Passed. Section 2.2 names the table, column, constraint or document for each of the twenty answers, and `decision-change-map.md` lists every edit made outside `docs/use-cases/`, including the database and architecture revisions and the committed baseline |

## 7. The independent review of 10 December 2026

The package was reviewed again on 10 December 2026, against the approved API contract v1.1.1 and architecture v1.3.1 rather than against this package's own summary of them. Thirty-two findings were raised: one critical, ten major, nineteen minor and two observations. Thirty-one are corrected in the documents of this package at version 1.4, and one is referred to the architecture and contract packages because the defect is in their text.

Severity follows the brief's own definition. A critical finding makes the documented system unsafe or unworkable. A major finding blocks approval or creates substantial implementation risk. A minor finding is a localized inconsistency or a documentation defect. An observation is an improvement that did not block approval.

| ID | Severity | Finding | Where it was | Correction |
| --- | --- | --- | --- | --- |
| RF-01 | Critical | The package said a revoked session's access token stays usable until it expires, while the approved architecture and contract validate the session on every request and stop it at once | `permission-matrix.md` section 7; specification 5.1; UC-AA-05 BR3; UC-AA-09 BR4 | All four now state the `sid` claim and the per-request session check (`authentication-authorization.md` section 17, `api-contract-specification.md` section 3), and the matrix's contrary sentence is withdrawn |
| RF-02 | Major | UC-AA-25 restored a closed account on the password alone and never mentioned the single-use `REACTIVATION` token or the two-call shape the owner approved | UC-AA-25 | Rewritten: two calls on `POST auth/reactivate/` (API-015), password plus emailed token (`AQ-14`), `403 REACTIVATION_NOT_PERMITTED`, `400 TOKEN_INVALID`, `FAILURE` row for an administrator attempt, throttle, no session |
| RF-03 | Major | Revoking a device from the session list used `LOGOUT`, so `SESSION_REVOKED` had no producer and the trail could not tell the two events apart | UC-AA-09 step 3 and BR3 | `SESSION_REVOKED`, as `authentication-authorization.md` section 3.4, `api-architecture.md` section 9.1 and API-007 define it |
| RF-04 | Major | A suspension revoked sessions with `ACCOUNT_SUSPENDED` **or** `ADMIN_REVOKED`, and the postcondition and the matrix chose `ADMIN_REVOKED`, which the architecture assigns to a forced sign-out | UC-AA-19 step 3, its postcondition, `permission-matrix.md` section 7 | Suspension uses `ACCOUNT_SUSPENDED` everywhere; UC-AA-19 BR6 and `traceability-matrix.md` section 6.4 record that `ADMIN_REVOKED` has no operation in this release |
| RF-05 | Major | A password reset revoked sessions with `PASSWORD_CHANGED`, so a reset could not be told from a change in the audit trail | UC-AA-20 steps 5 and 6, BR1 | `PASSWORD_RESET`, as `authentication-authorization.md` section 3.4 requires |
| RF-06 | Major | The assisted reset had the Super Admin set a password, or read a generated one, and pass it on. The approved decision is that nobody sets another person's password | UC-AA-20 assisted scenario, BR4, E5 | The Super Admin triggers a token and the administrator chooses the password through the emailed link (`AQ-07`); `PASSWORD_RESET_BY_ADMIN` and `PASSWORD_RESET_COMPLETED` are the two audit actions |
| RF-07 | Major | The first-sign-in password gate the owner approved had no flow, no code and no mechanism in the package | Specification 5, UC-AA-04, UC-AA-17 A3 | New section 5.7, new UC-AA-04 A6 and BR8, and UC-AA-17 A3 names `account.password_changed_at`, `must_change_password` and `403 PASSWORD_CHANGE_REQUIRED` (A-16, `AQ-05`) |
| RF-08 | Major | UC-AA-14, UC-AA-10 E4 and the matrix documented a live legal-information change request and approval, which the approved contract defers with no storage and no endpoint | UC-AA-14, UC-AA-10, `permission-matrix.md` 5.1 and 5.2 | The rule stays (D-33); the mechanism is marked deferred with `AQ-06`, and a profile write is `400 FIELD_NOT_WRITABLE` |
| RF-09 | Major | UC-AA-03 E5 told an ordinary administrator to reactivate a deactivated customer through `PATCH customers/{id}/`, which the matrix and the contract reserve to a Super Admin, and only from `SUSPENDED` | UC-AA-03 E5 | Rewritten: a self-closed account returns through UC-AA-25, a suspended one through API-072 by a Super Admin, and an administrator is refused with 403 |
| RF-10 | Major | UC-AA-03 A2 was marked open on Q-09a, which is answered, and described a paused application that no approval state can store; the resubmission the owner approved had no use case | UC-AA-03 A2, UC-AA-02 | A2 becomes reject-with-reason plus resubmission; UC-AA-02 gains A3, the resubmission flow on API-024, with the earlier decision kept in `audit_log` (A-01, A-09) |
| RF-11 | Major | Ten use cases still deferred their endpoints to "the API contract phase" after the contract was approved, and two flows had no endpoint named for a step they contain | UC-AA-06, 08, 09, 13, 14, 15, 16, 18, 19, 20, 21, 22, 25 | Every operation is named with its `API-nn` identifier and path, including API-073 in UC-AA-03 and API-009 in UC-AA-20 |
| RF-12 | Minor | The use case count was stated as twenty four in five places while the catalogue holds twenty five | Specification header, 14.1 and 14.3; `traceability-matrix.md` 7.4, 8 and 9.1 | Twenty five everywhere, with group 5 counted as eight |
| RF-13 | Minor | UC-AA-25 appeared in no diagram although the diagrams document claims every use case is drawn | `use-case-diagrams.md` diagrams 3 and 9 | Added to diagram 3 and to the consistency table |
| RF-14 | Minor | UC-AA-25 was filed in section 12, the Group 7 section, while the catalogue, the matrix and the change map place it in Group 5 | Specification section 12 | Moved to the end of section 10, Group 5, with its identifier unchanged |
| RF-15 | Minor | The register's own validation said `D-01` to `D-55` while it holds sixty decisions | Register 5 and 6 | `D-01` to `D-60`, and the count is the real one |
| RF-16 | Minor | Two decision status cells still pointed at conflicts that are resolved | Register D-11, D-14 | Both now name the column or the section that carries the answer |
| RF-17 | Minor | The specification still described C-10 as unsettled and used a provisional sensitive-operation list | Specification 5.1 | The approved list (`authentication-authorization.md` section 16) and the per-request session check (section 17) replace it |
| RF-18 | Minor | UC-AA-01's success postcondition made the audit record conditional on C-02, which is resolved, and implied registration is audited | UC-AA-01 | The postcondition now says no `audit_log` row is written, and why |
| RF-19 | Minor | Four traceability rows still described C-07, C-10, C-11 or the v1.1 email gap as open | `traceability-matrix.md` 3, 4 and 9 | Each now states the resolved position |
| RF-20 | Minor | The list of use cases with no baseline rule behind them omitted UC-AA-25 | `traceability-matrix.md` 6.2 | Added, traced to A-11, A-15, AQ-04 and AQ-14 |
| RF-21 | Minor | A section heading claimed to hold the 28 baseline rules above a table of the eleven this domain carries | `traceability-matrix.md` 2.1 | Heading corrected |
| RF-22 | Minor | The matrix said the first thirteen permission codes predate `AQ-13`, which added five of those thirteen | `permission-matrix.md` 8.2 | Corrected to the first eight, with `audit.read` and the four `admins.*` codes named as the remainder |
| RF-23 | Minor | A validation row attributed `account.status` to C-04 and C-06 instead of the owner's answer that created it | `permission-matrix.md` 11 row 9 | Cites Q-10a and A-11, and C-06 is described as the account-wide token lever it is |
| RF-24 | Minor | A guest calling a customer endpoint was refused with `NOT_AUTHENTICATED`, which the approved error table reserves for a credential that is present and unusable | Specification 5.6 and UC-AA-22 E4 | `AUTHENTICATION_REQUIRED`, and 5.6 now distinguishes it from `NOT_AUTHENTICATED`, `SESSION_INVALID`, `ACCOUNT_INACTIVE`, `PASSWORD_CHANGE_REQUIRED` and `TOKEN_INVALID` |
| RF-25 | Minor | The refresh exception flow enumerated four revocation reasons and left the rest of the closed set undefined | UC-AA-07 E2 | Only `ROTATED` is reuse; every other reason in the closed set refuses without a new write |
| RF-26 | Minor | Revoking an already revoked session answered 409, which API-007 does not define | UC-AA-09 E2, E3 | 404, from the scoped lookup over live sessions, which is the contract's error set |
| RF-27 | Minor | The actor table said the four human actors map onto two role values plus one boolean flag | Specification 2.1 | Two flags, `is_staff` and `is_superuser` |
| RF-28 | Minor | A scenario heading dated the self-service reset to "v1.21" | UC-AA-20 | v1.2, the version that brought it into scope for every actor |
| RF-29 | Minor | Two use cases listed email delivery as unavailable, although SMTP is an approved deployment dependency | UC-AA-13, UC-AA-20 | The mailer is named as a supporting actor, with C-08 recorded as resolved |
| RF-30 | Minor | The change map gave two different rows the same answer identifier, and UC-AA-25's related decisions cited only `A-11` | `decision-change-map.md` 2, UC-AA-25 | The reactivation row is attributed to `AQ-04` and `AQ-14`, and UC-AA-25 cites A-11, A-15, AQ-04 and AQ-14 |
| RF-31 | Observation | UC-AA-23's API row said "None" while the approved contract maps the use case to the four cart operations | UC-AA-23 | The row keeps "None" for the guest cart and now explains what API-042 to API-045 are and when the guest cart reaches them |
| RF-32 | Observation | Referred upward: `authentication-authorization.md` section 2 says the access token carries no session identifier while its section 17 requires a `sid` claim; and API-014's behaviour cell contains a sentence saying the administrator never sees or chooses the password, against the rest of the same cell and `AQ-07` | Architecture package section 2, contract API-014 | Corrected in their own packages on the owner's instruction of 10 December 2026: `authentication-authorization.md` section 2 now names the `sid` claim, the per-request session check and the revocation it makes immediate, and the API-014 cell now says the administrator chooses the password and nobody sets it for them. Nothing in this package changed, because it already followed section 17 and `AQ-07` |

### 7.1 The judgment calls this review made

Three findings needed a decision rather than a correction, and each is grounded in an approved document rather than in a preference.

1. **"Request more information" became "reject with a reason and resubmit".** `customer_profile.approval_status` holds four values and none of them is a paused state, so the old A2 could not be stored. The owner's answers A-01 and A-09 already define the path that works: a rejection carries a reason, the customer corrects the data and resubmits, and the earlier decision stays in `audit_log`. No new state, column or rule was invented, and the customer's ordinary rights are untouched throughout.
2. **The legal information change flow is deferred, not deleted.** `AQ-06` records that the flow has no storage and no endpoint, so the use case cannot document a working approval. The rule stays (D-33), the catalogue code stays (`customers.legal.review`), and the mechanism is marked deferred with the decision that defers it.
3. **`ADMIN_REVOKED` is left with no producer rather than given a use case.** The approved contract has no operation that ends another administrator's sessions without changing the account status. Writing a use case for it would have invented an endpoint, so the reason stays in the closed set and the gap is recorded in `traceability-matrix.md` section 6.4.

None of the three changes an approved business rule. Each one either applies an approved answer or records where the approved packages stop.

## 8. The version bump of 10 December 2026

RF-32 was corrected inside two packages that were already approved: section 2 of `authentication-authorization.md` now names the `sid` claim, the per-request session check and the revocation it makes, and row API-014 of `api-contract-specification.md` now agrees with `AQ-07` and with the rest of its own cell. The text changed and the version numbers did not, so each package's approved text and its version disagreed.

Two version numbers now carry it, and nothing else changes:

| Package | Was | Now | Content |
| --- | --- | --- | --- |
| System Architecture Design Package | v1.3 | v1.3.1 | The section 2 correction above. Every other sentence is the text approved on 10 December 2026 |
| API Contract Design Package | v1.0 in its own headers, cited as v1.1 by this package | v1.1.1 | The API-014 correction above. Every other sentence is the text approved on 9 December 2026 |

The API contract's headers read v1.0 from its approval until this bump, while this package and the use case specification cited the same documents as v1.1. The bump settles that: every document of both packages states one version, and every document that cites either package at its current version states the same number.

No business rule, decision, conflict, question, count, diagram, endpoint, column or approval status changes. Both packages stay Approved on the dates the owner approved them, and the version is the only thing that moved. `decision-change-map.md` section 10 lists every file the bump touched.

**Document status: Approved. Package status: Approved by the project owner on 10 December 2026.**
