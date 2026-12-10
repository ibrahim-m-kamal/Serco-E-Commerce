# ToolHub Use Case Specification: Accounts and Authentication

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `accounts-authentication-use-case-specification.md` |
| Package | Use Case Design Package (Accounts and Authentication) v1.4 |
| Version | 1.4 |
| Status | **Approved** by the project owner on 10 December 2026, at version 1.4 after the independent review recorded in `decision-and-conflict-register.md` section 7 |
| Date | 10 December 2026 |
| Depends on | `docs/database/database-schema.md` (v1.2, revision 8), `docs/database/data-dictionary.md` (v1.2), `docs/database/ERD.md` (v1.2), `docs/architecture/architecture-overview.md` (v1.3.1), `docs/architecture/authentication-authorization.md` (v1.3.1), `docs/architecture/architecture-decisions.md` (v1.3.1, AD-01 to AD-43), `docs/architecture/backend-modules.md` (v1.3.1), `docs/architecture/api-architecture.md` (v1.3.1), `docs/architecture/key-workflows.md` (v1.3.1), `docs/api/api-authentication-authorization.md` (v1.1.1), `docs/api/api-contract-specification.md` (v1.1.1) |
| Use cases | 25, across 7 groups |
| Scope | Accounts and Authentication only. Documentation and analysis, no implementation. |

## 1. Purpose and scope

This document specifies the use cases of the Accounts and Authentication domain: registration, sign in and sign out, the access and refresh token lifecycle, role based authorization, customer profile management, administrator account governance, and guest access to the public catalog.

It is written to be the direct input to the API contract phase and to the implementation phase. Each use case states its actors, its preconditions, its main success scenario, its alternative and exception flows, its postconditions, the rules it enforces, and the parts of the approved database and architecture packages it depends on.

**In scope.** The seven groups named in the phase brief, plus managed multi device sessions, which the brief places alongside them.

**Out of scope.** Order placement, inventory, quotations, billing, refunds, catalog administration and store settings, except where an Accounts and Authentication rule depends on them. API contracts, data model changes and interface design are separate phases.

**Authority.** The approved decisions in the phase brief are applied as given. Where a decision cannot be met by the approved v1.1 packages, the conflict is recorded in `decision-and-conflict-register.md` and the use case marks the affected step. Nothing in this document silently changes the database or the architecture.

## 2. Actors and terminology

### 2.1 Actors

| Actor | Kind | How the system knows it | What it is |
| --- | --- | --- | --- |
| Guest | Primary, anonymous | No credentials at all | An unauthenticated visitor. Not a row anywhere in the database, not a role value, not a stored account. See 2.2. |
| Customer | Primary | A valid access token whose account has `role = 'CUSTOMER'` | The person behind an individual or a business account. Owns one `customer_profile`, one cart, and their own documents. |
| Admin | Primary | A valid access token whose account has `role = 'ADMIN'` and `is_staff = true` | Uses the administrative dashboard. Reviews business registrations, manages customers, and performs the administrative operations of the other modules. |
| Super Admin | Primary | An Admin whose account has `is_superuser = true` | The elevated administrator. The only actor that may create administrator accounts, change administrator permissions, and read the audit trail. |
| React client | Secondary, system | The browser application | Performs the refresh and session bookkeeping that a user never triggers directly. Appears as a supporting actor in the token lifecycle use cases because the client's behaviour is part of the specified guarantee. |
| `accounts` module | Secondary, system | The backend module | Owns the account, the profile, the address book and the token rows. Named as a supporting actor where the flow depends on its internal transaction. |
| `localization` module | Secondary, system | The backend module | Validates the preferred language code against the `language` table. The only module `accounts` depends on (AD-06). |

The four human actors map onto exactly two database role values plus two boolean flags, `is_staff` and `is_superuser`. There is no third role value, and there is no actor that is not one of these four (AD-05, `authentication-authorization.md` section 10.1).

### 2.2 Guest is an anonymous context, not a role

Guest is modelled as an authorization context, not as a persisted role or an account:

- No `guest` value exists in `account.role`. The check constraint `ck_account_role` permits only `CUSTOMER` and `ADMIN`.
- No row is created for a guest. There is no visitor table and no anonymous cart table, and the `session` table holds authenticated sign-ins only, so a guest produces no row in it (A32, `authentication-authorization.md` section 12.1).
- A guest's cart lives in the browser, in `localStorage`, holding product identifiers and quantities only (A32, `key-workflows.md` section 3.3).
- Guest capability is expressed as `AllowAny` on the public catalog endpoints, and as the omission of `price` and available quantity from the public product serializer (`authentication-authorization.md` section 12.3).
- A guest still appears as an actor in the use case diagrams, because a use case diagram models who interacts with the system, not what the system stores.

### 2.3 Four things that are easy to confuse

The requirements in this phase depend on keeping four concepts apart. The permission matrix depends on it, and so does every business rule that mentions a business customer.

