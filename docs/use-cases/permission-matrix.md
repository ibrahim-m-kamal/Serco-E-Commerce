# ToolHub Authorization and Permission Matrix: Accounts and Authentication

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `permission-matrix.md` |
| Package | Use Case Design Package (Accounts and Authentication) v1.4 |
| Version | 1.4 |
| Status | **Approved** by the project owner on 10 December 2026, at version 1.4 after the independent review recorded in `decision-and-conflict-register.md` section 7 |
| Date | 10 December 2026 |
| Depends on | `docs/architecture/authentication-authorization.md` sections 10 and 11, `docs/database/database-schema.md` sections 3.1 and 3.2, `accounts-authentication-use-case-specification.md` |
| Scope | Who may do what in the Accounts and Authentication domain, separated into four axes |

## 1. Why the matrix is split into four axes

A single "who can do what" table hides four different questions, and the brief asks for them separately because they fail differently:

| Axis | The question | Where it is stored | What happens when it says no |
| --- | --- | --- | --- |
| **A. Authentication** | May this person sign in at all? | `account.status = 'ACTIVE'`, the password hash | 401 at sign in, no session created |
| **B. Authorization** | May this account perform this operation? | `account.role`, `is_staff`, `is_superuser`, plus custom admin permissions | 403, or 404 where the object is not theirs |
| **C. Business eligibility** | May this business customer use business specific features? | `customer_profile.approval_status`, `reviewed_by_id`, `reviewed_at`, `rejection_reason` (C-01 resolved) | 403 on the business endpoint, while every ordinary customer operation still works |
| **D. Account status restrictions** | What does an inactive account lose, and how fast? | `account.status`, `account.token_version`, `session.revoked_at` (C-06 and C-04 resolved) | every protected request refused immediately, every session revoked |

Keeping them apart matters because they are independent. An approved business customer whose account is suspended is axis C yes and axis A no. A rejected business customer is axis C no and axis B and A yes. Collapsing them into one column is how a system ends up refusing sign in to a customer whose company registration was rejected, which is exactly what the brief forbids.

## 2. The seven columns, and what each one is

| Column | Role value | Stored state | What it is |
| --- | --- | --- | --- |
| **Guest** | none | no row anywhere | An anonymous authorization context. Not a role, not an account, not a session (D-52) |
| **Individual Customer** | `CUSTOMER` | `customer_type = 'INDIVIDUAL'`, `status = 'ACTIVE'` | The Customer baseline |
| **Business Customer, Pending Review** | `CUSTOMER` | `customer_type = 'BUSINESS'`, approval pending, `status = 'ACTIVE'` | The Customer baseline plus a withheld business tier |
| **Business Customer, Approved** | `CUSTOMER` | `customer_type = 'BUSINESS'`, approval granted, `status = 'ACTIVE'` | The Customer baseline plus the business tier |
| **Business Customer, Rejected** | `CUSTOMER` | `customer_type = 'BUSINESS'`, approval refused, `status = 'ACTIVE'` | The Customer baseline only. **Not** converted to an individual account (D-06) |
| **ADMIN** | `ADMIN` | `is_staff = true`, `is_superuser = false`, `status = 'ACTIVE'` | The administrative baseline |
| **SUPER_ADMIN** | `ADMIN` | `is_staff = true`, `is_superuser = true`, `status = 'ACTIVE'` | The administrative baseline plus governance |

Three facts hold across every row of this document:

1. **Business approval status is not a role.** Every business column has `role = 'CUSTOMER'`. Approval changes a profile field and nothing else.
2. **SUPER_ADMIN is not a third role value.** It is `is_superuser = true` on an `ADMIN` account, and two database check constraints keep the three columns consistent: `ck_account_role_staff` and `ck_account_superuser_staff` (AD-05).
3. **Guest is not a column that can be granted.** There is no permission, no flag and no request field that turns an account into a guest or a guest into anything. A guest is what the system sees when no credential is presented.

## 3. Legend

| Mark | Meaning |
| --- | --- |
| `Y` | Allowed |
| `N` | Denied |
| `O` | Allowed on the actor's own records only, enforced by starting the queryset from the authenticated customer |
| `R` | Read only |
| `n/a` | The operation has no meaning for this actor |
| `+` | Part of the role baseline, and removable by a custom permission `DENY` on that administrator |
| `-` | Not part of the role baseline, and addable by a custom permission `ALLOW` on that administrator, except where the row is marked **never** |

A mark with no `+` or `-` is fixed by the role and cannot be changed by a custom permission.

## 4. Axis A: Authentication

