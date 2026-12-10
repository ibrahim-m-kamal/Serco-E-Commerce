# ToolHub Requirements Traceability: Accounts and Authentication

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `traceability-matrix.md` |
| Package | Use Case Design Package (Accounts and Authentication) v1.4 |
| Version | 1.4 |
| Status | **Approved** by the project owner on 10 December 2026, at version 1.4 after the independent review recorded in `decision-and-conflict-register.md` section 7 |
| Date | 10 December 2026 |
| Depends on | `accounts-authentication-use-case-specification.md`, `permission-matrix.md`, `docs/database/database-schema.md` section 13, `docs/architecture/architecture-decisions.md` |
| Scope | Requirement, use case, actor, business rule, database entity and architecture component traceability for this domain |

## 1. The identifier problem, stated first

The brief asks for a traceability matrix linking existing requirement identifiers to use cases. Before the matrix, the honest statement of what exists:

| Question | Finding |
| --- | --- |
| Is there a requirements baseline in the repository? | **Yes, since 9 December 2026.** The owner approved committing it (A-20, C-09) and it is at `docs/project-management/toolhub-requirements-v2.md`, verbatim as supplied. Until that commit `docs/project-management/`, `docs/testing/` and `docs/ui-ux/` held only a `.gitkeep`, in the tree and in the full history of `main`, and there was no SRS and no requirement list of any kind |
| Does the repository refer to one? | Yes, repeatedly. `database-schema.md` section 13 is titled "Requirement traceability" and cites **"requirements baseline V3, section 8"** rules 1 to 28 by number, all of which the committed file carries (C-11 resolved). `architecture-overview.md` finding F3 refers to the same baseline's section 11 |
| Are those rule numbers usable as identifiers? | Yes, with a caveat. They are the section and rule numbers of the committed file, quoted with enough of each rule's subject to be unambiguous. The file itself carries no identifiers, so a citation is a section and rule number, never an ID of its own |
| Are there FR or NFR identifiers anywhere? | No. The committed baseline carries none, and neither the database package nor the architecture package invents one |
| What does the brief forbid? | Fabricating requirement IDs |

Two decisions follow, and both are recorded as findings rather than fixes:

1. **This package traces to `R-n`, defined as rule n of the requirements baseline V3, section 8 as quoted in `database-schema.md` section 13.** That is a real reference to real text that exists in the repository. It is not an invented identifier.
2. **Where a requirement comes from the phase brief rather than from the baseline, it is traced to its decision record `D-nn`, not to an `R-n`.** Several Accounts and Authentication requirements, including multi device session management and custom administrator permissions, have no counterpart in the 28 rules, because the baseline predates them. Pretending otherwise would be the fabrication the brief forbids.

The gap is closed: the project owner approved committing the baseline, and it is committed verbatim as `docs/project-management/toolhub-requirements-v2.md` (A-20, C-09). It carries no requirement identifiers, so the trace below keeps citing its section and rule numbers and no substitute identifier is invented. Section 7 records what that means for the proposed scheme. Its section 11 still lists five open decisions that the design has since answered; the committed file is frozen as supplied, so that mapping is recorded in `database-schema.md` section 10 rows R1 to R6 and in finding F3 of the architecture package, not edited into the baseline.

## 2. The requirement sources that actually exist

### 2.1 The baseline rules this domain carries, as quoted in the repository