| Concept | Where it lives in v1.2 | What it decides |
| --- | --- | --- |
| **Account** | `account` row | Whether a person can sign in at all: the email, the password hash, `status`, and the session state |
| **Profile** | `customer_profile` row | What kind of customer this is: `customer_type` (`INDIVIDUAL` or `BUSINESS`) and the company data |
| **Role** | `account.role` plus `is_staff` plus `is_superuser` | Which authorization baseline applies: the Customer baseline or the Admin baseline, and whether Super Admin capabilities are reachable |
| **Business approval status** | `customer_profile.approval_status`, `reviewed_by_id`, `reviewed_at`, `rejection_reason` (C-01 resolved by the owner's answer of 9 December 2026) | Whether a business customer may use business specific privileges: RFQ, business account information |

The consequences are stated once here and applied throughout:

1. Business approval status is **not** a role. A business customer's `role` is `CUSTOMER` in every approval state. Changing the approval status never changes `role`, `is_staff` or `is_superuser`.
2. An individual customer and a business customer share the same role and therefore the same Customer baseline. The business approval status adds privileges; it never removes the ordinary ones.
3. A rejected business customer keeps `customer_type = 'BUSINESS'`. The account is not converted into an individual account (D-06).
4. A pending business customer is a fully working customer. It may browse, manage its account and place ordinary orders; only business privileges wait (D-05).

### 2.4 Account states

`account.status` holds three values as of v1.2: `ACTIVE`, `SUSPENDED` and `DEACTIVATED`. The states below are the combinations that matter for authentication. Suspension and deactivation are now different stored states, so a temporary hold is distinguishable from a closure, and the reason is carried by the audit record rather than by a second column (see Q-10a).

| State | Stored as | Sign in | Protected requests | Session state |
| --- | --- | --- | --- | --- |
| Active | `account.status = 'ACTIVE'` | Allowed | Allowed within the role | Live sessions may exist |
| Suspended | `account.status = 'SUSPENDED'` | Denied | Rejected immediately, whatever the access token says | Every session revoked with `ACCOUNT_SUSPENDED`, token version raised |
| Deactivated | `account.status = 'DEACTIVATED'` | Denied | Rejected immediately | Every session revoked with `ACCOUNT_DEACTIVATED`, token version raised |
| Closed by the customer | `account.status = 'DEACTIVATED'` | Denied | Rejected immediately | Every session revoked with `ACCOUNT_DEACTIVATED` |

For a customer, the business approval status is a second, independent axis:

| Business approval status | Stored as | Business privileges |
| --- | --- | --- |
| Not applicable (individual) | `customer_type = 'INDIVIDUAL'` | None, and none are expected |
| Pending review | `customer_profile.approval_status` (C-01 resolved) | Withheld |
| Approved | `customer_profile.approval_status` (C-01 resolved) | RFQ submission, business account information |
| Rejected | `customer_profile.approval_status` (C-01 resolved) | Withheld; ordinary customer rights retained |

## 3. How to read a use case

Every use case in sections 6 to 12 uses the same structure:

- A **fact table** with the identifier, group, goal, actors, preconditions, trigger, and the decisions, requirements, non functional requirements and API operations it relates to.
- A numbered **main success scenario**. Step numbering is stable and is referenced by the flows below it.
- **Alternative flows**, numbered `A1`, `A2`, and so on, each naming the step it departs from and where it rejoins.
- **Exception flows**, numbered `E1`, `E2`, and so on, each naming the step it departs from and the resulting system state.
- **Postconditions** on success and on failure. A failure postcondition states what must **not** have changed, because that is the part that is easy to get wrong.
- A **business rules** list, phrased so that each rule can become a test.

Identifiers used inside a use case are defined in `README.md` and, for the new ones, in `decision-and-conflict-register.md`.

## 4. Use case catalogue

| ID | Use case | Group | Primary actor | Depends on |
| --- | --- | --- | --- | --- |
| UC-AA-01 | Register an Individual Customer Account | 1 Registration | Guest | D-01, D-03, D-04, AD-04, AD-07 |
| UC-AA-02 | Register a Business Customer Account | 1 Registration | Guest | D-01, D-02, D-04, C-01 |
| UC-AA-03 | Review a Business Customer Registration | 1 Registration | Admin | D-05, D-06, D-37, C-01, C-02 |
| UC-AA-04 | Sign In | 2 Login and logout | Customer, Admin | D-07, D-08, D-09, AD-07 |
| UC-AA-05 | Sign Out of the Current Device | 2 Login and logout | Customer, Admin | D-10, AD-25 |
| UC-AA-06 | Sign Out of All Devices | 2 Login and logout | Customer, Admin | D-10, D-11 |
| UC-AA-07 | Refresh the Access Token | 3 Token lifecycle | React client, for a Customer or an Admin | D-12 to D-19, AD-25, C-05, C-07 |
| UC-AA-08 | View Active Sessions | 3 Token lifecycle | Customer, Admin | D-43, C-04 |
| UC-AA-09 | Revoke a Session | 3 Token lifecycle | Customer, Admin | D-44, D-45, C-04 |
| UC-AA-10 | Manage Personal Profile | 5 Profile management | Customer | D-25, D-26, AD-04 |
| UC-AA-11 | Manage the Address Book | 5 Profile management | Customer | D-27, D-28, A11 |
| UC-AA-12 | Change Password | 5 Profile management | Customer, Admin | D-29, D-30, C-06 |
| UC-AA-13 | Change Email Address | 5 Profile management | Customer, Admin | D-31, C-08 |
| UC-AA-14 | Manage Business Account Information | 5 Profile management | Business Customer | D-32, D-33, C-01 |
| UC-AA-15 | Submit a Business Upgrade Request | 5 Profile management | Individual Customer | D-34, C-01, Q-09b |
| UC-AA-16 | Close Account | 5 Profile management | Customer | D-35, D-36, A24 |
| UC-AA-17 | Create an Administrator Account | 6 Admin governance | Super Admin | D-20, D-21, AD-05, AD-08 |
| UC-AA-18 | Manage Administrator Permissions | 6 Admin governance | Super Admin | D-22, D-23, D-24, C-03 |
| UC-AA-19 | Suspend or Reactivate an Administrator Account | 6 Admin governance | Super Admin | D-38, D-39, D-40 |
| UC-AA-20 | Recover Administrator Access | 6 Admin governance | Admin, Super Admin | D-41, D-42, C-08 |
| UC-AA-21 | Review the Administrative Audit Trail | 6 Admin governance | Super Admin | D-37, C-02 |
| UC-AA-22 | Browse the Public Catalog as a Guest | 7 Guest access | Guest | D-46, D-47, R11 |
| UC-AA-23 | Manage the Guest Cart | 7 Guest access | Guest | D-48, A32, O3 |
| UC-AA-24 | Merge the Guest Cart at Sign-In | 7 Guest access | Customer | D-49, D-50, O3 |
| UC-AA-25 | Customer Self-Reactivation | 5 Profile management | Customer | A-11, A-15, AQ-04, AQ-14 |

Twenty five use cases. Group 4, role based authorization, has no use cases of its own and section 9 explains why: authorization is a constraint on every use case, not a user goal, and modelling it as a use case would produce a use case that no actor ever initiates.

**Status of the dependencies in the last column.** `D-nn` items are design decisions this package took, listed in `decision-and-conflict-register.md`. `C-nn` items are conflicts with the earlier baseline documents: C-01 to C-09 were all resolved by the project owner's answers of 9 December 2026 and the package now carries each one. C-10 and C-11 are also resolved: the sensitive-operation list was approved, and the baseline now carries 28 rules. `Q-nn` items are questions for the owner: Q-01 to Q-15 are all answered. Every use case that referenced a resolved conflict now states the table and column that carries it, so a reader can follow the reference into `database-schema.md` without guessing.

## 5. Cross-cutting behaviour

The rules in this section apply to every use case. A use case references them instead of restating them.

### 5.1 The authentication boundary

Two credentials, and they never mix (AD-07, `authentication-authorization.md` sections 2 and 5.1):

| Credential | Where it lives | Sent how | Lifetime | Revocable |
| --- | --- | --- | --- | --- |
| Access token | React state, in memory only | `Authorization: Bearer <token>` | 15 minutes | Immediately, by session: the token carries the session identifier in `sid`, and every authenticated request validates that session row (`authentication-authorization.md` section 17). `account.token_version` invalidates every access token of the account at once |
| Refresh token | `Secure`, `HttpOnly`, `SameSite=Lax` cookie, `Path=/api/v1/auth/` | Automatically, to the auth endpoints only | 1 day idle, 7 days absolute (D-14) | Yes, individually and by session |

Three prohibitions follow from that table and are asserted by tests rather than left to review:

1. No authentication token is written to `localStorage` or `sessionStorage` (`api-architecture.md` section 12.6 item 7).
2. The refresh token never appears in a JSON response body, in a log line, or in the database in raw form. Only its SHA-256 hash is stored (A37, D-16).
3. The access token carries `sub`, `sid`, the token version and the issue and expiry times, and no role and no permission. Permission is read from the account row on every request, so a demoted or deactivated account loses access without waiting for a token to expire (`authentication-authorization.md` sections 2 and 17).

**Session status, on every request and not only on sensitive ones.** Conflict C-10 is resolved. The access token carries a `sid` claim, and every authenticated request checks that the session it names exists, belongs to the account and is live, so revoking a session stops its access tokens at once, inside their fifteen minutes (`authentication-authorization.md` section 17). On top of that check the owner approved a closed list of sensitive operations: a credential change, a permission or authorization change, an account status change, a Super Admin-assisted password reset, a read of the audit log, and session management. Each of them re-validates the actor's current session state and current authorization from the database, and the high-risk credential and privilege changes additionally ask for the current password (`authentication-authorization.md` section 16).

### 5.2 Authorization enforcement (Group 4)

Authorization is enforced in the API, on every request, from the database (AD-08). The permission classes are `AllowAny`, `IsCustomer`, `IsAdmin` and `IsSuperAdmin`, and customer owned querysets start from `request.user.customer_profile` (`authentication-authorization.md` section 10.2). Three rules follow:

1. A frontend role check is a usability feature and never the security boundary. Hiding a control changes nothing about what the API permits.
2. An object that belongs to another customer is a 404, not a 403, so the response does not confirm that it exists.
3. A guest request to a customer endpoint is 401, which the frontend uses as its signal to offer sign in.

Every authenticated request runs the same five checks before the handler does: the signature verifies and the token has not expired; `account.status = 'ACTIVE'`; the `session` row named by `sid` exists; that session belongs to the account and is live; and the first-sign-in password gate has been passed (`authentication-authorization.md` sections 10.2b and 17, `api-contract-specification.md` section 3). A failure is `401` for the credential or the session, `403 ACCOUNT_INACTIVE` for the account, and `403 PASSWORD_CHANGE_REQUIRED` for the gate.

The full matrix, separated into authentication, authorization, business eligibility and account status, is in `permission-matrix.md`.

### 5.3 Audit logging

Every administrative action is recorded (D-37), and so are the security events that the architecture already names: sign in and failed sign in, sign out, refresh reuse, password change, deactivation (`authentication-authorization.md` section 8.7). A record captures the acting account, the action, the target entity and its identifier, the time, the previous and new values where a value changed, the outcome, and a reason where one was given. No password, no raw token and no other secret is ever written to an audit record.

**The audit trail is `audit_log`.** Conflict C-02 is resolved: the owner approved a central, append-only audit table on 9 December 2026, with the values before and after each action and never a credential. Every use case that records an audit step now names the table and the action code, and the register records the answer.

### 5.4 Concurrency and idempotency invariants (Group 6)

Two administrators must not be able to produce a duplicate or a conflicting effect on the same document. These are backend invariants, enforced by a lock plus a state check plus, where it exists, a database constraint. They are not interface restrictions.

| Operation | Guard | Evidence |
| --- | --- | --- |
| Confirm an order | Lock the order row, refuse any status but `PENDING_REVIEW`, refuse a set `stock_committed_at`, and the partial unique index on the confirmation stock movement rejects a second deduction | `database-schema.md` sections 4.2 and 12 row 11 |
| Reject, cancel or deliver an order | Lock the row, check the current status, and rely on the ledger's partial unique indexes so a repeated request is a 409 and not a second stock change | `database-schema.md` sections 4.3, 4.4 |
| Respond to a quotation | Lock the quotation row and refuse anything but `SUBMITTED` or `UNDER_REVIEW`, so the second of two concurrent responses sees `QUOTED` and is refused | `database-schema.md` section 4.5 |
| Convert a quotation | Lock the row, refuse anything but `QUOTED`, and the unique index on `sales_order.quotation_id` rejects a second order | `database-schema.md` section 4.6 |
| Request a refund | Row lock on the payment, a client idempotency key, and `uq_refund_idempotency` | AD-27 |

The order and quotation use cases themselves belong to the Orders and Quotations domains and are not specified here. This table exists because the phase brief places the invariant in the Accounts and Authentication governance group, and because a reader of this package needs to know that the guarantee is already designed rather than promised.

### 5.5 Rate limiting

Limits are counted in the database, not in process memory, because the deployment may run more than one application process (`authentication-authorization.md` section 8.2). A refused request is a 429 with `Retry-After`.

| Endpoint group | Limit | Source |
| --- | --- | --- |
| Sign in | 5 per minute per IP and per email, then a growing lockout | `authentication-authorization.md` section 8.2 |
| Registration | 3 per hour per IP | Same |
| Refresh | 30 per minute per account | Same |
| Password change | 5 per hour per account | Same |

### 5.6 Response conventions these use cases assume

- One error envelope with a stable `code`, a `message` and `details` (AD-18).
- `AUTHENTICATION_REQUIRED` (no credential was presented), `NOT_AUTHENTICATED` (a credential is present and unusable), `TOKEN_EXPIRED`, `SESSION_INVALID` (the session behind the token is gone) and `REFRESH_INVALID` are distinct codes, so the client never has to infer which case it is in (`api-error-handling.md` section 4).
- `ACCOUNT_INACTIVE`, `PASSWORD_CHANGE_REQUIRED` and `TOKEN_INVALID` cover the account, the first-sign-in gate and an out-of-band account token, and none of them is a validation error (`api-error-handling.md` section 4).
- 400 for validation, 401 for a missing or invalid credential, 403 for a permission refusal, 404 for a document the actor may not see, 409 for a state or stock conflict, 429 for a rate limit.
- Error messages are bilingual, because the interface is (NFR-AA-04).

### 5.7 The first-sign-in password gate

A newly created administrator is given a temporary password by the Super Admin who creates the account (`UC-AA-17` A3). The account must replace it before it does anything else (A-16, `AQ-05`).

- `account.password_changed_at` is NULL until the account holder sets a password of their own. Registration sets it in the transaction that creates the account, so a customer never meets the gate (`database-schema.md` section 3.1).
- The identity probe `GET /api/v1/auth/me/` (API-012) reports `must_change_password`, which is derived from that column, so the client knows to route to the change screen.
- Every authenticated operation refuses with `403 PASSWORD_CHANGE_REQUIRED` except the four that the gate exempts: `API-009` (the reset confirmation that completes a change), `API-012` (the probe), `API-013` (the change itself) and `API-004` (sign out).
- The gate is neither a role check nor a session check. It holds for an administrator with a live session, and it is cleared by the change or the reset, not by signing in again.

## 6. Group 1: Registration and account management

### UC-AA-01 Register an Individual Customer Account

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-01 |
| Group | 1, Registration and account management |
| Goal | A visitor creates a working individual customer account with an email address and a password, and can use the storefront immediately. |
| Primary actor | Guest |
| Supporting actors | `accounts` module, `localization` module, React client |
| Preconditions | The visitor is not signed in. The storefront and the registration endpoint are reachable. |
| Trigger | The visitor submits the registration form. |
| Related decisions | D-01, D-03, D-04, D-29, D-36 |
| Related requirements | R7 (public registration creates a Customer), R8 (an administrator cannot be chosen at registration); AD-04, AD-05 |
| Related non functional requirements | NFR-AA-01, NFR-AA-02, NFR-AA-03, NFR-AA-05, NFR-AA-06 |
| API operations | `POST /api/v1/auth/register/` (`api-architecture.md` section 9.1) |
| Security constraints | Registration always writes `role = 'CUSTOMER'` and `is_staff = false`; the serializer has no writable `role`, `is_staff` or `is_superuser` field (`authentication-authorization.md` section 11); Origin and custom header checks apply (D-12); rate limited to 3 per hour per IP |

**Main success scenario**

1. The visitor submits an email address, a password, a first name, a last name, an optional phone number, `customer_type = INDIVIDUAL` and a preferred language.
2. The system validates the request: the email is syntactically valid and not already registered, the password satisfies the policy in D-29, the names are present, and the preferred language exists in the `language` table.
3. The system opens one transaction and creates the `account` row with `role = 'CUSTOMER'`, `is_staff = false`, `is_superuser = false`, `status = 'ACTIVE'`, `password_changed_at = now()` because the customer chose this password (`AQ-05`), and the password stored only as a hash.
4. In the same transaction it creates the `customer_profile` row with `customer_type = 'INDIVIDUAL'`, no company fields, and the preferred language.
5. In the same transaction it creates the customer's `cart` row, because a customer has exactly one cart from the moment the account exists (A11).
6. The transaction commits. The account is Active immediately; no email verification step exists (D-03).
7. The system opens a refresh session and issues the token pair, so the customer is signed in without a second step: the access token in the response body, the refresh token in the `Secure` `HttpOnly` cookie (D-09).
8. The system returns 201 with the access token and the account summary, and the client stores the access token in memory only.

**Alternative flows**

- **A1, a business account is wanted.** At step 1 the visitor selects `customer_type = BUSINESS`. The flow continues as UC-AA-02.
- **A2, the client holds a guest cart.** At step 8 the client proceeds to UC-AA-24 to merge it. Registration itself never reads the guest cart.

**Exception flows**

- **E1, the email is already registered.** At step 2 the request is refused with 409 and a stable code. The response says the address is already registered and reveals nothing else: not the account's name, not its role, not its status (`authentication-authorization.md` section 13).
- **E2, the password is too weak.** At step 2 the request is refused with 400 and the list of unmet password rules. The submitted password is never echoed and never logged.
- **E3, a required field is missing or malformed.** At step 2 the request is refused with 400 and per field messages. Nothing is written.
- **E4, the preferred language does not exist.** At step 2 the request is refused with 400. The `language` foreign key would refuse it at step 4 in any case, which is the second line of defence.
- **E5, the visitor tries to submit a role or a staff flag.** At step 2 the unknown field is ignored, not honoured, and the stored values are the ones from step 3. A test asserts this for every account endpoint.
- **E6, the database fails during the transaction.** The transaction rolls back, so no account exists without a profile and no profile exists without an account (D-04). The visitor sees a generic failure with a retry, and the request is logged server side.
- **E7, the rate limit is reached.** The request is refused with 429 and `Retry-After`. No account is created.
- **E8, the account is created but the token pair cannot be issued.** The account exists and is valid, and the customer can sign in with UC-AA-04. The response reports the account creation and asks the client to sign in rather than leaving a half-authenticated state.

**Postconditions**

- On success: one Active `account` with `role = 'CUSTOMER'`, one `customer_profile` with `customer_type = 'INDIVIDUAL'`, one `cart`, one live session with its first refresh token, and an access token held in the client's memory. No `audit_log` row is written: registration is neither an administrative action nor one of the security events section 5.3 lists, and the creation time is carried by `account.created_at` (C-02 resolved: `audit_log` exists, and this event does not belong in it).
- On failure: nothing is written. No orphan account, no orphan profile, no orphan cart, and no partial session.

**Business rules**

1. Public registration creates a `CUSTOMER` account and nothing else. There is no request field, no query parameter and no code path through which a public registration produces an Admin or a Super Admin (D-01, R7, R8).
2. The account and its profile and cart are created in one transaction. A failure at any step leaves the database unchanged (D-04).
3. An individual customer account is Active on creation. Registration does not send a verification email and does not require one (D-03).
4. The password is stored only as a Django hash, is never logged, and never appears in an error message (`authentication-authorization.md` section 8.1).
5. The email is unique, enforced by `uq_account_email`. The uniqueness error is the one registration error that necessarily reveals whether an address is registered, and the response says nothing beyond that.
6. Registration does not create a guest record, and a guest cart is not part of the transaction.

### UC-AA-02 Register a Business Customer Account

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-02 |
| Group | 1, Registration and account management |
| Goal | A visitor registers a company account that can trade as an ordinary customer immediately and gain business privileges once an administrator approves it. |
| Primary actor | Guest |
| Supporting actors | `accounts` module, `localization` module, Admin (later, through UC-AA-03) |
| Preconditions | The visitor is not signed in. The registration endpoint is reachable. |
| Trigger | The visitor submits the registration form with `customer_type = BUSINESS`. |
| Related decisions | D-01, D-02, D-03, D-04, D-05, D-06, D-29, D-36, D-53 |
| Related requirements | R7, R8, R21 (a business account carries company data); AD-04, AD-05, A27 |
| Related non functional requirements | NFR-AA-01, NFR-AA-02, NFR-AA-03, NFR-AA-05, NFR-AA-08 |
| API operations | `POST /api/v1/auth/register/` with `customer_type = BUSINESS` (API-001). A resubmission after a rejection is `POST /api/v1/me/business-application/` (API-024), and the resulting state is read through `GET /api/v1/me/business-application/` (API-025) |
| Security constraints | The same escalation prohibitions as UC-AA-01. Business approval status is not a role and cannot be set by the client. **C-01 is resolved: `customer_profile.approval_status` stores it, and only an administrator may write it.** |

**Main success scenario**

1. The visitor submits the individual registration fields plus the company name, the tax registration number, the commercial register number, the contact person's name, and at least one of the contact person's phone number and email address.
2. The system validates the request as in UC-AA-01 step 2, and additionally validates that every company field is present and that the contact person is reachable by phone or by email.
3. In one transaction the system creates the `account` with `role = 'CUSTOMER'`, `is_staff = false`, `status = 'ACTIVE'`.
4. In the same transaction it creates the `customer_profile` with `customer_type = 'BUSINESS'`, the company fields, and the approval status `PENDING_REVIEW`. The approval status is a field of the profile, not of the account, and never of the role (C-01, resolved: the field is `customer_profile.approval_status`).
5. In the same transaction it creates the customer's `cart` row.
6. The transaction commits. The account is Active and the profile is Pending Review. Both facts are true at once and are stored separately.
7. The system issues the token pair exactly as in UC-AA-01 step 7 and returns 201 with the access token, the account summary and the business approval status `PENDING_REVIEW`.
8. The customer is signed in and may browse, manage the account and place ordinary orders. Business privileges are withheld (D-05).

**Alternative flows**

- **A1, the visitor is an individual.** At step 1 `customer_type` is `INDIVIDUAL` and the flow is UC-AA-01.
- **A2, an existing individual customer wants a business account.** The registration path does not apply, because the email is already registered. The customer uses UC-AA-15.
- **A3, a rejected business customer corrects the application and resubmits.** The customer changes the company data and submits the application again through `POST /api/v1/me/business-application/` (API-024), the same endpoint the upgrade uses. The profile returns to `PENDING_REVIEW`, and `reviewed_by_id`, `reviewed_at` and `rejection_reason` are cleared so the new decision starts from a clean row; the earlier decision survives in `audit_log`. The constraints allow the reviewer fields to stay, and clearing is chosen so the row cannot be read as a decision in force (A-01, A-09). No second account is created and the email uniqueness check is not involved, because the account already exists.

**Exception flows**

- **E1, a company field is missing.** At step 2 the request is refused with 400 and per field messages. The database constraint `ck_customer_profile_company_fields` would refuse the row in any case.
- **E2, the contact person has neither a phone number nor an email address.** At step 2 the request is refused with 400, because a business account that cannot be reached cannot be reviewed or confirmed (`ck_customer_profile_contact_reachable`, A27).
- **E3, the email is already registered.** As UC-AA-01 E1. A company cannot register twice with the same address, and the response does not disclose the existing account's type.
- **E4, the transaction fails.** As UC-AA-01 E6. No account, profile or cart is created, and no application is left half submitted.
- **E5, the business data is later found to be invalid.** This is not a registration failure. It is a review outcome, and it belongs to UC-AA-03.
- **E6, the visitor submits the same application twice.** The duplicate is refused at the email uniqueness check, because one login is one account (AD-04). If the first attempt never committed, the second attempt succeeds normally.

**Postconditions**

- On success: one Active `account` with `role = 'CUSTOMER'`, one `customer_profile` with `customer_type = 'BUSINESS'` and approval status `PENDING_REVIEW`, one `cart`, and a live session. The account is waiting in the review queue that UC-AA-03 consumes.
- On failure: nothing is written.

**Business rules**

1. A business registration creates one login, not one login per employee. The company is described by the profile, not by extra account rows (`database-schema.md` section 3.2).
2. The role is `CUSTOMER` in every business approval state. Approval changes the profile, never the role (D-02, D-06).
3. Business approval status and account active state are independent. A pending business customer is not a suspended customer.
4. A pending business customer can sign in and use ordinary customer functionality. Withholding business privileges is an authorization decision taken at request time, not a login refusal (D-05).
5. The company fields are required for `BUSINESS` and forbidden for `INDIVIDUAL`, enforced by the database and by the serializer (`ck_customer_profile_company_fields`).
6. A business account receives no special pricing. Standard prices apply to every customer and bulk buying runs through RFQ (D-53, R1, R2).

### UC-AA-03 Review a Business Customer Registration

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-03 |
| Group | 1, Registration and account management |
| Goal | An administrator decides whether a business customer may use business privileges, and the decision is recorded. |
| Primary actor | Admin, holding the business review permission |
| Supporting actors | Super Admin (as the holder of the permission catalogue), `accounts` module, audit log |
| Preconditions | The acting account is authenticated, `role = 'ADMIN'`, `is_staff = true`, and holds the `customers.business.review` permission. At least one business profile is in `PENDING_REVIEW`. |
| Trigger | The administrator opens the review queue, or a specific pending business customer. |
| Related decisions | D-05, D-06, D-37, D-51, D-52 |
| Related requirements | R21; AD-08; `api-architecture.md` section 9.9 (`GET /customers/`, `PATCH /customers/{id}/`) |
| Related non functional requirements | NFR-AA-07, NFR-AA-08, NFR-AA-09 |
| API operations | The review queue is `GET /api/v1/admin/business-applications/` (API-073). The decision is a named action on a queue item: `POST /api/v1/admin/business-applications/{id}/approve/` (API-074) or `.../reject/` (API-075). The surrounding reads are `GET /api/v1/customers/` (API-070) and `GET /api/v1/customers/{id}/` (API-071). `PATCH /api/v1/customers/{id}/` (API-072) changes `account.status` only and is not an approval. A decision is a named action rather than a field write on a customer, which is the contract's decision (`api-contract-specification.md` section 13 item 3) |
| Security constraints | Server-side permission check on every call. Approval and rejection are recorded in the audit log (D-37), which `audit_log` stores (C-02 resolved). A rejected customer keeps ordinary customer rights, so rejection must not deactivate the account. |

**Main success scenario**

1. The administrator opens the list of business customers filtered to `PENDING_REVIEW`.
2. The system returns the pending applications with the company name, tax registration number, commercial register number, contact person and the submission time.
3. The administrator opens one application and reviews the company data.
4. The administrator approves it and records a note.
5. The system, in one transaction, sets the profile's approval status to `APPROVED`, records the reviewing administrator and the decision time, and writes an audit record with the previous status, the new status, the outcome and the note.
6. The system returns the updated application. The customer's business privileges are available from the next request, because authorization reads the profile on every request rather than caching a claim in the token.

**Alternative flows**

- **A1, the administrator rejects the application.** At step 4 the administrator records a rejection reason. The system sets the approval status to `REJECTED` and writes the audit record. The account stays Active, `customer_type` stays `BUSINESS`, and the customer keeps every ordinary customer right (D-06).
- **A2, the administrator needs more information before deciding.** There is no paused state to put the application in: `customer_profile.approval_status` holds `NOT_REQUIRED`, `PENDING_REVIEW`, `APPROVED` and `REJECTED` and nothing else (`ck_customer_profile_approval_status`). The administrator rejects with a reason that says what must be corrected, and the customer resubmits through UC-AA-02 A3, which returns the profile to `PENDING_REVIEW` and keeps the earlier decision in `audit_log` (A-01, A-09). A rejection is not a closure: the account stays Active and the customer keeps every ordinary customer right (D-06).
- **A3, the administrator wants a company field corrected first.** Legal company information is read only on every endpoint in this release: a write is refused with `400 FIELD_NOT_WRITABLE`, and the change-request flow is deferred (`AQ-06`, UC-AA-14 A1). The approval therefore records a decision on the data as submitted, and a correction the customer makes afterwards is a resubmission (A2) rather than an administrator edit.

**Exception flows**

- **E1, the application is no longer pending.** At step 5 the transaction finds a status other than `PENDING_REVIEW`, refuses with 409, and writes nothing. This is the guard against two administrators deciding the same application at the same moment.
- **E2, the acting administrator lacks the permission.** The request is refused with 403 before the application is loaded. The refusal does not confirm whether the application exists.
- **E3, the acting administrator's account was suspended mid session.** The permission check reads the account row and refuses immediately (D-11, D-38).
- **E4, the audit write fails.** The whole decision rolls back. An approval that cannot be recorded must not happen, because the audit record is the evidence for the decision (D-37).
- **E5, the customer is deactivated while pending.** The application stays pending and cannot be approved into a working account. Reactivating the account is not the reviewing administrator's action: a customer who closed their own account returns only through UC-AA-25, and a suspended customer is reinstated by a Super Admin through `PATCH /api/v1/customers/{id}/` (API-072), which is Super Admin only and only from `SUSPENDED` (`permission-matrix.md` section 5.2, A-17). An ordinary administrator is refused with 403, and the refusal does not confirm that the account exists.

**Postconditions**

- On approval: the profile approval status is `APPROVED`, the reviewing administrator and decision time are recorded, an audit record exists, and the customer's business privileges are live. No other field of the account changes.
- On rejection: the profile approval status is `REJECTED`, the reason is recorded, an audit record exists, the account remains Active, `customer_type` remains `BUSINESS`, and the customer retains ordinary customer rights.
- On failure: the approval status is unchanged and no audit record exists.

**Business rules**

1. Only an administrator holding the business review permission may approve or reject. The permission is part of the Admin baseline and can be withheld from an individual administrator by a custom permission (D-22, D-23; C-03 resolved by `admin_permission`).
2. Approval and rejection are recorded in the audit log with the acting administrator, the target profile, the previous and new status, the outcome and the reason (D-37).
3. Rejection never converts a business customer into an individual customer and never deactivates the account (D-06).
4. Approval changes no price. Business approval does not introduce special pricing (D-53).
5. A decision is taken once per application. The status check inside the transaction is the guard, and the state machine is `PENDING_REVIEW` to `APPROVED` or `PENDING_REVIEW` to `REJECTED` only.
6. The customer can be signed in while the decision is taken. Nothing about the decision requires the customer to be offline, and the customer's next request sees the new status.

## 7. Group 2: Login and logout

### UC-AA-04 Sign In

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-04 |
| Group | 2, Login and logout |
| Goal | A registered customer or administrator proves their identity with an email address and a password and receives a usable session. |
| Primary actor | Customer, Admin |
| Supporting actors | Guest (as the unauthenticated initiator), `accounts` module, React client |
| Preconditions | An Active account exists with the submitted email address. The login endpoint is reachable over HTTPS. |
| Trigger | The actor submits the login form. |
| Related decisions | D-07, D-08, D-09, D-11, D-12, D-13, D-14, D-15 |
| Related requirements | AD-07, AD-25; `key-workflows.md` section 8.1; `api-architecture.md` section 9.1 |
| Related non functional requirements | NFR-AA-01, NFR-AA-02, NFR-AA-04, NFR-AA-05, NFR-AA-10 |
| API operations | `POST /api/v1/auth/login/` (`api-architecture.md` section 9.1) |
| Security constraints | Origin or Referer check plus the custom header (D-12); 5 attempts per minute per IP and per email; one generic error for every credential failure; no token in the body other than the access token |

**Main success scenario**

1. The actor submits an email address and a password. There is no username field and no alternative identifier (D-07).
2. The system checks the request Origin, falling back to Referer, against the allowed origin, and requires the custom request header.
3. The system looks up the account by email, using `uq_account_email`.
4. The system verifies the password against the stored hash.
5. The system checks that the account is Active. An inactive account is refused, with the same response shape as a credential failure.
6. The system opens a session: one `session` row with `started_at`, an idle deadline of one day, an absolute deadline of seven days and the device description, then one `refresh_token` row in that session holding the SHA-256 hash of a fresh 256-bit random token.
7. The system issues an access token carrying the account identifier, the token version, and the issue and expiry times. It carries no role, no email and no name.
8. The system returns 200 with the access token and the account summary in the body, and sets the refresh token as a `Secure`, `HttpOnly`, `SameSite=Lax` cookie with `Path=/api/v1/auth/`. The refresh token appears nowhere in the body (D-09).
9. The client stores the access token in memory only and uses it as a Bearer token on later requests.

**Alternative flows**

- **A1, the account is a pending business customer.** Steps 1 to 9 run unchanged. The response reports the business approval status `PENDING_REVIEW`, and business privileges are withheld from subsequent requests (D-05).
- **A2, the account is an approved business customer.** Steps 1 to 9 run unchanged, and business privileges are available (D-53).
- **A3, the account is a rejected business customer.** Steps 1 to 9 run unchanged. The customer keeps ordinary customer rights and no business privilege (D-06).
- **A4, the actor already holds a session on this device.** A second sign in creates a second session. It does not replace the first, so the same account may hold several live sessions at once (D-43).
- **A5, the client holds a guest cart.** After step 9 the client proceeds to UC-AA-24.
- **A6, the account still holds a temporary password.** Steps 1 to 9 run unchanged and the session is created. The response reports `must_change_password = true`, derived from `account.password_changed_at` being NULL, and every authenticated operation other than the four the gate exempts is refused with `403 PASSWORD_CHANGE_REQUIRED` until the actor sets a password of their own (A-16, `AQ-05`, section 5.7). This is the first sign in of an administrator account created by UC-AA-17.

**Exception flows**

- **E1, the password is wrong.** At step 4 the request is refused with 401 and one generic message. The response is indistinguishable from E2 in body and in timing shape.
- **E2, the email is unknown.** At step 3 the request is refused with 401 and the same generic message as E1, so the endpoint does not confirm which accounts exist (`authentication-authorization.md` section 13).
- **E3, the account is deactivated or suspended.** At step 5 the request is refused. The refusal is reported as a credential failure to the caller, and logged server side with the reason. Existing sessions of that account have already been revoked with `ACCOUNT_DEACTIVATED`.
- **E4, the Origin or the custom header is missing or wrong.** At step 2 the request is refused with 403. This is the login CSRF defence: without it, another site could silently sign a victim into an account the attacker controls (D-12).
- **E5, the rate limit is reached.** The request is refused with 429 and `Retry-After`. No session is created. Repeated failures extend the lockout for that IP and that email.
- **E6, the token pair cannot be persisted.** The transaction rolls back, so no session exists without its row. The actor sees a generic failure and may retry.
- **E7, the client is not the React application.** The required custom header makes an ordinary cross site form post impossible. A scripted client that sends the header is treated as a normal client, and the access token rule still applies.

**Postconditions**

- On success: a new session exists with exactly one live token, the refresh cookie is set on the client, and the access token is held in memory. `account.last_login` is updated. A sign in audit record exists.
- On failure: no session is created, no cookie is set, and no state changes.

**Business rules**

1. The login identifier is the email address and the password. Username login does not exist (D-07).
2. A wrong email and a wrong password produce the same response, so the endpoint does not become an account directory.
3. The account status is checked at sign in. A deactivated account cannot sign in, whatever its history.
4. One sign in creates one session (A38). A session is the unit of revocation.
5. The refresh token never reaches the response body, the browser's storage, or a log line (D-09, D-16).
6. The access token grants nothing by itself. Permission is read from the account row on every request, so a role change takes effect immediately (`authentication-authorization.md` section 11 item 4).
7. The endpoint is rate limited, and the limit is counted in the database so it survives more than one application process.
8. A first sign in with a temporary password succeeds and is gated, not refused. The gate is section 5.7, it is reported by `must_change_password`, and it is cleared by a password change or a password reset rather than by signing in again.

### UC-AA-05 Sign Out of the Current Device

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-05 |
| Group | 2, Login and logout |
| Goal | The actor ends the session on the device they are using, without affecting their other devices. |
| Primary actor | Customer, Admin |
| Supporting actors | `accounts` module, React client |
| Preconditions | The actor holds a refresh cookie, and its session is live. |
| Trigger | The actor selects Sign out. |
| Related decisions | D-10, D-11, D-12, D-17 |
| Related requirements | AD-25; `authentication-authorization.md` section 3.3; `api-architecture.md` section 9.1 |
| Related non functional requirements | NFR-AA-05, NFR-AA-09 |
| API operations | `POST /api/v1/auth/logout/` (`api-architecture.md` section 9.1) |
| Security constraints | Origin and custom header checks (D-12). A forced sign out is a denial of service if it can be triggered from another origin, which is why the cookie endpoints are defended. |

**Main success scenario**

1. The actor selects Sign out.
2. The client calls the logout endpoint with the refresh cookie and the custom header.
3. The system performs the same Origin and header checks as refresh.
4. In one transaction the system marks the presented token and every other token in its session as revoked, with reason `LOGOUT`.
5. The system clears the refresh cookie using the same attributes it was set with.
6. The system returns 204.
7. The client discards the access token from memory and clears its authentication state.

**Alternative flows**

- **A1, the cookie is already expired.** The request is accepted and the cookie is cleared. The actor ends in the signed out state either way.
- **A2, the actor wants to end every device.** The actor uses UC-AA-06 instead.

**Exception flows**

- **E1, no refresh cookie is presented.** The request is refused with 401, and the client clears its state anyway, because the outcome the actor asked for is already true.
- **E2, the token is unknown.** The request is refused with 401 and the cookie is cleared. An unknown token is not an error the actor can act on.
- **E3, the Origin check fails.** The request is refused with 403 and nothing is revoked, so another site cannot sign the actor out.
- **E4, the database write fails.** The transaction rolls back, the cookie is not cleared by the server, and the client reports the failure rather than pretending the session ended.
- **E5, the access token of the signed-out session is presented afterwards.** The request is refused with 401 `SESSION_INVALID`, because the session behind the token is revoked, and the client discards the token and routes to sign in. The fifteen minutes an access token would otherwise still have do not apply to a revoked session.

**Postconditions**

- On success: the session is revoked with `LOGOUT`, its access tokens are refused from the next request, the refresh cookie is cleared, the client holds no access token, and an audit record exists.
- On failure: the session is still live and the client state is unchanged.

**Business rules**

1. Sign out revokes the session on the server. Clearing the cookie alone is not sign out, because a copied cookie would survive it.
2. The revocation reason is `LOGOUT`, from the closed set in `ck_refresh_token_revoked_reason`.
3. The access token issued for this session stops working at the next request, because every authenticated request validates the session row named by `sid` (`authentication-authorization.md` section 17). Access tokens issued for the account's other sessions are untouched: this operation revokes one session, not the account (D-10, D-11).
4. Sign out affects one session only. Other devices keep their sessions (D-10).

### UC-AA-06 Sign Out of All Devices

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-06 |
| Group | 2, Login and logout |
| Goal | The actor ends every session on their account, for example after losing a device. |
| Primary actor | Customer, Admin |
| Supporting actors | `accounts` module, React client |
| Preconditions | The actor is signed in. At least one session is live. |
| Trigger | The actor selects Sign out everywhere, from Security Settings or from the session list. |
| Related decisions | D-10, D-11, D-43, D-45 |
| Related requirements | AD-25; `authentication-authorization.md` section 3.4 |
| Related non functional requirements | NFR-AA-05, NFR-AA-09 |
| API operations | `POST /api/v1/auth/logout-all/` (API-005), which revokes every live session of the account with `LOGOUT_ALL` and raises `account.token_version` |
| Security constraints | Bearer authenticated, because the actor must prove which account to end. Rate limited. The operation is recorded in the audit log. |

**Main success scenario**

1. The actor selects Sign out everywhere.
2. The client calls the operation with its access token.
3. The system reads the account from the access token and confirms the account is Active.
4. In one transaction the system revokes every live session of that account with reason `LOGOUT_ALL`, and every refresh token of those sessions with the same reason.
5. The system raises `account.token_version`, so every access token already issued to the account stops being accepted (C-06 resolved: the column is `account.token_version`).
6. The system clears the refresh cookie on this device and returns 204.
7. The client clears its authentication state and routes to sign in.

**Alternative flows**

- **A1, the actor only wants to end one other device.** The actor uses UC-AA-09 instead, and this session continues.

**Exception flows**

- **E1, the access token has already expired.** The request is refused with 401 and `TOKEN_EXPIRED`. The client refreshes once and retries. The retry then succeeds if the session survived.
- **E2, the account was deactivated between the token being issued and the request.** The permission check reads the account row and refuses with 401. Every session has already been revoked with `ACCOUNT_DEACTIVATED`, so the outcome the actor wanted is already true.
- **E3, the transaction fails part way.** It rolls back, so no session is left in a partially revoked state. The client reports the failure.
- **E4, a session is revoked while another refresh is in flight.** The refresh finds a revoked row and treats it as a reuse, revoking the session again with `REUSE_DETECTED`. This is harmless for security and slightly misleading in the audit record, which is why the refresh transaction checks the reason before classifying a presentation as a reuse (see UC-AA-07 E2).

**Postconditions**

- On success: every session of the account is revoked, the token version is raised, this device's cookie is cleared, and an audit record exists.
- On failure: no session is revoked.

**Business rules**

1. Sign out everywhere revokes by account, not by device, using `ix_session_account_live` on `session.account_id`.
2. The token version is raised so that already issued access tokens stop working immediately. Without it, a lost device keeps a working access token for up to 15 minutes (C-06 resolved by `account.token_version`).
3. The operation is audited, because it is the action a person takes when they believe their account is compromised.
4. Sign out everywhere does not deactivate the account. The actor can sign in again immediately.

## 8. Group 3: Access token and refresh token lifecycle, and session management

### UC-AA-07 Refresh the Access Token

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-07 |
| Group | 3, Token lifecycle |
| Goal | The client obtains a fresh access token without asking the person to sign in again, while keeping the session single use and theft detectable. |
| Primary actor | React client, acting for a Customer or an Admin |
| Supporting actors | `accounts` module, browser cookie jar |
| Preconditions | A live refresh session exists for the account, and the account is Active. The refresh cookie is present on the request. |
| Trigger | Either the proactive timer fires about one minute before the access token expires, or a protected request returns 401 with `TOKEN_EXPIRED`. |
| Related decisions | D-12 to D-20, D-54 |
| Related requirements | AD-25, A37, A38; `authentication-authorization.md` sections 3.2 and 4; `database-schema.md` section 4.8; `key-workflows.md` section 8 |
| Related non functional requirements | NFR-AA-01, NFR-AA-04, NFR-AA-09, NFR-AA-10, NFR-AA-11 |
| API operations | `POST /api/v1/auth/refresh/` (`api-architecture.md` section 9.1). POST only. |
| Security constraints | Origin or Referer check, custom header, `SameSite=Lax` cookie, CORS allowlist, no CSRF token in the body (D-12). Rate limited to 30 per minute per account. The raw token is never logged. |

**Main success scenario**

1. The client decides to refresh: proactively on a timer about one minute before expiry, or reactively after a 401 with `TOKEN_EXPIRED`.
2. The client ensures a single refresh is in flight. Concurrent requests wait in a queue, and other tabs are coordinated so that only one tab refreshes.
3. The client posts to the refresh endpoint with the cookie and the custom header, and with no body.
4. The system checks the Origin, falling back to Referer, and requires the custom header.
5. The system hashes the presented cookie value and looks up `refresh_token` by `token_hash`.
6. The system locks the row, confirms it is live, confirms it has not expired, and confirms the account is Active.
7. In one transaction the system inserts the successor row in the same session, sets the presented row to `revoked_reason = 'ROTATED'` with `replaced_by_id` pointing at the successor, sets the successor's expiry to the earlier of one day from now and the session's absolute deadline, and moves `session.last_used_at` and `session.idle_expires_at` forward. The absolute deadline is not touched.
8. The system returns 200 with a new access token in the body and the new refresh token in the cookie. The presented cookie value is now worthless.
9. The client replaces the access token in memory, releases the queue, and replays the requests that were waiting. The original failed request is retried exactly once.

**Alternative flows**

- **A1, the access token is still valid and the refresh is proactive.** The flow is the same. Rotation happens on the timer as well as on a 401, so a session that is in use keeps its idle window open (D-14).
- **A2, the page is inactive.** The client stops proactive refresh while the page is hidden or the device is asleep, and refreshes once when the person returns if the session may still be valid (D-18).
- **A3, a full page reload happened.** Memory did not survive, so the client refreshes once at start up and then calls `auth/me/` for the identity (`api-architecture.md` section 9.1).
- **A4, several tabs are open.** One tab holds the Web Lock and performs the refresh; the others wait on the lock or on a BroadcastChannel message, then read the new access token from memory in the tab that owns the request. No token is written to storage to share it (D-18).

**Exception flows**

- **E1, the token hash is unknown.** The request is refused with 401 and `REFRESH_INVALID`, with no detail. An unknown token is treated exactly like a revoked one from the client's point of view.
- **E2, the row is already revoked.** This is the reuse case, and the stored reason decides it. `ROTATED` means the token was already exchanged: every row of that session is revoked with `REUSE_DETECTED` in one transaction, a security audit event is recorded, and the request is refused with 401, with other devices untouched (D-17). Any other reason in the closed set of `ck_refresh_token_revoked_reason` means the session ended for a reason the system already recorded (`LOGOUT`, `LOGOUT_ALL`, `SESSION_REVOKED`, `PASSWORD_CHANGED`, `PASSWORD_RESET`, `EMAIL_CHANGED`, `ACCOUNT_SUSPENDED`, `ACCOUNT_DEACTIVATED`, `ADMIN_REVOKED`, `IDLE_TIMEOUT`, `ABSOLUTE_TIMEOUT` or `EXPIRED`), so the request is refused with 401 and nothing new is written: a race with an administrative revocation is not a theft signal.
- **E3, the row has expired.** The row is marked `EXPIRED` and the request is refused. This covers both the one day idle limit and the seven day absolute limit.
- **E4, the account is inactive.** Every session of the account is revoked with `ACCOUNT_DEACTIVATED` and the request is refused.
- **E5, the Origin check fails.** The request is refused with 403 and nothing is rotated, so another site cannot end the person's session by forcing a rotation.
- **E6, the rate limit is reached.** The request is refused with 429. A refresh loop is a client bug and is treated as one.
- **E7, the rotation committed but the response was lost.** The client holds a cookie that is now revoked, and its next refresh is a reuse by the server's definition. The client cannot recover the successor, because the server stores only its hash. C-07 is resolved: the owner decided there is no grace window. The client treats an ambiguous network failure as a lost session, clears its state and asks the person to sign in again, serialises refreshes across tabs and never reuses a rotated token. Q-07 is answered the same way.
- **E8, two tabs refresh with the same token at the same instant.** The second is a reuse by definition and ends the session. The client makes this rare by construction (A4), and the design deliberately does not add a grace window, because a grace window is also a window for an attacker (`authentication-authorization.md` section 4).
- **E9, the successor insert fails.** The transaction rolls back, so the presented token stays live and the client may retry safely. There is never a session with two live tokens or none.

**Postconditions**

- On success: one new live token in the session, the presented token revoked with `ROTATED` and linked to its successor, a new access token in the client's memory, and a rotated cookie.
- On reuse: the entire session revoked with `REUSE_DETECTED`, a security audit event recorded, and the person must sign in again on that device.
- On any failure: no new token exists and the presented token's state is unchanged, unless the failure was a reuse.

**Business rules**

1. The access token lives 15 minutes (D-13). The session has a 1 day idle limit and a 7 day absolute limit from the moment the session was created, whichever is reached first (D-14).
2. Rotation never resets the absolute limit. Only a successful rotation extends the idle window, and no protected request extends it (D-14).
3. A refresh token is single use. The old row is revoked with `ROTATED` in the same transaction that inserts its successor (D-15).
4. A raw refresh token is never stored, never logged and never returned in a body. Only its SHA-256 hash is stored (D-16, A37).
5. A replayed token ends its own session and only its own session. Sessions on other devices are unaffected (D-17).
6. Reuse detection writes a security audit event, and the affected person must authenticate again.
7. The client keeps one refresh in flight, coordinates across tabs, and never persists a token to coordinate them (D-18).
8. A failed refresh clears the client's authentication state, shows a session expired message and routes to Login (D-19).
9. The refresh endpoint is POST only. A GET that rotates a token would be a CSRF hole by construction.

### UC-AA-08 View Active Sessions

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-08 |
| Group | 3, Token lifecycle and session management |
| Goal | A person sees every device currently signed in to their account, with enough detail to recognise an unexpected one. |
| Primary actor | Customer, Admin |
| Supporting actors | `accounts` module, React client |
| Preconditions | The actor is signed in and the account is Active. |
| Trigger | The actor opens Security Settings, or the session list. |
| Related decisions | D-43, D-54 |
| Related requirements | `authentication-authorization.md` section 13; A38 |
| Related non functional requirements | NFR-AA-09, NFR-AA-12 |
| API operations | `GET /api/v1/auth/sessions/` (API-006): live sessions only, newest first, the calling session marked `is_current` |
| Security constraints | Bearer authenticated and scoped to the acting account only. The response never includes a token, a hash or a full IP address beyond what the person needs to recognise the device. **C-04 is resolved: `session.last_used_at` and `session.device_label` store both, so the list is complete.** |

**Main success scenario**

1. The actor opens the session list.
2. The system loads every live session of the acting account.
3. For each session it returns the session identifier, the device description, the last used time, the creation time, and whether it is the session making the request.
4. The client marks the current session and lists the others with the option to revoke each one.

**Alternative flows**

- **A1, only one session exists.** The list shows one entry, marked as the current session, and the revoke all option remains available through UC-AA-06.
- **A2, a session is close to its idle limit.** The list shows its expiry so the person understands why a device may sign itself out.

**Exception flows**

- **E1, the actor's own session expired between loading the page and the request.** The request is refused with 401 and the client routes to sign in.
- **E2, a session's rows have been cleaned up by retention.** The session no longer appears, because a session whose rows are gone cannot be presented or revoked. Retention must therefore be longer than the longest session life, which is 7 days (D-14).
- **E3, the list is empty.** An account that has never signed in has no session, so the response is an empty list with `200`, not a `404`. The interface says there are no signed-in devices rather than showing an error.

**Postconditions**

- On success: no state changes. The use case is read only.
- On failure: no state changes.

**Business rules**

1. A person sees their own sessions and no one else's. The query is scoped to the acting account.
2. A session is one device, because one sign in creates one session (A38).
3. Device metadata is minimised to what session security needs: a user agent derived description and an address, nothing that tracks the person beyond the session (`authentication-authorization.md` section 13).
4. No token, no hash and no secret appears in the response.
5. Administrators can see their own sessions. Seeing another person's sessions is a Super Admin governance action, and it is not part of this use case.

### UC-AA-09 Revoke a Session

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-09 |
| Group | 3, Token lifecycle and session management |
| Goal | A person ends one session they no longer trust, from the session list, without ending the session they are using. |
| Primary actor | Customer, Admin |
| Supporting actors | `accounts` module |
| Preconditions | The actor is signed in, and the target session belongs to the actor's account. |
| Trigger | The actor selects Revoke next to a session in the list. |
| Related decisions | D-44, D-45, D-11, D-43 |
| Related requirements | A38, `ck_refresh_token_revoked_reason` |
| Related non functional requirements | NFR-AA-07, NFR-AA-09 |
| API operations | `DELETE /api/v1/auth/sessions/{id}/` (API-007), where `id` is `session.id` |
| Security constraints | The session identifier is resolved inside a queryset scoped to the acting account, so another account's identifier produces 404 and not 403. The action is audited. |

**Main success scenario**

1. The actor selects a session and confirms revocation.
2. The system resolves the session inside the acting account's own sessions.
3. In one transaction the system revokes every row of that session with reason `SESSION_REVOKED`.
4. The system returns 204 and the client refreshes the list.
5. If the revoked session was the current one, the client also clears its own authentication state and routes to sign in.

**Alternative flows**

- **A1, the actor revokes the current session.** This is the same operation, and it is equivalent in effect to UC-AA-05. The client must handle it as a sign out, not as a list refresh.
- **A2, the actor wants every session gone.** The actor uses UC-AA-06.

**Exception flows**

- **E1, the session identifier belongs to another account.** The lookup inside the scoped queryset finds nothing and the request is refused with 404. The response does not confirm that the session exists.
- **E2, the session is already revoked.** The lookup is scoped to live sessions, so the target is not found and the request is refused with 404, the same answer as a session that never existed. The outcome the actor wanted is already true, and the response does not confirm that the session existed.
- **E3, the session is revoked concurrently by a password change.** The transaction finds the rows already revoked and returns 404 for the same reason as E2, because the outcome the actor wanted is already true.
- **E4, the actor's own session is revoked by an administrator at the same moment.** The actor's next request is refused, and the client routes to sign in.

**Postconditions**

- On success: the target session is revoked with `SESSION_REVOKED`, its access tokens are refused from the next request, an audit record exists, and every other session is untouched.
- On failure: no session changes state.

**Business rules**

1. Revocation is by session, because a session is one device (A38).
2. A person revokes only their own sessions. The scoping is in the queryset, not in a check after loading.
3. The revocation reason is from the closed set in `ck_session_revoked_reason` and `ck_refresh_token_revoked_reason`. Revoking a device from the session list uses `SESSION_REVOKED`, which keeps it distinct from `LOGOUT` (signing out of the device in hand) and `LOGOUT_ALL` (every device). `ADMIN_REVOKED` is reserved for an administrator forcing a sign-out on someone else's account, and this release has no operation for it (`traceability-matrix.md` section 6.4).
4. Revoking a session ends it at once, including any access token already issued for it, because every authenticated request validates the session row named by `sid` (`authentication-authorization.md` section 17). The account's other sessions and their tokens are untouched (D-11).
5. The action is audited, because it is a security action taken about a possibly hostile device.

## 9. Group 4: Role based authorization

Group 4 has no use cases of its own, and the reason is a modelling decision rather than an omission.

A use case is a goal an actor pursues. Authorization is not a goal; it is a constraint that holds while every other goal is pursued. Writing "Authorize a Request" as a use case would produce a use case that no actor ever initiates, that has no observable postcondition of its own, and that would have to be included by all twenty five use cases, which is the classic sign of a cross-cutting concern rather than a user goal.

Group 4 is therefore specified as follows:

1. **As a constraint on every use case.** Each use case in this document carries a security constraint row and a business rule that names the permission required.
2. **As the authorization model in section 5.2.** The permission classes, the object scoping rule and the 404 rather than 403 rule.
3. **As the matrix in `permission-matrix.md`.** Seven actor columns, separated into authentication, authorization, business eligibility and account status.
4. **As the decisions D-51, D-52 and D-53.** The shared customer baseline, the additional business privileges, the two admin roles, the server-side enforcement, the Super Admin creation rule, the immediate suspension rule, and Guest as an anonymous context.

The rules that Group 4 fixes, stated once:

| Rule | Statement | Evidence |
| --- | --- | --- |
| Shared baseline | Individual and business customers share one Customer permission baseline. Business approval adds privileges and never removes the baseline. | D-51, `authentication-authorization.md` section 10.3 |
| Business privileges | An approved business customer gains business RFQ and business account information. A pending or rejected one does not. | D-53, D-05, D-06 |
| No special pricing | Business approval introduces no special price. Standard prices apply to all customers and bulk buying runs through RFQ. | R1, R2, D-53 |
| Two admin roles | `SUPER_ADMIN` and `ADMIN`, with Super Admin as a flag on an administrator, not a third role value. | AD-05, `database-schema.md` section 3.1 |
| Server enforcement | DRF enforces authorization on every protected API. A frontend check is never the boundary. | AD-08, D-51 |
| Super Admin creation | Only an existing Super Admin creates an administrator, and only a Super Admin creates another Super Admin. | D-21, `authentication-authorization.md` section 11 |
| Permission management | Only a Super Admin manages administrator permissions. | D-24 |
| Suspension | A suspended customer cannot sign in, has every refresh session revoked, and is rejected from every protected request immediately. | D-11, D-38, `authentication-authorization.md` section 10 |
| Retention | Account data and historical orders are retained. Accounts are deactivated, never deleted. | D-36, A24 |
| Guest | Guest is an anonymous context, not a stored role. | D-52, section 2.2 |

## 10. Group 5: Customer profile management

### UC-AA-10 Manage Personal Profile

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-10 |
| Group | 5, Customer profile management |
| Goal | A customer reads and corrects their own personal information and interface language. |
| Primary actor | Customer |
| Supporting actors | `accounts` module, `localization` module |
| Preconditions | The actor is signed in and the account is Active. |
| Trigger | The actor opens their profile and saves a change. |
| Related decisions | D-25, D-26 |
| Related requirements | AD-04, R14 (a customer reaches only their own records); `api-architecture.md` section 9.2 |
| Related non functional requirements | NFR-AA-04, NFR-AA-07, NFR-AA-12 |
| API operations | `GET /api/v1/me/` (API-016) and `PATCH /api/v1/me/` (API-017) |
| Security constraints | The endpoint operates on `request.user` only. There is no account identifier in the path, so a customer cannot address another account (AD-08, `authentication-authorization.md` section 11 item 5). |

**Main success scenario**

1. The actor opens the profile screen.
2. The system returns the first name, last name, phone number, preferred language, and for a business account the company fields and their approval status.
3. The actor changes one or more fields and saves.
4. The system validates the change: names are within their column limits, the phone number is in international format and not already used by another account, and the preferred language exists.
5. The system writes the change and refreshes `updated_at`.
6. The system returns 200 with the updated profile.

**Alternative flows**

- **A1, the actor is a business customer changing contact details.** Contact person name, phone, email and addresses are changed directly here (D-32). A change to legal company information is refused here and routed to UC-AA-14, because it needs approval (D-33).
- **A2, the actor changes the interface language.** The change applies to the interface immediately and to future documents through `customer_profile.preferred_language_code`.

**Exception flows**

- **E1, the phone number is already used by another account.** The request is refused with 409, because `uq_account_phone` is a partial unique index and one account per phone is the rule.
- **E2, the preferred language does not exist.** The request is refused with 400.
- **E3, the actor submits a role, staff or superuser field.** The field is not writable and the stored value is unchanged. A test posts each of the three fields to this endpoint.
- **E4, the actor submits a legal company field.** The request is refused with `400 FIELD_NOT_WRITABLE`, because legal company information is read only on this endpoint in this release. The change-request flow that would carry it is deferred (`AQ-06`, UC-AA-14 A1), so the client explains that the field cannot be edited yet rather than routing the customer to a screen that does not exist.
- **E5, the account was deactivated mid session.** The permission check refuses with 401 and the client routes to sign in.

**Postconditions**

- On success: the profile row is updated and `updated_at` is refreshed. No historical document changes, because every document keeps its own snapshot (D-28, R16).
- On failure: the profile is unchanged.

**Business rules**

1. A customer edits their own profile and nothing else. The endpoint has no target account identifier.
2. Password changes are not part of this use case. They belong to UC-AA-12 (D-26).
3. Email changes are not part of this use case. They need ownership verification and belong to UC-AA-13 (D-31).
4. Legal company information is not editable here. A write is refused with `FIELD_NOT_WRITABLE`; the approval path that will carry it is deferred (`AQ-06`) and belongs to UC-AA-14 (D-33).
5. A profile change never reaches a historical order, an invoice or a quotation, because each of those carries its own snapshot (D-28, R16).

### UC-AA-11 Manage the Address Book

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-11 |
| Group | 5, Customer profile management |
| Goal | A customer keeps several delivery addresses and chooses which one is preselected at checkout. |
| Primary actor | Customer |
| Supporting actors | `accounts` module |
| Preconditions | The actor is signed in and the account is Active. |
| Trigger | The actor adds, edits, deletes or defaults an address. |
| Related decisions | D-27, D-28 |
| Related requirements | R16 (historical data does not change); A11; `database-schema.md` section 3.3 |
| Related non functional requirements | NFR-AA-07, NFR-AA-12 |
| API operations | `GET` and `POST /api/v1/me/addresses/` (API-019, API-020), and `GET`, `PATCH` and `DELETE /api/v1/me/addresses/{id}/` (API-021 to API-023) |
| Security constraints | Every address query starts from `request.user.customer_profile`. Another customer's address identifier produces 404. |

**Main success scenario**

1. The actor opens the address book.
2. The system lists the actor's addresses, marking the default one.
3. The actor adds an address: a label, a recipient name, a phone number, line 1, an optional line 2, city, governorate, an optional postal code, and the country, which defaults to Egypt.
4. The system validates the required fields and creates the address. If it is the customer's first address, it becomes the default.
5. The actor may set another address as default. The system clears `is_default` on the previous default and sets it on the new one in one transaction, so the partial unique index `uq_address_default_per_customer` is never violated.
6. The system returns the updated address book.

**Alternative flows**

- **A1, the actor edits an address.** The change applies to future orders only. Past orders keep their own copy of the shipping address (D-28).
- **A2, the actor deletes the default address.** The system promotes another address to default, or leaves none if it was the only one. Checkout then requires the customer to choose or add an address.
- **A3, the actor deletes an address used by a past order.** The delete succeeds. The order is unaffected, because it does not reference the address table (`database-schema.md` section 3.3).

**Exception flows**

- **E1, a required field is missing.** The request is refused with 400 and per field messages.
- **E2, the address belongs to another customer.** The request is refused with 404.
- **E3, two default addresses are submitted concurrently.** The partial unique index refuses the second, and the transaction rolls back, so the customer retries with a consistent address book.
- **E4, the account is deactivated.** The permission check refuses with 401.

**Postconditions**

- On success: the address book reflects the change and at most one address is the default.
- On failure: the address book is unchanged.

**Business rules**

1. A customer may hold several shipping addresses and exactly one default (`uq_address_default_per_customer`).
2. An address is convenience data. It is never the source of a historical document's shipping details (D-28).
3. An address belongs to one customer and is reachable only through that customer's profile.
4. The default address is the one preselected at checkout. It is a convenience, not a constraint: a customer may choose another at checkout.

### UC-AA-12 Change Password

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-12 |
| Group | 5, Customer profile management |
| Goal | A signed in customer or administrator replaces their password and ends every other session. |
| Primary actor | Customer, Admin |
| Supporting actors | `accounts` module |
| Preconditions | The actor is signed in and knows the current password. |
| Trigger | The actor submits the change password form in Security Settings. |
| Related decisions | D-26, D-29, D-30, D-11 |
| Related requirements | `authentication-authorization.md` section 8.1; `api-architecture.md` section 9.1 |
| Related non functional requirements | NFR-AA-02, NFR-AA-03, NFR-AA-09, NFR-AA-10 |
| API operations | `POST /api/v1/auth/password/change/` (API-013) |
| Security constraints | Requires the current password. Rate limited to 5 per hour per account. Every session is revoked and the token version is raised (C-06 resolved). |

**Main success scenario**

1. The actor submits the current password and the new password twice.
2. The system verifies the current password against the stored hash.
3. The system validates the new password against the policy: the configured minimum length, not a common password, not entirely numeric, not too similar to the account's own email or name, and not identical to the current password.
4. The system stores the new password as a hash.
5. In one transaction the system revokes every refresh session of the account with reason `PASSWORD_CHANGED` and raises `account.token_version`.
6. The system clears the current refresh cookie and returns 204.
7. The client clears its authentication state and asks the actor to sign in again with the new password.

**Alternative flows**

- **A1, the actor is an administrator.** The same flow applies. Administrator sessions have the same lifetimes as customer sessions in v1.1 (`authentication-authorization.md` section 13), and an audit record is written because an administrator password change is a security event.

**Exception flows**

- **E1, the current password is wrong.** The request is refused with 400 and a message that does not distinguish a wrong current password from a malformed request in a way that helps an attacker. The attempt counts against the rate limit.
- **E2, the new password fails the policy.** The request is refused with 400 and the list of unmet rules. Nothing is written.
- **E3, the new password equals the current one.** The request is refused with 400.
- **E4, the rate limit is reached.** The request is refused with 429.
- **E5, the transaction fails.** The password is unchanged and no session is revoked, so the actor is not left signed out of an account whose password did not change.
- **E6, the version raise and the password write disagree.** Both are in one transaction, so either the password changes and the version is raised, or neither happens. A crash between them cannot leave a changed password with live access tokens, which is the gap C-06 described before it was resolved.

**Postconditions**

- On success: the password hash is replaced, every session is revoked, the token version is raised, the current device is signed out, and an audit record exists.
- On failure: the password and every session are unchanged.

**Business rules**

1. A password change requires the current password. Knowledge of the old password is the proof that the actor is the account holder.
2. The policy in D-29 applies at change time exactly as it does at registration.
3. A password change ends every session, on every device, including the one that made the change. This is the only safe reading: a person changing a password usually believes someone else may know the old one.
4. The password is never logged, never echoed and never included in an audit record.

### UC-AA-13 Change Email Address

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-13 |
| Group | 5, Customer profile management |
| Goal | A customer or administrator moves their account to a new email address, having proved that they control it. |
| Primary actor | Customer, Admin |
| Supporting actors | `accounts` module, the mailer (SMTP is an approved deployment dependency since v1.2, C-08 resolved) |
| Preconditions | The actor is signed in and the account is Active. |
| Trigger | The actor submits a new email address in Security Settings. |
| Related decisions | D-31, D-11 |
| Related requirements | `uq_account_email`; `authentication-authorization.md` section 8.1 |
| Related non functional requirements | NFR-AA-02, NFR-AA-09, NFR-AA-13 |
| API operations | `POST /api/v1/auth/email/change/` (API-010) to request the change, and `POST /api/v1/auth/email/change/confirm/` (API-011) to apply it |
| Security constraints | The change is not applied until the new address is verified. The account's email is the login identifier, so an unverified change would be an account takeover vector. **C-08 is resolved: `account_token` is the verification token entity, with a `purpose` of `EMAIL_CHANGE`.** |

**Main success scenario**

1. The actor submits a new email address and their current password.
2. The system validates that the address is syntactically valid and is not already registered.
3. The system creates a single use verification token bound to the account, the new address and the purpose `EMAIL_CHANGE`, with a 15-minute expiry (`AQ-16`), storing only its hash (C-08 resolved: the table is `account_token`).
4. The system sends a verification message to the new address.
5. The actor opens the link and the client submits the token.
6. The system validates the token: it exists, it has not been used, it has not expired, and it belongs to this account and this address.
7. In one transaction the system writes the new email, marks the token used, revokes every session with `EMAIL_CHANGED` and raises the token version, because the login identifier changed (Q-10b is answered: the owner confirmed it, and the brief does not fix it).
8. The system notifies the old address that the account's email was changed, so a takeover attempt is visible.
9. The actor signs in again with the new address.

**Alternative flows**

- **A1, the actor abandons the change.** The token expires unused and the account keeps its old address. Nothing else changes.
- **A2, the actor requests a second change before confirming the first.** The earlier token is invalidated, so only one pending change exists at a time.

**Exception flows**

- **E1, the address is already registered.** The request is refused with 409. The response does not disclose the existing account.
- **E2, the current password is wrong.** The request is refused with 400.
- **E3, the token has expired or was used.** The request is refused with 400 and the actor may request a new one.
- **E4, the token does not match the account or the address.** The request is refused with 400 and logged as a security event, because a token presented by the wrong account is a signal.
- **E5, email delivery is unavailable.** No token is created, because a token that cannot be delivered is a dead record. The actor is told the change cannot be completed now. **Email delivery is a deployment dependency as of v1.2 (C-08 resolved): SMTP is configured, and a token that cannot be delivered is not created.**

**Postconditions**

- On success: the account email is the new address, the old address has been notified, every session is revoked, and the actor signs in again.
- On failure: the email is unchanged and no session is revoked.

**Business rules**

1. An email change requires ownership verification of the new address, even though registration does not (D-31). The asymmetry is deliberate: at registration the address is new and unverified by definition, while a change moves an existing account with its order history to an address nobody has proved they control.
2. The new address must be unique. The old address becomes available for a new registration once the change completes.
3. The verification token is single use, short lived and stored only as a hash.
4. The old address is notified after the change, so the previous holder learns of it.
5. The change ends every session, because the login identifier changed.

### UC-AA-14 Manage Business Account Information

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-14 |
| Group | 5, Customer profile management |
| Goal | A business customer keeps its trading details current, without an approval step for the details that are only contact information. |
| Primary actor | Business Customer, in any approval state |
| Supporting actors | Admin (for legal information approval), `accounts` module, audit log |
| Preconditions | The actor is signed in, the account is Active, and `customer_type = 'BUSINESS'`. |
| Trigger | The actor edits company or contact details. |
| Related decisions | D-32, D-33, D-06, D-37 |
| Related requirements | R21, A27, `ck_customer_profile_company_fields`, `ck_customer_profile_contact_reachable` |
| Related non functional requirements | NFR-AA-07, NFR-AA-08, NFR-AA-09 |
| API operations | `PATCH /api/v1/me/` (API-017) for contact fields. No operation exists for a legal field change: the approved contract records the flow as deferred, with no storage and no endpoint (`AQ-06`, `api-authentication-authorization.md` section 7.1) |
| Security constraints | Legal field changes are refused on the profile endpoint and routed through an approval path. Approval is audited in `audit_log` (C-02 resolved). |

**Main success scenario**

1. The actor opens the business account screen.
2. The system shows the contact fields, which are editable, and the legal fields, which are shown read only with a request change action.
3. The actor edits a contact field: the contact person's name, phone or email, or an address.
4. The system validates and saves it directly, with no approval (D-32).
5. The system returns the updated profile.

**Alternative flows**

- **A1, the actor requests a change to legal company information.** Deferred in this release. The approved contract records that the flow has no storage and no endpoint (`AQ-06`), so the legal fields are read only and a write is refused with `400 FIELD_NOT_WRITABLE`. The business rule stands unchanged (D-33): a legal change is an approval decision, it is recorded with its previous and new values in `audit_log`, and `customers.legal.review` is the catalogue code that will gate it (`permission-matrix.md` section 8.2). What is missing is the storage and the two operations, not the rule.
- **A2, the actor wants a second contact person.** Not offered. The project owner's answer of 9 December 2026 keeps exactly one Contact Person per Business Customer for now (A-14, Q-11). A second contact would need a `customer_contact` table and belongs to a later release, not this one.
- **A3, the customer is pending or rejected.** Contact fields remain editable. Legal field changes remain available as requests. Business privileges remain withheld until approval (D-05, D-06).

**Exception flows**

- **E1, a contact change leaves the business with neither a phone nor an email for the contact person.** The request is refused with 400, because `ck_customer_profile_contact_reachable` requires one of them.
- **E2, a legal change is submitted on the profile endpoint.** The request is refused with `400 FIELD_NOT_WRITABLE`. There is no pending request to conflict with, because the deferred flow (`AQ-06`) holds no state in this release.
- **E3, an administrator refuses a legal change once the flow exists.** The stored values stay as they were, the reason is recorded, and the customer is notified in the interface. The business approval status is not affected by a refused field change (D-33). In this release the case cannot arise, because the flow is deferred (`AQ-06`).
- **E4, the change request is approved but the resulting row would violate a constraint.** The transaction is refused and the approval fails rather than storing an invalid business profile.

**Postconditions**

- On a contact change: the profile is updated and nothing else changes.
- On a legal change request: nothing happens in this release, because the flow is deferred (`AQ-06`) and the write is refused with `FIELD_NOT_WRITABLE`.
- On failure: nothing changes.

**Business rules**

1. Contact information is operational data and changes directly (D-32).
2. Legal company information is identity data and changes only with approval (D-33), because it appears on invoices and is the basis of the business relationship. The approval mechanism is deferred (`AQ-06`): the rule is approved, the storage and the operations are not in this release.
3. A refused legal change does not change the business approval status, and an approval of a legal change does not change it either. The two decisions are separate.
4. Every legal change decision is audited with the previous and new values (D-37).
5. A business customer in any approval state may correct its contact details. Being unable to reach a business customer is worse than a stale approval.

### UC-AA-15 Submit a Business Upgrade Request

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-15 |
| Group | 5, Customer profile management |
| Goal | An individual customer asks to be treated as a business customer, without creating a second account. |
| Primary actor | Individual Customer |
| Supporting actors | Admin (approval), `accounts` module, audit log |
| Preconditions | The actor is signed in, the account is Active, and `customer_type = 'INDIVIDUAL'`. |
| Trigger | The actor submits the business upgrade form. |
| Related decisions | D-34, D-33, D-06 |
| Related requirements | R21, AD-04 (one login, one profile) |
| Related non functional requirements | NFR-AA-07, NFR-AA-08 |
| API operations | `POST /api/v1/me/business-application/` (API-024), one endpoint that serves a registration, a resubmission and an upgrade, and `GET /api/v1/me/business-application/` (API-025) for the resulting state |
| Security constraints | The request is scoped to the acting account. It creates no second account. **C-01 is resolved: `customer_profile.approval_status` holds it.** |

**Main success scenario**

1. The actor submits the company name, tax registration number, commercial register number, contact person name and at least one contact channel.
2. The system validates the fields and confirms the account is currently `INDIVIDUAL`.
3. In one transaction the system moves the profile to `customer_type = 'BUSINESS'` with approval status `PENDING_REVIEW`, and records the request in the audit log.
4. The system returns the profile with the pending status. The customer keeps every ordinary customer right and gains none of the business ones until approval.
5. An administrator reviews it through UC-AA-03.

**Alternative flows**

- **A1, the customer already has an order history.** The history is untouched. Orders reference `customer_profile`, which keeps its identifier, so the customer type changes without orphaning a document.
- **A2, the request is approved.** The customer becomes an approved business customer with the business privileges in D-53.
- **A3, the request is refused.** The profile reverts to `INDIVIDUAL` and the company fields are cleared, because the check constraint forbids company data on an individual profile. **Q-09b is answered: a rejected upgrade returns the profile to `INDIVIDUAL` and clears the company fields.** A rejected registration stays a business profile with status `REJECTED`, which is the difference between the two flows: one is refused entry, the other is refused an elevation.

**Exception flows**

- **E1, the account is already a business account.** The request is refused with 409.
- **E2, a required company field is missing.** The request is refused with 400.
- **E3, the customer has a pending order or quotation.** The upgrade is allowed. The order or quotation is unaffected, because business approval changes no price and no document (D-53).
- **E4, the transaction fails.** The profile stays `INDIVIDUAL` and no company data is written.

**Postconditions**

- On submission: the profile is `BUSINESS` and pending, the customer's ordinary rights are intact, and the request is auditable.
- On approval: business privileges are live.
- On refusal: the profile returns to `INDIVIDUAL` with the company fields cleared (Q-09b, answered).
- On failure: nothing changes.

**Business rules**

1. An upgrade changes the existing profile and never creates a second account. One login is one person or one company (AD-04).
2. An upgrade needs approval, exactly like a business registration (D-34).
3. Business approval changes no price. The customer's existing and future orders are priced identically (D-53).
4. The customer keeps ordinary customer rights throughout. An upgrade request can never reduce what the customer could already do.
5. The request and the decision are audited (D-37).

### UC-AA-16 Close Account

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-16 |
| Group | 5, Customer profile management |
| Goal | A customer ends their relationship with the store while their orders, invoices and legally required records survive. |
| Primary actor | Customer |
| Supporting actors | `accounts` module, `orders` and `billing` modules (retention only) |
| Preconditions | The actor is signed in and the account is Active. |
| Trigger | The actor selects Close account in Security Settings and confirms. |
| Related decisions | D-35, D-36, D-10 |
| Related requirements | R16, A24 (accounts are deactivated, never deleted) |
| Related non functional requirements | NFR-AA-09, NFR-AA-14 |
| API operations | `POST /api/v1/me/close/` (API-018). The administrative counterpart, a Super Admin reinstating a suspended customer, is `PATCH /api/v1/customers/{id}/` (API-072) |
| Security constraints | Requires the current password, because closing an account is destructive. The account is deactivated, never deleted. |

**Main success scenario**

1. The actor selects Close account and reads what will happen: they will be signed out everywhere, they will not be able to sign in, and their order and invoice history is kept.
2. The actor confirms with their current password.
3. The system verifies the password.
4. The system checks for open obligations: an order still awaiting confirmation, or an unpaid invoice. The result decides between the main flow and A1.
5. In one transaction the system sets `account.status = 'DEACTIVATED'`, revokes every live session with `ACCOUNT_DEACTIVATED`, and raises the token version.
6. The system returns 204 and the client clears its state and routes to the storefront as a guest.

**Alternative flows**

- **A1, the customer has a Pending Order or an Unpaid Invoice.** The system refuses the closure with 409, states the reason, and lists what must be resolved first. When the blocker is a Pending Order the system offers to cancel that order, and cancels it only after the customer confirms explicitly. Automatic cancellation is forbidden (A-15, Q-12).
- **A2, the customer wants to come back.** Sign in is refused while the account is inactive. An account the customer closed is restored by the customer through self-reactivation (`UC-AA-25`), with the password and a single-use emailed token as the identity check (`AQ-04`, `AQ-14`). Reinstatement of an account an administrator suspended is an administrative action on the customer record performed by a Super Admin, and only from `SUSPENDED` (`permission-matrix.md` section 5.2, A-17).

**Exception flows**

- **E1, the password is wrong.** The request is refused with 400.
- **E2, the transaction fails.** The account stays active and no session is revoked.
- **E3, the customer is a business customer with a pending application.** The closure proceeds and the application becomes moot. It must not be approved afterwards, which the review use case refuses because the account is inactive (UC-AA-03 E5).

**Postconditions**

- On success: the account is inactive, every session is revoked, the profile, the address book, the orders and the invoices are retained, and an audit record exists.
- On failure: nothing changes.

**Business rules**

1. Closure is deactivation, never deletion. `account.status` becomes `DEACTIVATED` and the row survives (A24, D-36).
2. Historical orders, invoices and legally required records are retained in full (D-35).
3. Every session is revoked at closure, so a device that was signed in cannot continue.
4. Closure does not anonymise the customer. Anonymisation would break the invoice's record of the party, and it is not in scope. The closure rule itself is the approved rule A-15 (Q-12): refused while a Pending Order or an Unpaid Invoice exists, and a pending order is cancelled only on the customer's explicit confirmation.
5. The closure is audited.

### UC-AA-25 Customer Self-Reactivation

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-25 |
| Group | 5, Customer profile management |
| Goal | A customer who closed their own account restores it after proving they own it, without an administrator acting for them. |
| Primary actor | Customer |
| Supporting actors | `accounts` module, the mailer, audit log |
| Preconditions | The account exists, its `status` is `DEACTIVATED`, and the transition into that state was the customer's own voluntary closure, not an administrative one. |
| Trigger | The former customer opens the reactivation page and asks to come back. |
| Related decisions | A-11, A-15, AQ-04, AQ-14, AQ-16 |
| Related requirements | `authentication-authorization.md` sections 3.5 and 16; `key-workflows.md` section 8.7; `database-schema.md` section 3.27 (`account_token`) |
| Related non functional requirements | NFR-AA-07, NFR-AA-09, NFR-AA-11, NFR-AA-13 |
| API operations | `POST /api/v1/auth/reactivate/` (API-015): one unauthenticated endpoint with two calls, `confirm = false` for the preview and `confirm = true` for the transition, and no session at either step |
| Security constraints | The identity check is the password plus a single-use emailed token bound to the purpose `REACTIVATION` (`AQ-14`), so the flow is not reachable on a password alone. The status is read from the row, never from a token. An administrator can never perform the transition, and an administrator account cannot use the endpoint at all. A `SUSPENDED` account cannot use this route. Throttled per address and per IP. |

**Main success scenario**

1. The former customer submits the account email, the password and `confirm = false`.
2. The system verifies the password without issuing a session, and reads `account.status`. A wrong password gets the same generic `401 INVALID_CREDENTIALS` as a normal sign-in failure, so the flow never discloses whether an account exists or what state it is in.
3. The system confirms that the status is `DEACTIVATED` and that the last recorded transition into it was made by the customer, which the `ACCOUNT_DEACTIVATED` audit row records through its actor.
4. The system writes one `account_token` row with the purpose `REACTIVATION`, a 15-minute lifetime from issuance (`AQ-16`) and only its hash stored, consumes any earlier live reactivation token of the account, and sends the link to the address on the account after the commit. No state changes on this call.
5. The response shows the closure date and the recorded reason and asks for explicit confirmation. No session is issued and no cookie is set.
6. The customer opens the link and submits the token with `confirm = true`.
7. In one transaction the system consumes the token conditionally, sets `account.status = 'ACTIVE'` and raises `account.token_version`, so every token issued before the closure is unusable. A missing, expired, consumed or wrong-purpose token is `400 TOKEN_INVALID` and nothing changes.
8. The system writes one `audit_log` row: action `ACCOUNT_REACTIVATED_BY_CUSTOMER`, `target_type = 'ACCOUNT'`, `target_id` the account, `previous_values` carrying the previous status, `new_values` the new status, `actor_account_id` the account itself, `actor_role` `CUSTOMER`, and the time.
9. The customer signs in normally afterwards. The reactivation itself creates no session, which is what makes it a restoration rather than a bypass.

**Alternative flows**

- **A1, an administrator attempts the transition.** Refused with 403 and an `audit_log` row with `outcome = 'FAILURE'`, because an Admin must never reactivate a customer account the customer closed. A call made from an administrator account is refused the same way.
- **A2, the account is `SUSPENDED`, or an administrator closed it.** Refused with `403 REACTIVATION_NOT_PERMITTED`. A suspended customer is reinstated by a Super Admin through `PATCH /api/v1/customers/{id}/` (API-072), and only from `SUSPENDED` (`permission-matrix.md` section 5.2, A-17).
- **A3, the customer does not confirm.** Nothing changes, the token expires unused, and no audit row is written beyond the token issuance.
- **A4, the credentials are wrong.** Generic `401 INVALID_CREDENTIALS`, no status disclosure, and the failed attempt is recorded as a failed sign-in and counted against the throttle.
- **A5, the customer asks for a second link before using the first.** The earlier token is consumed, so one live reactivation token exists per account (`AQ-16`).

**Exception flows**

- **E1, the token is expired, consumed or of the wrong purpose.** `400 TOKEN_INVALID`, no status change, and the customer may request a new link.
- **E2, the transaction fails.** The status and the token version are unchanged and the token stays unconsumed, so the customer may retry.
- **E3, another attempt consumed the token in the meantime.** The second consumption finds the token already used and answers `400 TOKEN_INVALID`. The account is already Active, and the customer signs in.
- **E4, the audit write fails.** The whole transition rolls back. A status change that cannot be recorded must not happen (D-37).

**Postconditions**

- On the preview: no state changes, and one `account_token` row exists.
- On confirmation: the account is Active, the token is consumed, the token version is raised, one audit record exists, and no session exists.
- On failure: the status, the token version and the token row are unchanged.

**Business rules**

1. Only the customer restores a voluntarily closed account. No administrator and no management command performs this transition (A-11, A-15).
2. The identity check is the password plus a single-use emailed token bound to `REACTIVATION`. Neither alone is enough (`AQ-14`, NFR-AA-13).
3. The flow issues no session and sets no cookie. The customer signs in afterwards through UC-AA-04.
4. A `SUSPENDED` account, or one an administrator closed, is refused with `REACTIVATION_NOT_PERMITTED`; the route that applies is a Super Admin reinstatement (A-17).
5. The transition raises `account.token_version`, so every access token issued before the closure is refused, and it is audited with the previous and new status.
6. The endpoint is throttled per address and per IP, because it is the only unauthenticated flow in the system that can change an account's state.

## 11. Group 6: Administrator account management and governance

### UC-AA-17 Create an Administrator Account

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-17 |
| Group | 6, Administrator account management and governance |
| Goal | A Super Admin gives a named person administrative access, at the level that person needs. |
| Primary actor | Super Admin |
| Supporting actors | `accounts` module, audit log |
| Preconditions | The actor is authenticated, `role = 'ADMIN'`, `is_staff = true`, `is_superuser = true`, and the account is Active. |
| Trigger | The Super Admin submits the new administrator form. |
| Related decisions | D-20, D-21, D-22, D-37, D-51 |
| Related requirements | R9 (administrator accounts are created by authorised administrators), AD-05, `authentication-authorization.md` section 11 |
| Related non functional requirements | NFR-AA-07, NFR-AA-08, NFR-AA-09 |
| API operations | `GET /api/v1/admin/accounts/` (API-076) and `POST /api/v1/admin/accounts/` (API-077) |
| Security constraints | `IsSuperAdmin` on the endpoint. No serializer accepts `role`, `is_staff` or `is_superuser` as input; the service writes them. A normal Admin calling this endpoint receives 403, and a test asserts it. |

**Main success scenario**

1. The Super Admin submits an email address, a first name, a last name, an optional phone number and a password, and states whether the new account is a Super Admin.
2. The system confirms the acting account is a Super Admin.
3. The system validates the request as in UC-AA-01 step 2, and additionally checks that the email and the phone are not already used.
4. In one transaction the system creates the `account` with `role = 'ADMIN'`, `is_staff = true`, `is_superuser` as requested, and `status = 'ACTIVE'`. No `customer_profile` is created, because an administrator is not a customer.
5. The system writes an audit record naming the acting Super Admin, the new account, the level granted and the time.
6. The system returns 201 with the new account summary. The new administrator signs in through UC-AA-04.

**Alternative flows**

- **A1, the new account is an Admin and not a Super Admin.** `is_superuser = false`, and every Super Admin capability is unreachable for it, including this use case and UC-AA-18.
- **A2, the new administrator receives restricted permissions.** The Super Admin creates the account here and then applies custom permissions in UC-AA-18.
- **A3, the Super Admin issues a temporary password.** The account is created with a temporary password delivered out of band, and `account.password_changed_at` is left NULL (API-077). The first sign in succeeds and reports `must_change_password`, and every authenticated operation except the four the gate exempts is refused with `403 PASSWORD_CHANGE_REQUIRED` until the administrator sets a password of their own (A-16, `AQ-05`, section 5.7).

**Exception flows**

- **E1, the acting account is an Admin without `is_superuser`.** The request is refused with 403 before any field is validated.
- **E2, the email is already registered.** The request is refused with 409. A person with a customer account cannot be promoted into an administrator; a separate administrator account is created (AD-04, `database-schema.md` section 3.1).
- **E3, the request tries to set `role` directly, or to set `is_staff` on a customer account.** The field is not writable and the request has no effect on it.
- **E4, the password fails the policy.** The request is refused with 400. The policy applies to administrators exactly as it applies to customers.
- **E5, the transaction fails.** No account and no audit record exist.
- **E6, the audit write fails.** The creation rolls back. An administrator account that cannot be audited must not exist (D-37).

**Postconditions**

- On success: one Active `ADMIN` account with the requested elevation, no customer profile, and an audit record.
- On failure: no account exists.

**Business rules**

1. Only a Super Admin creates administrator accounts. This is the only code path in the project that writes `role = 'ADMIN'`, `is_staff` or `is_superuser` (`authentication-authorization.md` section 11 item 3).
2. Only an existing Super Admin can create another Super Admin (D-20, D-21).
3. An administrator has no `customer_profile`. The check constraints keep `role`, `is_staff` and `is_superuser` consistent with each other.
4. The creation is audited with the actor, the target, the level granted and the time.
5. An administrator account is never created by public registration, by a data import, or by a management command outside this service.

### UC-AA-18 Manage Administrator Permissions

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-18 |
| Group | 6, Administrator account management and governance |
| Goal | A Super Admin tunes what one administrator may do, narrowing the Admin baseline or widening it, without ever reaching a Super Admin capability. |
| Primary actor | Super Admin |
| Supporting actors | `accounts` module, permission catalogue, audit log |
| Preconditions | The actor is a Super Admin. The target account is an `ADMIN` with `is_staff = true`. |
| Trigger | The Super Admin opens an administrator's permissions and saves a change. |
| Related decisions | D-22, D-23, D-24, D-37, D-51 |
| Related requirements | AD-05, AD-08, `authentication-authorization.md` section 10.2 |
| Related non functional requirements | NFR-AA-07, NFR-AA-08, NFR-AA-09 |
| API operations | `GET /api/v1/admin/accounts/{id}/permissions/` (API-079) and `PUT /api/v1/admin/accounts/{id}/permissions/` (API-080), which replaces the whole custom set in one transaction |
| Security constraints | `IsSuperAdmin` only. The permission catalogue is a closed set defined in code; a Super Admin capability is not in it and therefore cannot be granted. **C-03 is resolved: `admin_permission` stores the grants and denials.** |

**Main success scenario**

1. The Super Admin opens the target administrator's permissions.
2. The system shows the Admin baseline for every permission in the catalogue, with the current effective setting: baseline, explicitly allowed, or explicitly denied.
3. The Super Admin changes one or more settings: a baseline permission may be denied, and a permission outside the baseline may be allowed.
4. The system validates every requested code against the closed catalogue and refuses any code that is not in it, including every Super Admin capability.
5. In one transaction the system writes the grants and denials, records the acting Super Admin and the time, and writes an audit record with the previous and new effective permission set.
6. The system returns the effective permission set. The change applies from the target administrator's next request, because permission is evaluated per request and never cached in a token.

**Alternative flows**

- **A1, the Super Admin restores the baseline.** Every grant and denial for that account is removed, and the administrator returns to the plain Admin baseline.
- **A2, the target is a Super Admin.** The use case is refused. A Super Admin's capabilities come from the flag, not from the catalogue, and there is nothing to tune (D-24).

**Exception flows**

- **E1, the request contains a Super Admin capability code.** The request is refused with 400. The code is not in the catalogue, so the refusal happens at validation and not at enforcement.
- **E2, the request denies a permission that a security control depends on.** A permission whose denial would bypass a security control or a business invariant is refused. The catalogue marks which codes are non-deniable, and the refusal is explicit rather than silent (D-24).
- **E3, the acting account is not a Super Admin.** The request is refused with 403.
- **E4, the target account is suspended.** The change is allowed and takes effect when the account is reinstated, because permissions are not the security boundary for a suspended account. Suspending or deactivating the administrator account itself is a separate operation and belongs to a Super Admin alone (A-17, Q-14).
- **E5, the transaction or the audit write fails.** Nothing changes.
- **E6, two Super Admins edit the same administrator at once.** The second write is refused with 409 by comparing the permission set it was based on, so a change is never applied on top of a set the actor did not see.

**Postconditions**

- On success: the target administrator's effective permission set is stored, audited, and in force from the next request.
- On failure: the effective set is unchanged.

**Business rules**

1. Administrator authorization is the role baseline plus the account's own custom permissions (D-22).
2. A custom permission can restrict a permission the Admin baseline normally grants, and can grant a permission the baseline does not (D-23). Both directions are required, so the stored model needs an explicit allow and an explicit deny, not grants alone.
3. A custom permission never grants a Super Admin capability. The catalogue excludes them, so this is enforced by construction and testable (D-24).
4. A custom permission never bypasses a security control or a business invariant. A denial cannot remove a control either.
5. Only a Super Admin manages administrator permissions.
6. Every change is audited with the previous and new effective set, because a permission change is the most sensitive administrative action in the system.
7. The change takes effect immediately. Nothing about it waits for a token to expire, because permission is read from the database on every request.

### UC-AA-19 Suspend or Reactivate an Administrator Account

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-19 |
| Group | 6, Administrator account management and governance |
| Goal | A Super Admin removes an administrator's access at once, and can restore it later, without losing the record of what that administrator did. |
| Primary actor | Super Admin |
| Supporting actors | `accounts` module, audit log |
| Preconditions | The actor is a Super Admin. The target is an administrator account. |
| Trigger | The Super Admin suspends or reinstates an administrator. |
| Related decisions | D-38, D-39, D-40, D-11, D-37 |
| Related requirements | `authentication-authorization.md` section 3.4; `api-architecture.md` section 9.9 |
| Related non functional requirements | NFR-AA-07, NFR-AA-09, NFR-AA-11 |
| API operations | `PATCH /api/v1/admin/accounts/{id}/` (API-078) with `status`, and `GET /api/v1/admin/accounts/` (API-076) to find the target |
| Security constraints | `IsSuperAdmin`. A Super Admin cannot suspend their own account, so the system always retains at least one usable Super Admin. The action is audited with a reason. |

**Main success scenario**

1. The Super Admin selects an administrator and chooses Suspend, and records a reason.
2. The system confirms the target is not the acting account.
3. In one transaction the system sets the target's `account.status` and revokes every live session of the target with reason `ACCOUNT_SUSPENDED`, which is the reason the approved architecture assigns to a suspension (`authentication-authorization.md` section 3.4).
4. The system raises the target account's token version, so its already issued access tokens stop being accepted (C-06 resolved).
5. The system writes an audit record with the actor, the target, the reason and the time.
6. From the target's next request, every protected endpoint refuses it. The refusal is immediate, because the permission class reads `account.status` from the account row.

**Alternative flows**

- **A1, the Super Admin reinstates the administrator.** `account.status = 'ACTIVE'` and the audit record is written. The account's previous permissions are intact, and its previous sessions are not restored, so the administrator signs in again (D-40).
- **A2, the administrator is suspended while a request is in flight.** The in-flight request may complete, because it was already authorized. Every request after it is refused. Sensitive operations re-validate session and account status and are refused even inside that window (D-11).

**Exception flows**

- **E1, the target is the acting Super Admin's own account.** The request is refused with 409, because a system with no active Super Admin has no one who can reinstate one.
- **E2, the target is the last active Super Admin.** The request is refused with 409, for the same reason.
- **E3, the target is already suspended.** Suspending again is refused with 409. Reinstating is the correct action.
- **E4, the acting account loses its Super Admin status mid request.** The permission check refuses with 403.
- **E5, the transaction or the audit write fails.** The account keeps its state and its sessions.

**Postconditions**

- On suspension: the account is inactive, every session is revoked with `ACCOUNT_SUSPENDED`, the token version is raised, the reason is audited, and the account's historical actions and audit records are untouched.
- On reinstatement: the account is active, its permissions are intact, it holds no session, and the change is audited.
- On failure: nothing changes.

**Business rules**

1. Suspending an administrator revokes every refresh session and rejects every protected request immediately (D-38).
2. A deactivated administrator account retains its historical actions and audit records. Nothing is deleted (D-39).
3. A Super Admin cannot suspend their own account, and the last active Super Admin cannot be suspended.
4. Reinstatement restores the account and its permissions, not its sessions (D-40).
5. The suspension reason is required and audited, because the reason is the only record of why an administrator lost access.
6. `ADMIN_REVOKED` is not used here. The approved contract has no operation that ends another administrator's sessions without changing the account status (API-078 changes `status`), so that reason has no producer in this release; it stays in the closed set for the operation that will need it (`traceability-matrix.md` section 6.4).

### UC-AA-20 Recover Administrator Access

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-20 |
| Group | 6, Administrator account management and governance |
| Goal | An administrator who cannot sign in regains access, either by proving control of their email address or with a Super Admin's help. |
| Primary actor | Admin (self service), Super Admin (assisted) |
| Supporting actors | `accounts` module, the mailer, audit log |
| Preconditions | The account exists and is Active. |
| Trigger | The administrator selects Forgot password, or asks a Super Admin for help. |
| Related decisions | D-41, D-42, D-30, D-37 |
| Related requirements | `authentication-authorization.md` sections 8.1 and 14 decision 6 |
| Related non functional requirements | NFR-AA-02, NFR-AA-09, NFR-AA-13 |
| API operations | `POST /api/v1/auth/password/reset/` (API-008) and `POST /api/v1/auth/password/reset/confirm/` (API-009) for the self-service path, and `POST /api/v1/auth/admin/{id}/password-reset/` (API-014) for the assisted one |
| Security constraints | A reset token is single use, short lived, purpose bound and stored only as a hash. Rate limited. An assisted reset sets no password: the Super Admin only triggers a token, and the administrator chooses the password (`AQ-07`). **C-08 is resolved: self-service reset is in scope for every actor, and the email path is a deployment dependency rather than a gap.** |

**Main success scenario, self service (A1 in the brief, in scope for every actor since v1.2)**

1. The administrator submits their email address.
2. The system responds with the same message whether or not the address exists, so the endpoint is not an account directory.
3. If the account exists, the system creates a single use `PASSWORD_RESET` token with a 15-minute expiry (`AQ-16`), storing only its hash, and sends it by email.
4. The administrator submits the token and a new password.
5. The system validates the token, validates the password against the policy, stores the new hash, marks the token used, revokes every session of the account with `PASSWORD_RESET` and raises the token version.
6. The administrator signs in with the new password.

**Main success scenario, Super Admin assisted (`POST /api/v1/auth/admin/{id}/password-reset/`, API-014)**

1. The administrator contacts a Super Admin out of band, because they cannot sign in.
2. The Super Admin opens the administrator's account and triggers a reset.
3. The system confirms the acting account is a Super Admin and that the target is an administrator. A suspended target is refused with `409 ACCOUNT_STATE_CONFLICT`, because restoring access to a suspended administrator is a reinstatement decision (UC-AA-19).
4. The system writes one `account_token` row with the purpose `PASSWORD_RESET`, `requested_by_id` set to the acting Super Admin and a 15-minute lifetime (`AQ-16`), and sends the link to the address on the account. No password is set and no session is revoked at this point.
5. The system writes an audit record naming the acting Super Admin, the target and the time, with the action `PASSWORD_RESET_BY_ADMIN`, and returns 202. The password never enters the record, because no password exists yet.
6. The administrator opens the link and chooses their own password, which runs the self-service steps 4 and 5: the token is consumed, the new hash is stored, every session of the account is revoked with `PASSWORD_RESET`, the token version is raised, and the completion is audited as `PASSWORD_RESET_COMPLETED` (`AQ-07`).
7. The administrator signs in with the password they chose. The Super Admin never sees the token and never sees or chooses the password.

**Alternative flows**

- **A1, the target is a Super Admin and no other Super Admin exists.** The assisted reset cannot be performed, because the only person who could perform it is the person locked out. This is the operational reason the system must always keep at least one usable Super Admin (UC-AA-19 E1 and E2).

**Exception flows**

- **E1, the reset token expired or was used.** The request is refused with 400 and the administrator requests a new one.
- **E2, the new password fails the policy.** The request is refused with 400. The token is not consumed, so the administrator may retry with a compliant password.
- **E3, the acting account is not a Super Admin.** The assisted reset is refused with 403.
- **E4, the target account is suspended.** The assisted reset is refused with 409, because restoring access to a suspended administrator is a reinstatement decision, not a password decision (UC-AA-19).
- **E5, email delivery is unavailable.** Neither path can complete, because the assisted reset also delivers its token by email (`AQ-07`). The fallback is a new administrator account with a temporary password (UC-AA-17), not one person setting another person's password, and the outage is reported as a deployment fault.
- **E6, the transaction or the audit write fails.** The password is unchanged and no session is revoked.

**Postconditions**

- On success: the target's password is new, every session of the target is revoked, the token version is raised, and an audit record exists for the assisted path.
- On failure: the password and every session are unchanged.

**Business rules**

1. A password reset revokes every session of the account and raises the token version, exactly as a password change does, and it records the reason `PASSWORD_RESET` so the two events stay distinguishable in the trail (D-30, `authentication-authorization.md` section 3.4).
2. An assisted reset is a Super Admin action and is audited with the actor, the target and the time. The password itself never enters the audit record.
3. A reset never reveals whether an address is registered.
4. Both paths exist since v1.2, and both deliver a token by email, which the approved architecture carries as a deployment dependency (C-08 resolved, A-06). The owner decided that self-service reset is in scope for every actor, not administrators only.
5. A reset does not change the account's role, permissions or approval status.
6. Nobody sets another person's password. A Super Admin initiates a reset for an administrator, and the administrator chooses the password through the emailed link; the Super Admin never sees the token or the password (`AQ-07`).

### UC-AA-21 Review the Administrative Audit Trail

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-21 |
| Group | 6, Administrator account management and governance |
| Goal | A Super Admin can answer what an administrator did, to what, and when, from the system itself rather than from memory. |
| Primary actor | Super Admin |
| Supporting actors | audit log, `accounts` module |
| Preconditions | The actor is a Super Admin. Audit records exist. |
| Trigger | The Super Admin opens the audit view, usually after a complaint or an incident. |
| Related decisions | D-37, D-24 |
| Related requirements | AD-28, `authentication-authorization.md` section 8.7 |
| Related non functional requirements | NFR-AA-08, NFR-AA-09, NFR-AA-14 |
| API operations | `GET /api/v1/admin/audit-log/` (API-081), gated by `IsAdmin` plus `audit.read` |
| Security constraints | `IsSuperAdmin`. The trail is read only from the API: no endpoint updates or deletes an audit record. Records contain identifiers and values, never a password, a token or a card value. **C-02 is resolved: `audit_log` stores it, append only.** |

**Main success scenario**

1. The Super Admin opens the audit view and filters by actor, action type, target entity, target identifier or a date range.
2. The system returns the matching records, newest first, with the actor, the action, the target, the time, the outcome, the reason and the previous and new values.
3. The Super Admin opens one record to see the full change.
4. The system returns the record with its before and after values.

**Alternative flows**

- **A1, the Super Admin reviews one administrator's history.** The filter is the actor. The result answers what that account did, including actions taken before a suspension.
- **A2, the Super Admin reviews one customer's treatment.** The filter is the target entity and identifier. The result answers who approved, rejected, suspended or changed that customer.

**Exception flows**

- **E1, the actor is an Admin without `is_superuser` and without the delegated `audit.read`.** The request is refused with 403. An administrator reads the trail only when a Super Admin has granted `audit.read`, and every read is itself audited (`A-18`); without that grant the refusal stands, because the trail records what administrators do.
- **E2, the requested range is too large.** The request is refused with 400 and a narrower range is asked for, so the query stays inside the performance envelope.
- **E3, no records match.** The response is an empty list, not an error, and the interface distinguishes an empty result from a failed request (`api-architecture.md` section 12.6 item 6).

**Postconditions**

- On success: no state changes. The use case is read only.
- On failure: no state changes.

**Business rules**

1. Every administrator action is recorded, not only the sensitive ones (D-37).
2. A record captures the administrator, the action, the target entity and identifier, the time, the previous and new values, the outcome, and a reason or note where one was given (D-37).
3. No password, raw token or other secret is ever written to a record.
4. Records are append only. The API exposes no update and no delete.
5. The trail is read by a Super Admin, and by an administrator to whom a Super Admin has delegated `audit.read`. Delegation never reaches a Super Admin capability, the current session and the current permission are checked on every read, and every read is itself audited (`A-18`).

## 12. Group 7: Guest public access

### UC-AA-22 Browse the Public Catalog as a Guest

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-22 |
| Group | 7, Guest public access |
| Goal | A visitor evaluates the catalog before deciding whether to register, without disclosing commercial information. |
| Primary actor | Guest |
| Supporting actors | `products`, `localization`, `inventory` modules (read only) |
| Preconditions | None. No account and no session are required. |
| Trigger | The visitor opens the storefront, a category or a product page. |
| Related decisions | D-46, D-47, D-52 |
| Related requirements | R11 (guests see no prices or stock), A32; `authentication-authorization.md` section 12 |
| Related non functional requirements | NFR-AA-12, NFR-AA-15 |
| API operations | `GET /api/v1/languages/` (API-026), `GET /api/v1/categories/` (API-027), `GET /api/v1/categories/{id}/` (API-028), `GET /api/v1/products/` (API-031) and `GET /api/v1/products/{sku}/` (API-032), all with `AllowAny` |
| Security constraints | The public product serializer omits `price` and the stock quantity. The values are absent from the payload, not hidden in the interface, so a guest cannot read them from the network response. |

**Main success scenario**

1. The visitor opens the storefront. No request carries a credential.
2. The system returns the active categories with their translated names and descriptions in the requested language, falling back to the default language when a translation is missing.
3. The visitor opens a category and the system returns the active products in it with their names, descriptions, primary image and general availability.
4. General availability is one of two values: In Stock when the available quantity, on hand minus reserved, is greater than zero, and Out of Stock otherwise. No number is returned (Q-10c, answered).
5. The visitor opens a product and the system returns the full description, every image in display order, and the same availability value.
6. The visitor may switch language. The interface and the payload follow, and the response reports the language actually used.

**Alternative flows**

- **A1, the visitor wants prices.** Prices require an account. The product page offers sign in or registration, and the price appears only after sign in (D-47).
- **A2, the visitor adds a product to a cart.** The guest cart is browser side. The flow continues in UC-AA-23.
- **A3, the visitor searches.** Search runs over the translation tables with the trigram indexes, and a term shorter than three characters is refused rather than scanned (`key-workflows.md` section 3.4).

**Exception flows**

- **E1, the product is inactive.** It does not appear in a listing and its detail endpoint returns 404. A deactivated product is not a hidden product; it is absent.
- **E2, the requested language does not exist.** The system falls back to the default language and reports it in `Content-Language`.
- **E3, a translation is missing for the requested language.** The fallback chain applies: requested language, then the default from `store_setting.default_language_code`, then any available row.
- **E4, a guest calls a customer endpoint.** The request is refused with 401 and `AUTHENTICATION_REQUIRED`, because no credential was presented, and the client uses that code as its signal to offer sign in. It is not 404, because the endpoint exists and the caller is the problem (`api-error-handling.md` section 4).

**Postconditions**

- On success: nothing is written. No visitor row, no session, no anonymous cart, and no audit trail, because there is nothing to record (A32).
- On failure: nothing is written.

**Business rules**

1. A guest may read categories, product names, descriptions, images and the language list (D-46).
2. A guest may see general availability only, as In Stock or Out of Stock. Exact quantities are never returned (D-47, R11).
3. A guest never sees a price. The omission is in the serializer, so the value never leaves the server (R11).
4. Guest browsing writes nothing to the database. There is no visitor table, and the `session` table holds authenticated sign-ins only (A32).
5. Guest is an authorization context, not an account and not a role (D-52).

### UC-AA-23 Manage the Guest Cart

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-23 |
| Group | 7, Guest public access |
| Goal | A visitor collects products while deciding, without creating an account. |
| Primary actor | Guest |
| Supporting actors | React client, browser storage |
| Preconditions | The visitor has not signed in. |
| Trigger | The visitor adds a product to the cart, or changes a quantity. |
| Related decisions | D-48, D-47, D-50 |
| Related requirements | A32, O3 (answered 9 December 2026); `key-workflows.md` section 3.3 |
| Related non functional requirements | NFR-AA-12, NFR-AA-15 |
| API operations | None. The guest cart is browser side and has no endpoint (`api-architecture.md` section 4). The four cart operations, `GET /api/v1/cart/` (API-042) and `POST`, `PATCH` and `DELETE` on `/api/v1/cart/items/` (API-043 to API-045), act on the stored cart of a signed-in customer, which the guest cart reaches only after sign in, through UC-AA-24. |
| Security constraints | The cart holds product identifiers and quantities only. It carries no price, no stock figure and no customer reference, and the server never trusts it. |

**Main success scenario**

1. The visitor adds a product to the cart.
2. The client writes the product identifier and the quantity to `localStorage`, merging with an existing line for the same product rather than duplicating it.
3. The client shows the cart with the product names and images it already has, and without a price.
4. The visitor changes a quantity or removes a line, and the client updates the stored list.

**Alternative flows**

- **A1, the visitor proceeds to checkout.** Checkout requires an account. The client routes to sign in or registration, and after success the cart is merged through UC-AA-24 (D-48).
- **A2, the visitor submits an RFQ.** Guest RFQ submission is forbidden. Registration or sign in is required first.
- **A3, the visitor clears the browser.** The guest cart is lost, because it exists only in the browser. This is accepted: a cart is a convenience, not a record (`authentication-authorization.md` section 12.4).

**Exception flows**

- **E1, the stored list is malformed.** The client discards it and starts an empty cart, rather than failing the page.
- **E2, a stored product no longer exists or is inactive.** The client removes or marks the line at the next merge, because only the server can decide that (UC-AA-24 step 2).
- **E3, the visitor opens a second tab.** Both tabs read the same storage. The client reconciles on the storage event so one tab does not overwrite the other's additions.

**Postconditions**

- On success: the browser holds a list of product identifiers and quantities. Nothing is written on the server.
- On failure: the stored list is unchanged, or is discarded if it was unreadable.

**Business rules**

1. A guest cart is browser side only. There is no anonymous cart row and no session (A32, D-48).
2. It holds product identifiers and quantities and nothing else. A price or a stock figure in it is never trusted.
3. Guest checkout and guest RFQ submission are forbidden. An account is required before either (D-48).
4. A guest cart is not a reservation. Nothing is held, and stock is not affected.

### UC-AA-24 Merge the Guest Cart at Sign-In

| Field | Value |
| --- | --- |
| Use case ID | UC-AA-24 |
| Group | 7, Guest public access |
| Goal | A visitor who signs in or registers keeps the products they collected, with the server deciding what can actually be bought. |
| Primary actor | Customer |
| Supporting actors | `cart` module, `products` module, `inventory` module, React client |
| Preconditions | The visitor has just signed in through UC-AA-04 or registered through UC-AA-01 or UC-AA-02, and the browser holds a guest cart. |
| Trigger | The client submits the guest cart once, immediately after a successful sign in or registration. |
| Related decisions | D-49, D-50, D-27 |
| Related requirements | O3 (answered 9 December 2026); `key-workflows.md` section 3.3; `backend-modules.md` section 8 (`cart.merge_guest_cart`) |
| Related non functional requirements | NFR-AA-11, NFR-AA-12 |
| API operations | `POST /api/v1/cart/merge/` (API-046), which returns the merged cart and every line that could not be merged (`key-workflows.md` section 3.3) |
| Security constraints | Bearer authenticated. The merge operates on the acting customer's own cart. The submitted list is data, never a price and never a stock claim. |

**Main success scenario**

1. The client submits the guest cart as a list of product identifiers and quantities.
2. In one transaction the system locks the customer's cart and its lines.
3. For each submitted line the system re-reads the product and its availability.
4. A line whose product is inactive or has no available quantity is dropped and reported back by SKU.
5. A line whose product is already in the cart has its quantity added. A line whose product is not in the cart becomes a new cart line.
6. Each resulting quantity is capped at the available quantity, and the line is priced at the current catalog price.
7. The transaction commits and the system returns the merged cart with current prices and a list of the lines that could not be merged and why.
8. The client clears its `localStorage` cart.

**Alternative flows**

- **A1, the customer already had a stored cart.** The guest lines are added to it. A product present in both becomes one line with the summed quantity, capped at availability (D-50).
- **A2, the guest cart is empty.** The merge is a no-op and the stored cart is returned unchanged.
- **A3, the merge is repeated.** A repeated merge with an already cleared browser cart changes nothing, so the operation is idempotent in effect.
- **A4, a line is capped.** The response says so explicitly, so the customer is not silently given less than they asked for.

**Exception flows**

- **E1, a product identifier no longer exists.** The line is dropped and reported, and the rest of the merge proceeds. One bad line does not fail the whole cart.
- **E2, the available quantity is zero for every line.** The merge completes and the response reports every line as dropped. The customer sees an empty cart and the reasons.
- **E3, the quantity exceeds availability.** The line is capped, not rejected, and the response reports the cap.
- **E4, the transaction fails.** No cart line changes and the browser keeps its guest cart, so the customer can retry.
- **E5, the customer's cart was cleared by a concurrent checkout.** The cart lock serialises the two operations. Whichever runs second sees a consistent cart, and the merge does not resurrect lines that were checked out.

**Postconditions**

- On success: the customer's cart holds the merged lines at current prices, capped at availability, the browser cart is cleared, and the response reports every line that could not be merged.
- On failure: the cart is unchanged and the browser cart is preserved.

**Business rules**

1. The guest cart is merged into the customer's cart after a successful sign in or registration (D-49).
2. Not every line can be merged unchanged. Duplicates are summed, quantities are capped at availability, inactive products are dropped, and every dropped or capped line is reported (D-50).
3. The server decides everything about the merged line: price, availability and quantity cap. The submitted list carries identifiers and quantities only.
4. The merge is one request and one transaction.
5. The browser cart is cleared only after a successful merge.


## 13. Non functional requirements referenced by this specification

The requirements baseline is now committed as `docs/project-management/toolhub-requirements-v2.md` (conflict C-09, closed by A-20), but it carries no requirement identifiers: it numbers its business rules and its sections, nothing more. The identifiers below are therefore **proposed by this package** so that the use cases can reference something stable, and they stay marked proposed because the baseline supplies no identifier to adopt and this package does not invent one. Each one is grounded in a control that already exists in the approved architecture, and the source column says where.

| ID | Requirement | Proposed measure | Source |
| --- | --- | --- | --- |
| NFR-AA-01 | Every credential travels over HTTPS only. The refresh cookie is `Secure` in production, and HTTP is redirected. | No authentication endpoint is reachable over plain HTTP in production; the cookie carries the `Secure` attribute | `authentication-authorization.md` sections 7.2 and 7.3 |
| NFR-AA-02 | A password is stored only as a salted hash, and no password, raw token or other secret is written to a log, an error message, an audit record or an API response | Grep-level test over logs and audit rows for secret-shaped values; no response body contains a refresh token | `authentication-authorization.md` sections 4 and 8.1 |
| NFR-AA-03 | A password meets the policy: minimum length, not a common password, not entirely numeric, not similar to the account's own data | Every registration, change and reset runs the validators; a test submits a weak password to each and expects 400 | `authentication-authorization.md` section 8.1 |
| NFR-AA-04 | Every error is machine readable and human readable in both languages: a stable code, a message, and details | Every documented failure path has a code from the error table, and the interface renders it in Arabic and English | AD-18, `api-architecture.md` sections 6 and 12.4 |
| NFR-AA-05 | The cookie bearing endpoints resist cross site request forgery through four independent checks | A cross site form post, a request with no Origin and a request with no custom header are all refused with 403 | `authentication-authorization.md` section 5.2 |
| NFR-AA-06 | Injected script cannot run in the application origin | No `dangerouslySetInnerHTML`; a CSP with `default-src 'self'` and no `unsafe-inline`; no third party script tags | `authentication-authorization.md` section 6 |
| NFR-AA-07 | Authorization is enforced on the server on every protected request, from the database, never from the token | Each administrative and customer endpoint has a permission class test; a second customer receives 404 on every customer document | AD-08, `authentication-authorization.md` section 10.5 |
| NFR-AA-08 | Every administrator action is recorded with the actor, the action, the target, the time, the previous and new values, the outcome and a reason | A test per audited action asserts one record; no audited action commits without its record | D-37, AD-28 |
| NFR-AA-09 | Authentication and destructive endpoints are rate limited, and the limit is counted in shared storage | The limits in section 5.5 hold across two application processes | `authentication-authorization.md` section 8.2 |
| NFR-AA-10 | Authentication endpoints stay fast: one indexed lookup per refresh and no scan | Proposed target: sign in, refresh and sign out each answer within 400 ms at the 95th percentile under nominal load, measured in the implementation phase | `database-schema.md` section 5.1 (`uq_refresh_token_hash`) |
| NFR-AA-11 | Concurrent operations cannot produce a duplicate or conflicting effect | One refresh in flight per client; the cart merge and the rotation each run in one transaction with a row lock | `key-workflows.md` sections 3.3 and 8.2, section 5.4 |
| NFR-AA-12 | Collected device and personal metadata is minimised to what session security and the business need require | The session list shows a user agent derived description and an address, and nothing that tracks the person beyond the session | `authentication-authorization.md` section 13 |
| NFR-AA-13 | A verification or reset token is single use, short lived and stored only as a hash | A used or expired token is refused; the stored value is a hash and not the token | `authentication-authorization.md` section 8.1, A37 |
| NFR-AA-14 | Historical records are retained. Accounts and products are deactivated, never deleted, once they own history | No delete path exists for an account with an order; closure sets `account.status = 'DEACTIVATED'` | A24, A41, D-36 |
| NFR-AA-15 | A public payload contains no price and no stock quantity, because the value is absent rather than hidden | A test asserts the fields are absent from every guest response, not merely empty | R11, `authentication-authorization.md` section 12.3 |

## 14. Coverage and validation

### 14.1 Coverage by group

| Group | Use cases | Count | Notes |
| --- | --- | --- | --- |
| 1 Registration and account management | UC-AA-01, UC-AA-02, UC-AA-03 | 3 | Registration is split by customer type because the outcomes differ in a way that matters (immediate activity against a pending approval), and the review is a separate goal with a different actor |
| 2 Login and logout | UC-AA-04, UC-AA-05, UC-AA-06 | 3 | Sign out of one device and sign out of every device are separate goals with different blast radius |
| 3 Token lifecycle and session management | UC-AA-07, UC-AA-08, UC-AA-09 | 3 | Refresh is one use case because the proactive and reactive triggers reach the same goal. Viewing and revoking sessions are separate goals |
| 4 Role based authorization | none | 0 | Cross-cutting constraint, specified in section 9 and in `permission-matrix.md`. A use case no actor initiates would be an artificial use case |
| 5 Customer profile management | UC-AA-10 to UC-AA-16, UC-AA-25 | 8 | Profile, addresses, password, email, business information, upgrade, closure and self-reactivation are eight distinct goals with distinct rules |
| 6 Administrator governance | UC-AA-17 to UC-AA-21 | 5 | Creation, permissions, suspension, recovery and audit review. The concurrent operation invariant is a constraint (section 5.4), not a goal |
| 7 Guest public access | UC-AA-22, UC-AA-23, UC-AA-24 | 3 | Browsing, the guest cart, and the merge at sign in, which is the only part of guest behaviour with a server side transaction |
| **Total** | | **25** | |

### 14.2 Use cases deliberately not created

| Candidate | Why it is not a separate use case | Where it lives instead |
| --- | --- | --- |
| Authorize a request | Not a goal any actor pursues. Including it in all twenty five use cases would be a cross-cutting concern modelled as a use case | Section 9, `permission-matrix.md` |
| Validate a password | A step inside registration, change and reset | UC-AA-01, UC-AA-12, UC-AA-20 |
| Detect refresh token reuse | An exception flow of the refresh goal, not a goal of its own | UC-AA-07 E2 |
| Revoke a session | A step inside sign out, suspension, password change and reuse detection | UC-AA-05, UC-AA-06, UC-AA-09, UC-AA-12, UC-AA-19 |
| Confirm an order, respond to a quotation | Orders and Quotations domain, out of scope for this phase | Section 5.4 states the invariant and cites `database-schema.md` sections 4.2 and 4.5 |
| Browse the catalog as a customer | The catalog domain. The Accounts difference is only that a price is now present | `permission-matrix.md` |
| Write an audit record | A step in every audited use case, not a goal | Section 5.3 |
| Rate limit a request | A control, not a goal | Section 5.5 |

### 14.3 Validation performed on this specification

| # | Check | Result |
| --- | --- | --- |
| 1 | Every use case carries all thirteen required fields: identifier, name, goal, primary actor, supporting actors, preconditions, trigger, main success scenario, alternative flows, exception flows, postconditions, business rules, and the related requirement, non functional requirement and API fields | Passed. Every use case has the same fact table, a numbered main flow, at least one alternative flow and at least one exception flow |
| 2 | Every use case identifier is unique and appears in the catalogue, the diagrams and the traceability matrix | Passed. 25 identifiers, `UC-AA-01` to `UC-AA-25`, used identically in the catalogue, the diagrams, the traceability matrix and the permission matrix |
| 3 | Every decision referenced by a use case exists in the decision register | Passed. `D-01` to `D-60`, each with a source and a status |
| 4 | Every conflict referenced by a use case exists in the register, and every resolved one says so | Passed. `C-01` to `C-11`; C-01 to C-11 are resolved by the owner's answers of 9 December 2026 |
| 5 | Every question referenced by a use case exists in the register | Passed. `Q-07`, `Q-09`, `Q-10`, `Q-11`, `Q-12`, `Q-13`, `Q-14`; all fifteen questions are answered |
| 6 | Every non functional requirement referenced by a use case is defined in section 13 | Passed. `NFR-AA-01` to `NFR-AA-15` |
| 7 | Every database claim names a real table, column or constraint of v1.2 | Passed. Each was checked against `database-schema.md`: `account`, `customer_profile`, `address`, `cart`, `refresh_token`, `language`, `quotation`, `sales_order`, and the named constraints `ck_account_role`, `ck_account_role_staff`, `ck_account_superuser_staff`, `ck_customer_profile_company_fields`, `ck_customer_profile_contact_reachable`, `ck_refresh_token_revoked_reason`, `uq_account_email`, `uq_account_phone`, `uq_address_default_per_customer`, `uq_refresh_token_hash`, `ix_refresh_token_session` |
| 8 | Every API operation named by a use case exists in the approved contract, with its `API-nn` identifier | Passed. Every operation is named by identifier and path from `api-contract-specification.md` v1.1.1: API-001 to API-032, API-042 to API-046, API-070 to API-081. The one flow with no operation, a legal company information change, is labelled deferred with its reason (`AQ-06`) |
| 9 | No use case specifies application code, a migration, a SQL statement or an interface design | Passed. Section 8 of the phase brief is respected throughout |
| 10 | Business approval status is never described as a role | Passed. Stated once in section 2.3 and applied in UC-AA-02, UC-AA-03, UC-AA-14 and UC-AA-15 |
| 11 | Guest appears as an actor and never as a stored role | Passed. Section 2.2, UC-AA-22, UC-AA-23, and the diagrams |
| 12 | Every use case that changes state states what must not have changed on failure | Passed. Every failure postcondition is written as a negative |
| 13 | No business policy has been invented to fill a gap | Passed. Every policy in this document traces to an approved decision, an owner answer or a contract decision, and every deferred mechanism names the decision that defers it |
| 14 | The document agrees with the approved API contract and architecture v1.3.1 on session behaviour, revocation reasons, error codes and endpoints | Passed. The independent review of 10 December 2026 found and corrected the places where it did not; the register's section 7 lists each one |

**Document status: Approved. Package status: Approved by the project owner on 10 December 2026.**