| Operation | Guest | Individual Customer | Business Pending | Business Approved | Business Rejected | ADMIN | SUPER_ADMIN |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Register a public account | Y | n/a | n/a | n/a | n/a | n/a | n/a |
| Sign in with email and password | n/a | Y | Y | Y | Y | Y | Y |
| Sign in while the account is inactive | n/a | N | N | N | N | N | N |
| Receive an access token in the response body | n/a | Y | Y | Y | Y | Y | Y |
| Receive the refresh token as an `HttpOnly` cookie | n/a | Y | Y | Y | Y | Y | Y |
| Read the refresh token from JavaScript or storage | n/a | N | N | N | N | N | N |
| Refresh the session (UC-AA-07) | n/a | Y | Y | Y | Y | Y | Y |
| Sign out of the current device (UC-AA-05) | n/a | Y | Y | Y | Y | Y | Y |
| Sign out of all devices (UC-AA-06) | n/a | Y | Y | Y | Y | Y | Y |
| View own active sessions (UC-AA-08) | n/a | O | O | O | O | O | O |
| Revoke one of own sessions (UC-AA-09) | n/a | O | O | O | O | O | O |
| Change own password (UC-AA-12) | n/a | Y | Y | Y | Y | Y | Y |
| Change own email address (UC-AA-13) | n/a | Y | Y | Y | Y | Y | Y |
| Recover own access by email (UC-AA-20) | n/a | Y | Y | Y | Y | Y | Y |
| Have a password reset performed by a Super Admin | n/a | N | N | N | N | N | Y |

Notes on axis A:

- **A business customer signs in in every approval state.** Pending and rejected businesses are fully authenticated customers. Withholding business privileges never means refusing sign in (D-05, D-06).
- **Sign in while inactive is denied for every actor, including a Super Admin.** There is no exception, because an exception would be an unrevocable credential.
- **Session operations are `O`, own only.** An administrator does not read another person's session list as part of ordinary administration; a Super Admin may revoke another administrator's sessions through UC-AA-19, which is a governance action on the account, not a view of the session list.
- **Assisted reset is Super Admin only**, and it is the only path by which one person sets another person's password.

## 5. Axis B: Authorization

### 5.1 Accounts and profile resources

| Operation | Guest | Individual Customer | Business Pending | Business Approved | Business Rejected | ADMIN | SUPER_ADMIN |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Read the public catalog | Y | Y | Y | Y | Y | Y | Y |
| Read own profile | n/a | O | O | O | O | O | O |
| Update own profile, contact and personal fields | n/a | O | O | O | O | O | O |
| Manage own address book, including the default address | n/a | O | O | O | O | O | O |
| Update legal company information directly | n/a | n/a | N | N | N | n/a | n/a |
| Request a change to legal company information | n/a | n/a | N | N | N | n/a | n/a |
| Submit a business upgrade request | n/a | Y | n/a | n/a | n/a | n/a | n/a |
| Close own account | n/a | O | O | O | O | N | N |
| Reactivate own voluntarily deactivated account (UC-AA-25) | n/a | O **own only** | O **own only** | O **own only** | O **own only** | N | N |
| Write `role`, `is_staff` or `is_superuser` through any profile endpoint | n/a | N | N | N | N | N | N |
| Edit legal company information on the profile endpoint | n/a | n/a | N | N | N | n/a | n/a |

**Legal company information is read only in this release.** The approved contract records that the change-request and approval flow has no storage and no endpoint (`AQ-06`, `api-authentication-authorization.md` section 7.1), so a write is refused with `400 FIELD_NOT_WRITABLE` and the rows above are `N` rather than a capability. The rule that a legal change needs approval (D-33) is unchanged and is carried by UC-AA-14 A1; what is deferred is the mechanism.

### 5.2 Customer administration

| Operation | Guest | Individual Customer | Business Pending | Business Approved | Business Rejected | ADMIN | SUPER_ADMIN |
| --- | --- | --- | --- | --- | --- | --- | --- |
| List and search customers | n/a | N | N | N | N | Y `+` | Y |
| Read a customer's profile and company data | n/a | N | N | N | N | Y `+` | Y |
| Approve or reject a business registration (UC-AA-03) | n/a | N | N | N | N | Y `+` | Y |
| Approve or reject a legal company information change | n/a | N | N | N | N | Y `+` (deferred, `AQ-06`) | Y (deferred, `AQ-06`) |
| Deactivate a customer account | n/a | N | N | N | N | Y `+` | Y |
| Reactivate a customer account | n/a | N | N | N | N | N **never** | Y **suspended only** |
| Change a customer's business approval status directly, without a review | n/a | N | N | N | N | N | N |