| ID | Rule, as titled in `database-schema.md` section 13 | In this domain | Traced to |
| --- | --- | --- | --- |
| R1 | Same prices for all customers | Yes, business approval introduces no pricing | UC-AA-02 BR6, UC-AA-15 BR3, matrix section 6 |
| R2 | Bulk purchases through RFQ | Partly. RFQ eligibility is a business privilege | UC-AA-03, matrix section 6. The RFQ use case itself is in the Quotations domain |
| R7 | Public registration creates a Customer | Yes | UC-AA-01 BR1, UC-AA-02 BR2 |
| R8 | Admin cannot be chosen at registration | Yes | UC-AA-01 BR1, UC-AA-01 E5 |
| R9 | Admin accounts are created by authorised administrators | Yes | UC-AA-17 BR1, UC-AA-17 BR2 |
| R10 | Customers see real stock quantities | Yes, as the boundary a guest does not cross | Matrix section 5.4 |
| R11 | Guests see no prices or stock | Yes | UC-AA-22 BR2, UC-AA-22 BR3, NFR-AA-15 |
| R14 | Customers reach only their own records | Yes | UC-AA-10 BR1, UC-AA-11 BR3, UC-AA-09 BR2, specification section 5.2 |
| R16 | Historical data does not change | Yes, for profile and address changes | UC-AA-10 BR5, UC-AA-11 BR2, UC-AA-16 BR2 |
| R21 | Business accounts carry company data | Yes | UC-AA-02 step 4, UC-AA-02 E1, UC-AA-02 E2 |
| R28 | Sessions are revocable and refresh tokens are single use | Yes | UC-AA-05, UC-AA-06, UC-AA-07, UC-AA-09 |

### 2.2 The 28 rules that are not in this domain

| Rule | Why it is not traced here |
| --- | --- |
| R3, R4, R15 | Order placement, confirmation and inventory. Covered by the Orders and Inventory phases |
| R5 | RFQ and inventory. Quotations phase |
| R6, R17, R19, R20, R25, R26, R27 | Shipping fee, simulated payment, VAT, money precision, refunds. Billing phase |
| R12, R23 | SKU uniqueness and type. Products phase |
| R13, R24 | Server authoritative totals and sold price snapshots. Orders and Billing phases |
| R18 | No card data stored. Billing phase |
| R22 | Translation tables. Localization phase, referenced here only through `preferred_language_code` |

A rule that belongs to another domain is not an uncovered requirement. It is another domain's requirement, and calling it uncovered would hide a real gap behind a false one.

## 3. Forward traceability: requirement to use case