### 5.3 Administrator governance

| Operation | Guest | Individual Customer | Business Pending | Business Approved | Business Rejected | ADMIN | SUPER_ADMIN |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Create an administrator account (UC-AA-17) | n/a | N | N | N | N | N **never** | Y |
| Create another Super Admin (UC-AA-17) | n/a | N | N | N | N | N **never** | Y |
| List administrator accounts | n/a | N | N | N | N | N **never** | Y |
| Manage administrator permissions (UC-AA-18) | n/a | N | N | N | N | N **never** | Y |
| Suspend or reactivate an administrator (UC-AA-19) | n/a | N | N | N | N | N **never** | Y |
| Perform an assisted password reset (UC-AA-20) | n/a | N | N | N | N | N **never** | Y |
| Read the administrative audit trail (UC-AA-21) | n/a | N | N | N | N | N `-` | Y |
| Suspend the last active Super Admin, or oneself | n/a | N | N | N | N | N | N |

**The `never` marks are the core of the escalation rule.** No custom permission can produce them, because the permission catalogue does not contain them (D-24; C-03 resolved by `admin_permission`). A Super Admin capability is reachable only through `is_superuser`, and the only code path that writes `is_superuser` is UC-AA-17.

The audit trail is marked `-` rather than **never**: it is not in the Admin baseline, and a Super Admin could grant it to a named administrator. The brief says only a Super Admin reads the trail; it does not forbid a Super Admin delegating the read. The project owner answered Q-14b on 9 December 2026: a Super Admin may grant `audit.read` to an ordinary administrator, every audit-log read is itself audited, and delegating a capability that is Super-Admin-only is forbidden (A-18). The row therefore stays `-` and never becomes **never**.

### 5.4 Other domain operations, at the level this phase needs

These are named only because the Accounts and Authentication rules refer to them. Their detailed matrices belong to their own phases.

| Operation | Guest | Customer (all types) | ADMIN | SUPER_ADMIN |
| --- | --- | --- | --- | --- |
| View product price | N | Y | Y | Y |
| View exact stock quantity | N | Y | Y | Y |
| View general availability only (In Stock / Out of Stock) | Y | Y | Y | Y |
| Create an order | N | Y | N | N |
| Submit an RFQ | N | approved business only (axis C) | N | N |
| Confirm, reject, cancel or deliver an order | N | N | Y `+` | Y |
| Adjust stock | N | N | Y `+` | Y |
| Read or update store settings | N | N | Y `+` | Y |
| Read the dashboard summary | N | N | Y `+` | Y |

## 6. Axis C: Business eligibility

Business eligibility is a separate axis because it changes what an already authorized customer may reach, and because it is the only axis that lives on the profile rather than on the account.

| Business specific operation | Individual | Business Pending | Business Approved | Business Rejected |
| --- | --- | --- | --- | --- |
| Submit a business RFQ | N | **N** | **Y** | **N** |
| Read business account information (company record, approval status, legal change history) | n/a | Y (own, read) | Y (own) | Y (own, read) |
| Request a legal company information change | n/a | N (deferred, `AQ-06`) | N (deferred, `AQ-06`) | N (deferred, `AQ-06`) |
| Place an ordinary order at standard prices | Y | Y | Y | Y |
| Manage the account and the address book | Y | Y | Y | Y |
| Browse the catalog with prices | Y | Y | Y | Y |
| Receive special or negotiated pricing because of approval | N | N | **N** | N |
| Convert a quoted RFQ into an order | n/a | N | Y | N |

**The two rows that carry the whole design.**

1. A pending business customer may browse, manage the account and place ordinary orders, and may not use a business feature. That is the exact combination the brief requires, and it is expressible only if the approval status is stored separately from the role (conflict C-01).
2. Business approval does not introduce pricing. Standard prices are the same for every customer and bulk buying runs through RFQ (R1, R2, D-53). An approved business customer therefore gains a *channel*, not a *discount*.

## 7. Axis D: Account status restrictions

| Account state | Sign in | Refresh | Ordinary protected request with a live access token | Sensitive operation | Existing sessions |
| --- | --- | --- | --- | --- | --- |
| Active | Allowed | Allowed | Allowed within role and eligibility | Allowed within role, after a session and status re-check | Live |
| Deactivated or suspended | **Denied** | **Denied** | **Refused immediately**, whatever the access token says | Refused | Every session revoked with `ACCOUNT_SUSPENDED` (suspension) or `ACCOUNT_DEACTIVATED` (deactivation) |
| Closed by the customer | Denied | Denied | Refused immediately | Refused | Every session revoked with `ACCOUNT_DEACTIVATED` |

**Why "immediately" is achievable.** The permission classes read `role`, `is_staff` and `status` from the `account` row on every request, so a suspension takes effect at the next request rather than at the next token expiry (`authentication-authorization.md` section 2). This is the one place where the architecture deliberately pays a primary-key read per request.

**The window the brief names, and how it is closed.** A revoked session's access token is refused at the very next request, because every authenticated request validates the session row named by `sid` (`authentication-authorization.md` section 17; `api-contract-specification.md` section 3, checks 3 and 4). The earlier statement in this document, that an ordinary request may continue on an already issued access token after its session is revoked, is withdrawn: it described the v1.1 design and contradicts the approved architecture and the approved contract. `account.token_version` remains the account-wide lever for a credential change or a forced sign-out, and one write invalidates every token of the account (C-06 resolved).

**Suspension and deactivation are two stored states.** `account.status` holds `ACTIVE`, `SUSPENDED` and `DEACTIVATED` (Q-10a, answered on 9 December 2026). Both inactive states deny every protected request, and the difference is the one that matters operationally: a suspension is a reversible hold and a deactivation is a closure. Each is recorded with its reason in `audit_log`.

## 8. Custom administrator permissions

### 8.1 The two effects, and why both are needed

| Effect | What it does | Why it cannot be left out |
| --- | --- | --- |
| `DENY` | Removes a permission that the Admin baseline normally grants | The brief requires that custom permissions can **restrict** what an administrator may do. A grant-only model cannot express a restriction |
| `ALLOW` | Adds a permission that the Admin baseline does not grant | The brief requires that custom permissions can **grant beyond** the baseline |

A stored model with only grants would satisfy the second requirement and silently fail the first. This is the practical reason the storage needs an `effect` column and not just a join table (`admin_permission.effect`, C-03 resolved).

### 8.2 The permission catalogue

The catalogue is a closed set defined in code, and it is what makes "never a Super Admin capability" checkable rather than aspirational.

| Code | Operation | In the Admin baseline | Deniable | Grantable beyond the baseline |
| --- | --- | --- | --- | --- |
| `customers.read` | List and read customers | Yes | Yes | n/a, already in the baseline |
| `customers.deactivate` | Suspend or deactivate a customer account. Reactivating a suspended account is a Super Admin capability and not a code, and a customer who closed their own account returns only through `auth/reactivate/` | Yes | Yes | n/a |
| `customers.business.review` | Approve or reject a business registration | Yes | Yes | n/a |
| `customers.legal.review` | Approve or reject a legal company information change | Yes | Yes | n/a |
| `orders.manage` | Confirm, reject, cancel, deliver | Yes | Yes | n/a |
| `inventory.adjust` | Adjust stock | Yes | Yes | n/a |
| `settings.manage` | Read and update store settings | Yes | Yes | n/a |
| `dashboard.read` | Read the dashboard summary | Yes | Yes | n/a |
| `catalog.manage` | Create and update categories, products and product images | Yes | Yes | n/a |
| `quotations.manage` | Respond to an RFQ and reject one | Yes | Yes | n/a |
| `inventory.read` | Read stock positions and the stock ledger | Yes | Yes | n/a |
| `invoices.read` | Read invoices and download their PDFs | Yes | Yes | n/a |
| `refunds.process` | Complete, fail or reject a refund | Yes | Yes | n/a |
| `audit.read` | Read the administrative audit trail | **No** | n/a | Yes, by a Super Admin, and every read is audited (A-18, Q-14b) |
| `admins.create` | Create an administrator account | No | n/a | **Never** |
| `admins.permissions` | Manage administrator permissions | No | n/a | **Never** |
| `admins.suspend` | Suspend or reactivate an administrator | No | n/a | **Never** |
| `admins.reset` | Perform an assisted password reset | No | n/a | **Never** |

**The closed set is 18 codes.** The first eight predate the owner's `AQ-13` decision, which added the five codes that follow them, `catalog.manage`, `quotations.manage`, `inventory.read`, `invoices.read` and `refunds.process`; `audit.read` and the four `admins.*` codes complete the set, and `AQ-15` removed `refunds.request`, so it appears nowhere. `customers.legal.review` is in the catalogue and gates no endpoint in this release, because the flow it belongs to is deferred (`AQ-06`). `docs/api/api-authentication-authorization.md` section 7.1 lists the same 18 codes against the endpoints each one gates, and the two lists must agree: a code here that is missing there, or the reverse, is a defect in one of them.

### 8.3 What a custom permission can never do