| Requirement or decision | Use case | Actor | How the requirement is satisfied |
| --- | --- | --- | --- |
| R7, R8, D-01 | UC-AA-01, UC-AA-02 | Guest | The service writes `role = 'CUSTOMER'` and `is_staff = false`; no serializer exposes a privilege field |
| D-03 | UC-AA-01 | Guest | The account is created Active; no verification step exists |
| D-02, R21 | UC-AA-02 | Guest | One account, one `BUSINESS` profile, approval pending |
| D-05, D-06 | UC-AA-02, UC-AA-03, matrix section 6 | Guest, Admin | Pending and rejected businesses keep the customer baseline and lose the business tier |
| D-37 | UC-AA-03, UC-AA-14, UC-AA-17, UC-AA-18, UC-AA-19, UC-AA-21 | Admin, Super Admin | Every administrative action writes an audit record with before and after values |
| D-07, D-08 | UC-AA-04 | Customer, Admin | Email and password only; one generic failure for both credential errors |
| D-09, AD-07, AD-25 | UC-AA-04, UC-AA-07 | Customer, Admin, React client | Access token in the body and in memory; refresh token in an `HttpOnly` cookie and never in the body |
| D-12 | UC-AA-04, UC-AA-05, UC-AA-07 | All signed in actors | Origin check, custom header, `SameSite`, CORS allowlist, POST only |
| D-10 | UC-AA-05, UC-AA-06 | Customer, Admin | Revocation of one session, or of every session, with the cookie cleared |
| D-11, D-38 | UC-AA-05, UC-AA-19, matrix section 7 | Customer, Admin, Super Admin | Revoking a session stops its access tokens immediately via the per-request `sid` check (`RF-01`), and every request is refused at once for an inactive account |
| R28, D-15, D-16, D-17 | UC-AA-07 | React client | Rotation on every use, hash only storage, session revocation on reuse |
| D-13, D-14 | UC-AA-07 | React client | 15 minute access token; 1 day idle and 7 day absolute refresh limits |
| D-18, D-19 | UC-AA-07 | React client | Proactive and reactive refresh, single flight, cross tab coordination, session expired handling |
| D-20 | UC-AA-07 E7 | React client | The lost response is resolved: the client serialises refreshes, treats an ambiguous failure as a session expiry and never reuses a rotated token, and there is no server-side grace window (C-07 resolved by A-07) |
| D-43, D-54 | UC-AA-08 | Customer, Admin | The session list, with device information and last active time |
| D-44, D-45 | UC-AA-09, UC-AA-05 | Customer, Admin | Revoking a specific session and the current session |
| R14, D-25, D-26 | UC-AA-10, UC-AA-12 | Customer | Own profile only; the password is changed through a separate security flow |
| D-27, D-28, R16 | UC-AA-11 | Customer | Multiple addresses, one default, and no effect on historical orders |
| D-29 | UC-AA-01, UC-AA-12, UC-AA-20 | Guest, Customer, Admin, Super Admin | The same password policy at registration, at change and at reset |
| D-30 | UC-AA-12, UC-AA-20 | Customer, Admin, Super Admin | Every session revoked and the token version raised |
| D-31 | UC-AA-13 | Customer, Admin | Ownership verification of the new address before the change applies |
| D-32, D-33 | UC-AA-14 | Business Customer, Admin | Contact data changes directly; legal data needs approval |
| D-34 | UC-AA-15 | Individual Customer | An upgrade request on the existing profile, with approval |
| D-35, D-36, R16 | UC-AA-16 | Customer | Deactivation with full retention of orders and invoices |
| R9, D-21 | UC-AA-17 | Super Admin | One superuser only endpoint writes `role = 'ADMIN'` |
| D-22, D-23, D-24 | UC-AA-18, matrix section 8 | Super Admin | A baseline plus per account allow and deny, from a closed catalogue with no Super Admin code |
| D-38, D-39, D-40 | UC-AA-19 | Super Admin | Immediate rejection, retained history, reinstatement without sessions |
| D-41, D-42 | UC-AA-20 | Admin, Super Admin | Two recovery paths, both delivering a single-use token by email: self service, and a Super Admin triggering a reset that the administrator completes with a password of their own (`AQ-07`) |
| D-37 | UC-AA-21 | Super Admin | The audit trail is readable and append only |
| R11, D-46, D-47 | UC-AA-22 | Guest | Public reads, general availability only, no price and no quantity in the payload |
| D-48 | UC-AA-23 | Guest | A browser side cart, and no guest checkout or guest RFQ |
| D-49, D-50 | UC-AA-24 | Customer | The merge at sign in, with duplicates, caps and inactive products handled and reported |

## 4. Reverse traceability: use case to implementation surface

Every use case, the database entities it touches, and the architecture components that carry it.

| Use case | Actor | Key business rules | Database entities and fields | Architecture and security components |
| --- | --- | --- | --- | --- |
| UC-AA-01 | Guest | BR1 to BR6 | `account`, `customer_profile`, `cart`, `language`; `uq_account_email`, `ck_account_role_staff` | `accounts.register_customer` (atomic), password validators, registration throttle, Origin and header checks |
| UC-AA-02 | Guest | BR1 to BR6 | `account`, `customer_profile` (`customer_type`, company fields), `cart`; `ck_customer_profile_company_fields`, `ck_customer_profile_contact_reachable` | `accounts.register_customer`, the same controls as UC-AA-01, plus `customer_profile.approval_status` and its reviewer columns (C-01 resolved) |
| UC-AA-03 | Admin | BR1 to BR6 | `customer_profile.approval_status`, `reviewed_by_id`, `reviewed_at`, `rejection_reason`; `audit_log` | `IsAdmin` plus the `customers.business.review` permission, row lock and status check inside the transaction |
| UC-AA-04 | Customer, Admin | BR1 to BR7 | `account` (`email`, `password`, `status`, `last_login`), `session`, `refresh_token` | `accounts.sign_in`, password hasher, sign in throttle, Origin and header checks, cookie attributes |
| UC-AA-05 | Customer, Admin | BR1 to BR4 | `refresh_token` (`revoked_at`, `revoked_reason = 'LOGOUT'`) | `accounts.revoke_family`, cookie clearing, Origin and header checks |
| UC-AA-06 | Customer, Admin | BR1 to BR4 | `session` by `account_id`, `refresh_token` by `session_id`, `account.token_version` | `accounts.revoke_family`, `ix_refresh_token_session` |
| UC-AA-07 | React client | BR1 to BR9 | `refresh_token` (`token_hash`, `expires_at`, `revoked_at`, `replaced_by_id`), `session` (`idle_expires_at`, `absolute_expires_at`, `revoked_at`), `account.status` | `accounts.rotate_refresh_token`, the transaction in `database-schema.md` section 4.8, `uq_refresh_token_replaced`, refresh throttle, the client refresh queue |
| UC-AA-08 | Customer, Admin | BR1 to BR5 | `session` (`started_at`, `last_used_at`, `device_label`, `ip_address`), `refresh_token` by `session_id` | Session list selector, `ix_refresh_token_session` |
| UC-AA-09 | Customer, Admin | BR1 to BR5 | `session` by `account_id`, `refresh_token` by `session_id` | `accounts.revoke_session` with reason `SESSION_REVOKED`, scoped queryset, audit record |
| UC-AA-10 | Customer | BR1 to BR5 | `account` names, phone, `customer_profile.preferred_language_code`; `uq_account_phone` | Profile selector and `accounts.update_profile`, `IsCustomer` |
| UC-AA-11 | Customer | BR1 to BR4 | `address`; `uq_address_default_per_customer` | Address service, scoped queryset |
| UC-AA-12 | Customer, Admin | BR1 to BR4 | `account.password`, every `session` and `refresh_token` of the account, `account.token_version` | Password change service, validators, password change throttle |
| UC-AA-13 | Customer, Admin | BR1 to BR5 | `account.email`, `account_token` with `purpose = 'EMAIL_CHANGE'` | Email change service, single use hashed token, the mailer (SMTP, an approved deployment dependency) |
| UC-AA-14 | Business Customer | BR1 to BR5 | `customer_profile` contact and company fields; legal change approval through `approval_status`; `audit_log` | Profile service, legal change approval service, audit record |
| UC-AA-15 | Individual Customer | BR1 to BR5 | `customer_profile.customer_type` and `approval_status` | Upgrade service, audit record |
| UC-AA-16 | Customer | BR1 to BR5 | `account.status`, every `session` of the account; retained `sales_order`, `invoice` | Closure service, `accounts.revoke_family`, A24 retention |
| UC-AA-17 | Super Admin | BR1 to BR5 | `account` (`role`, `is_staff`, `is_superuser`), `audit_log` | `accounts.create_admin_account`, `IsSuperAdmin`, `ck_account_role_staff`, `ck_account_superuser_staff` |
| UC-AA-18 | Super Admin | BR1 to BR7 | `admin_permission`, `audit_log` | `IsSuperAdmin`, the closed permission catalogue, per request evaluation |
| UC-AA-19 | Super Admin | BR1 to BR5 | `account.status`, `account.token_version`, every `session` and `refresh_token` of the target, `audit_log` | `IsSuperAdmin`, `accounts.revoke_family`, the self suspension and last Super Admin guards |
| UC-AA-20 | Admin, Super Admin | BR1 to BR6 | `account.password`, every `session` and `refresh_token` of the target, `account_token` with `purpose = 'PASSWORD_RESET'` and `requested_by_id`, `audit_log` | Password reset service, `IsSuperAdmin` for the assisted path, reset throttle, `PASSWORD_RESET_BY_ADMIN` and `PASSWORD_RESET_COMPLETED` |
| UC-AA-21 | Super Admin | BR1 to BR5 | `audit_log` | `IsSuperAdmin`, an append only read model, no update and no delete endpoint |
| UC-AA-25 | Customer | BR1 to BR6 | `account.status`, `account.token_version`, `account_token` with `purpose = 'REACTIVATION'`, `audit_log` | `POST auth/reactivate/` in two calls, password plus emailed token (`AQ-14`), per address and per IP throttle, append-only transition record |
| UC-AA-22 | Guest | BR1 to BR5 | `category`, `category_translation`, `product`, `product_translation`, `product_image`, `inventory` (read only), `language` | `AllowAny`, the public product serializer that omits price and quantity, the translation fallback mixin |
| UC-AA-23 | Guest | BR1 to BR4 | None. Browser storage only (A32) | The React cart store, no endpoint |
| UC-AA-24 | Customer | BR1 to BR5 | `cart`, `cart_item`, `product`, `inventory` | `cart.merge_guest_cart` in one transaction with row locks |