1. Grant a Super Admin capability. The codes for those are absent from the catalogue, so a request that names one fails validation rather than being silently ignored.
2. Bypass a security control. Denying a permission that a control depends on, for example the permission that gates the audit read on a review action, is refused.
3. Bypass a business invariant. A permission changes what an administrator may attempt, never what the data allows: two administrators still cannot confirm the same order twice, because the guard is the row lock and the ledger index, not the permission.
4. Apply to a customer. Custom permissions are administrator only. A customer's capabilities come from the Customer baseline plus the business approval status.
5. Survive a change of role. An account that is no longer an `ADMIN` has no custom permissions in effect, whatever rows remain.
6. Be read from a token. Permissions are evaluated per request, so a change applies immediately.

### 8.4 The effective permission of an administrator

For one administrator and one catalogue code:

1. If a `DENY` grant exists for the account, the permission is denied.
2. Otherwise, if an `ALLOW` grant exists, the permission is allowed.
3. Otherwise, the Admin baseline decides.

The order matters: a denial beats a grant, so an explicit restriction cannot be silently overridden by a later broadening. That precedence is the only one that keeps "restrict" meaningful.

## 9. Guest: what the column means

| Aspect | Rule |
| --- | --- |
| Stored representation | None. No row, no session, no anonymous cart (A32, D-52) |
| Authorization mechanism | `AllowAny` on the public catalog reads; the absence of a credential everywhere else |
| Cart | Browser `localStorage`, product identifiers and quantities only |
| Price | Never returned. The field is absent from the public serializer, not empty |
| Stock | General availability only, In Stock or Out of Stock, with no number |
| Order and RFQ | Forbidden. An account is required first |
| Profile, order history, dashboard, admin APIs | Forbidden, and answered with 401 rather than 404 so the client can offer sign in |
| Audit trail | None. A guest action is not an administrative action, so nothing is written to `audit_log` |
| Becoming a customer | Sign in or register, then merge the guest cart (UC-AA-24) |

## 10. What this matrix deliberately does not cover

- **Object level scope per document.** The matrix says `O` for own records. How that is enforced, a queryset that starts from `request.user.customer_profile` and produces 404 for another customer's identifier, is in `authentication-authorization.md` section 10.4 and in the specification section 5.2.
- **The Orders, Quotations, Inventory, Billing and Settings matrices in full.** Section 5.4 shows only the rows the Accounts and Authentication rules refer to.
- **Interface visibility.** Every row is a server rule. A hidden button is not a permission, and a visible one is not a grant.
- **Field level permissions inside a resource.** For example which fields of a customer record an administrator may see. That belongs to the API contract phase.

## 11. Validation performed on this matrix

| # | Check | Result |
| --- | --- | --- |
| 1 | The seven required columns are present, in the order the brief lists them | Passed |
| 2 | Authentication, authorization, business eligibility and account status are four separate sections | Passed, sections 4 to 7 |
| 3 | Business approval status is never presented as a role | Passed. Every business column shows `role = 'CUSTOMER'` |
| 4 | A rejected business customer keeps every ordinary customer right | Passed, sections 5.1, 5.2 and 6 |
| 5 | A pending business customer can browse, manage the account and order, and cannot use a business feature | Passed, section 6 |
| 6 | No column grants a price or a stock quantity to a guest | Passed, sections 5.4 and 9 |
| 7 | Custom permissions can both restrict and extend the Admin baseline | Passed, section 8.1 and 8.2 |
| 8 | No custom permission reaches a Super Admin capability | Passed, section 8.2 `Never` rows and section 8.3 |
| 9 | Every row that depends on a resolved conflict or an owner answer names the column that carries it | Passed. Business eligibility names `customer_profile.approval_status` (C-01), custom permissions name `admin_permission` (C-03), account-wide token invalidation names `account.token_version` (C-06), and the three account states name `account.status` (Q-10a, A-11) |
| 10 | Every operation named here maps to a use case or is explicitly out of scope | Passed. Section 5.4 names the other domains, and every other row maps to a `UC-AA-nn` |
| 11 | The matrix agrees with the approved architecture and contract on session revocation | Passed. Section 7 states that a revoked session stops its access tokens at once, which is `authentication-authorization.md` section 17 and `api-contract-specification.md` section 3. The sentence that said the opposite was withdrawn in the review of 10 December 2026 |
| 12 | The matrix agrees with the approved contract on what is deferred | Passed. The legal information change flow is marked deferred in sections 5.1 and 5.2, and names `AQ-06` |

**Document status: Approved. Package status: Approved by the project owner on 10 December 2026.**