## 5. Business rule index

The specification numbers its rules inside each use case. The stable reference is `UC-AA-nn BRn`.

| Reference | Rule in one line | Related requirement or decision |
| --- | --- | --- |
| UC-AA-01 BR1 | Public registration creates a Customer and nothing else | R7, R8, D-01 |
| UC-AA-01 BR2 | Account, profile and cart are created in one transaction | D-04 |
| UC-AA-01 BR3 | An individual account is Active on creation, with no email verification | D-03 |
| UC-AA-01 BR4 | The password is stored only as a hash and never logged | NFR-AA-02 |
| UC-AA-02 BR2 | The role is `CUSTOMER` in every business approval state | D-02, D-06 |
| UC-AA-02 BR4 | A pending business customer signs in and uses ordinary functionality | D-05 |
| UC-AA-02 BR6 | Business approval introduces no special pricing | R1, R2, D-53 |
| UC-AA-03 BR2 | Approval and rejection are audited with previous and new status | D-37 |
| UC-AA-03 BR3 | Rejection never converts a business customer into an individual | D-06 |
| UC-AA-04 BR2 | A wrong email and a wrong password produce the same response | D-08 |
| UC-AA-04 BR5 | The refresh token never reaches the body, storage or a log | D-09, D-16 |
| UC-AA-06 BR2 | The token version is raised so live access tokens stop working | `account.token_version` (C-06 resolved) |
| UC-AA-07 BR1 | 15 minute access token; 1 day idle and 7 day absolute refresh | D-13, D-14 |
| UC-AA-07 BR3 | A refresh token is single use and rotation is transactional | D-15 |
| UC-AA-07 BR5 | Reuse ends its own session and only its own session | D-17 |
| UC-AA-07 BR7 | One refresh in flight, coordinated across tabs, nothing persisted | D-18 |
| UC-AA-08 BR2 | A session is one device | A38, D-43 |
| UC-AA-09 BR3 | A device revoked from the session list uses `SESSION_REVOKED`, from a closed set | `ck_session_revoked_reason`, `ck_refresh_token_revoked_reason` |
| UC-AA-25 BR1 | Only the customer restores a voluntarily closed account | A-11, A-15 |
| UC-AA-25 BR2 | The identity check is the password plus a single-use emailed token | AQ-14, NFR-AA-13 |
| UC-AA-10 BR5 | A profile change never reaches a historical document | R16, D-28 |
| UC-AA-11 BR2 | An address is convenience data, never a document source | D-28 |
| UC-AA-12 BR3 | A password change ends every session including the current one | D-30 |
| UC-AA-13 BR1 | An email change needs ownership verification although registration does not | D-31 |
| UC-AA-14 BR2 | Legal company information changes only with approval | D-33 |
| UC-AA-15 BR1 | An upgrade changes the profile and never creates a second account | D-34, AD-04 |
| UC-AA-16 BR1 | Closure is deactivation, never deletion | A24, D-36 |
| UC-AA-18 BR3 | A custom permission never grants a Super Admin capability | D-24 |
| UC-AA-19 BR1 | Suspension revokes every session and rejects every request at once | D-38 |
| UC-AA-20 BR2 | An assisted reset is audited, and the password never is | D-42 |
| UC-AA-22 BR3 | A guest never sees a price, and the omission is in the serializer | R11, D-47 |
| UC-AA-24 BR2 | Not every guest line merges unchanged, and every exception is reported | D-50 |

## 6. Gaps found

### 6.1 Requirements in this domain with no use case of their own

Each of these is a constraint rather than a goal, and each is specified somewhere other than in a use case. None is unaddressed.

| Requirement | Why it has no use case | Where it is specified |
| --- | --- | --- |
| CSRF protection on the cookie endpoints | A control, not a goal | Specification section 5.1, NFR-AA-05, `authentication-authorization.md` section 5.2 |
| Rate limiting on authentication endpoints | A control, not a goal | Specification section 5.5, NFR-AA-09 |
| Strong password policy | A step inside three use cases | UC-AA-01 step 2, UC-AA-12 step 3, UC-AA-20 step 5, NFR-AA-03 |
| Audit logging of every administrative action | A step inside every audited use case. Writing a record is not a goal any actor pursues; reading the trail is, and that is UC-AA-21 | Specification section 5.3, D-37 |
| Concurrent administrator operations on orders and quotations | A backend invariant, not a goal | Specification section 5.4, with the guards cited from `database-schema.md` sections 4.2 to 4.6 |
| Authorization enforced on every protected API | A constraint on all twenty five use cases | Specification section 9, NFR-AA-07, `permission-matrix.md` |
| Guest appears as an actor in the diagrams | A modelling requirement, satisfied in the diagrams | `use-case-diagrams.md` sections 1 and 7 |

### 6.2 Use cases with no baseline rule behind them

Five use cases trace to the phase brief's decisions or contract decisions and to no rule of the 28, because the baseline predates them. This is stated rather than papered over, because a reviewer will ask why a use case has no `R-n` reference.

| Use case | Traces to | Why there is no baseline rule |
| --- | --- | --- |
| UC-AA-08 View Active Sessions | D-43, D-54 | The baseline's session rule is R28, which covers revocability and single use, not a session list |
| UC-AA-09 Revoke a Session | D-44, D-45 | As above |
| UC-AA-18 Manage Administrator Permissions | D-22, D-23, D-24 | The baseline fixes two roles and one Super Admin rule (R9) and says nothing about per administrator permissions |
| UC-AA-21 Review the Administrative Audit Trail | D-37 | The baseline has no auditing rule; `database-schema.md` section 2 records that explicitly |
| UC-AA-25 Customer Self-Reactivation | A-11, A-15, AQ-04, AQ-14 | The baseline fixes no rule for restoring a closed account; the state model and the owner's closure answer do, and the contract decides the shape and the identity check |

### 6.3 Requirements that cannot be implemented on v1.1

These are the conflicts. Each has a full record in `decision-and-conflict-register.md`.

| Requirement | Conflict | Effect on traceability |
| --- | --- | --- |
| Business approval status gates business privileges | C-01, resolved | `customer_profile.approval_status` with its reviewer columns. UC-AA-02, UC-AA-03, UC-AA-14, UC-AA-15 and matrix section 6 trace to it |
| Every administrative action is audited | C-02, resolved | `audit_log`. UC-AA-03, UC-AA-14, UC-AA-17, UC-AA-18, UC-AA-19 and UC-AA-21 trace to it |
| Custom administrator permissions | C-03, resolved | `admin_permission`. UC-AA-18 and matrix section 8 trace to it |
| Immediate invalidation of access tokens after a password change or forced sign out | C-06, resolved | `account.token_version`. UC-AA-06, UC-AA-12 and UC-AA-19 trace to it |
| Session list with last used time and device information | C-04, resolved | `session.last_used_at` and `session.device_label`. UC-AA-08 traces to both |
| 1 day idle and 7 day absolute session limits | C-05, resolved | `session.idle_expires_at` and `session.absolute_expires_at`, held by their check constraints. UC-AA-07 traces to both |
| Email change verification and self service password reset | C-08, resolved | `account_token` with its purposes, plus the SMTP dependency. UC-AA-13 and UC-AA-20 trace to it |

### 6.4 Two approved mechanisms with no use case or no operation behind them

Two items in the approved architecture and contract have no use case of their own in this package. Both are recorded rather than invented.

| Item | State | Why | Where it is recorded |
| --- | --- | --- | --- |
| `ADMIN_REVOKED`, an administrator forcing a sign-out on another account without changing its status | No producer | The approved contract has no such operation: `PATCH /api/v1/admin/accounts/{id}/` (API-078) changes `status`, and a suspension revokes with `ACCOUNT_SUSPENDED`. The reason stays in the closed set for the operation that will need it | `authentication-authorization.md` section 3.4, `ck_session_revoked_reason`, UC-AA-19 BR6 |
| A legal company information change request and its approval | Deferred | The contract records that the flow has no storage and no endpoint (`AQ-06`). The rule (D-33) is approved; the mechanism is not in this release | UC-AA-14 A1, `permission-matrix.md` sections 5.1 and 5.2, `api-authentication-authorization.md` section 7.1 |

Neither is a gap in the use cases. One is an approved mechanism waiting for an operation, and the other is an approved rule whose storage the contract has deferred.

## 7. Proposed identifier scheme

The brief asks for a recommendation rather than a fabricated scheme. Here is one, offered for adoption if the owner ever numbers the baseline. The baseline is now committed and carries no identifiers, so this scheme stays a proposal and is not applied.

### 7.1 What to commit

Done on 9 December 2026, and not as this section first proposed. The owner supplied the baseline itself and approved committing it verbatim (A-20, C-09), so the file is `docs/project-management/toolhub-requirements-v2.md`, the whole document rather than five sections, under the name he gave it.

### 7.2 What to number

| Prefix | Subject | Example | Rule |
| --- | --- | --- | --- |
| `FR-nn` | Functional requirement, one per actor visible capability | `FR-07 Public registration creates a Customer account` | Stable once issued, never renumbered, retired rather than reused |
| `NFR-nn` | Non functional requirement, with a measure | `NFR-03 Passwords meet the configured policy` | One measure per requirement |
| `RB-nn` | Business rule from the baseline, one per invariant it states | `RB-21 A business account carries company data` | Referenced by use case steps. `RB-` rather than `BR-` so it cannot be confused with the use-case-local rule numbers this package already uses, such as `UC-AA-06 BR1` |
| `AC-nn` | Actor definition | `AC-04 Super Admin` | Matches the database representation |

### 7.3 How the existing rule numbers map

**Updated 9 December 2026.** The baseline was revised in place to version 3 and now carries 28 numbered rules in its section 8, so rows 26 to 28 of `database-schema.md` section 13 have a source and C-11 is closed. Rules 1 to 25 are unchanged in number and meaning; BR-26 to BR-28 are the three that were added.

The 28 rules in `database-schema.md` section 13 are `RB-01` to `RB-28` with the same order and the same subjects, so every existing citation in the database package remains valid. This package replaces `R-n` with `RB-nn` in one pass, and nothing else changes.

### 7.4 What this package already provides

- 25 use case identifiers, `UC-AA-01` to `UC-AA-25`, stable and unique.
- 60 decision records, `D-01` to `D-60`, each with its source and status.
- 15 non functional requirements, `NFR-AA-01` to `NFR-AA-15`, each with a proposed measure, explicitly labelled proposed.
- A business rule index in section 5, referenced as `UC-AA-nn BRn`.

## 8. Non functional traceability

| NFR | Use cases that depend on it | Architecture control that provides it |
| --- | --- | --- |
| NFR-AA-01 HTTPS only | UC-AA-04, UC-AA-07, UC-AA-13, UC-AA-20 | `SECURE_SSL_REDIRECT`, `Secure` cookie, HSTS |
| NFR-AA-02 Secret confidentiality | UC-AA-01, UC-AA-04, UC-AA-12, UC-AA-20 | Password hasher, log rules, audit record rules |
| NFR-AA-03 Password policy | UC-AA-01, UC-AA-12, UC-AA-20 | Django validators |
| NFR-AA-04 Bilingual, coded errors | all 25 | The error envelope, `Accept-Language` |
| NFR-AA-05 CSRF defence | UC-AA-04, UC-AA-05, UC-AA-07 | Origin check, custom header, `SameSite`, CORS allowlist |
| NFR-AA-06 XSS defence | UC-AA-22, UC-AA-24, and every screen that renders customer input | Escaping, CSP, no `dangerouslySetInnerHTML` |
| NFR-AA-07 Server side authorization | all 25 | Permission classes, scoped querysets, the per-request session check |
| NFR-AA-08 Audit completeness | UC-AA-03, UC-AA-14, UC-AA-17 to UC-AA-21 | `audit_log`, written in the same transaction as the change (C-02 resolved) |
| NFR-AA-09 Rate limiting | UC-AA-01, UC-AA-02, UC-AA-04, UC-AA-07, UC-AA-12 | Throttles counted in the database |
| NFR-AA-10 Authentication performance | UC-AA-04, UC-AA-07 | `uq_refresh_token_hash`, one primary key read per request |
| NFR-AA-11 Concurrency safety | UC-AA-07, UC-AA-24 | Row locks, one transaction per operation |
| NFR-AA-12 Metadata minimisation | UC-AA-08, UC-AA-22, UC-AA-23 | Minimal device metadata, no guest rows |
| NFR-AA-13 Single use tokens | UC-AA-13, UC-AA-20 | Hashed, expiring, used-once tokens |
| NFR-AA-14 Retention | UC-AA-16, UC-AA-19, UC-AA-21 | `account.status`, `ON DELETE RESTRICT`, append only audit |
| NFR-AA-15 Payload minimisation | UC-AA-22 | The public serializer omits the fields |

## 9. Validation performed on this matrix

| # | Check | Result |
| --- | --- | --- |
| 1 | Every use case in the specification appears in section 4 | Passed. 25 rows |
| 2 | Every `R-n` cited exists in `database-schema.md` section 13 | Passed. R1, R2, R7, R8, R9, R10, R11, R14, R16, R21, R28 |
| 3 | No requirement identifier is presented as the project's own when it is not | Passed. Section 1 states the gap; `NFR-AA-nn` is labelled proposed; `D-nn` is labelled as this package's |
| 4 | Every database entity named exists in v1.2, or is marked with the conflict that says it does not | Passed. `account`, `customer_profile`, `address`, `cart`, `cart_item`, `session`, `refresh_token`, `account_token`, `admin_permission`, `audit_log`, `language`, `category`, `category_translation`, `product`, `product_translation`, `product_image`, `inventory`, `sales_order`, `invoice`, `quotation`. C-01 to C-11 are all resolved, and the entities and definitions they needed now exist |
| 5 | Every architecture component named exists in the architecture package | Passed. The service functions are from `backend-modules.md` section 8; the controls are from `authentication-authorization.md` sections 5 to 8 |
| 6 | Uncovered requirements are identified rather than omitted | Passed. Section 6.1 for constraints, 6.2 for use cases with no baseline rule, 6.3 for requirements that cannot be implemented yet |
| 7 | Requirements from other domains are named as out of scope rather than as gaps | Passed. Section 2.2 |
| 8 | The recommendation does not fabricate identifiers | Passed. Section 7 proposes a scheme and a mapping, and adopts neither unilaterally |
| 9 | The matrix agrees with the approved contract on every deferred item | Passed. Section 6.4 records the two approved mechanisms that have no use case or no operation, and names the decision that defers each |

**Document status: Approved. Package status: Approved by the project owner on 10 December 2026.**
