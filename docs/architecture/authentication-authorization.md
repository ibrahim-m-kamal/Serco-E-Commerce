# ToolHub System Architecture: Authentication and Authorization

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `authentication-authorization.md` |
| Package | System Architecture Design Package v1.3.1 |
| Version | 1.3.1 |
| Status | **Approved** by the project owner on 10 December 2026 (the authentication mechanism itself was approved on 9 December 2026) |
| Date | 9 December 2026, corrected and approved 10 December 2026 |
| Decision | AD-07, AD-25 in `architecture-decisions.md` |
| Scope | Approved mechanism, its lifecycle and failure paths, the authorization model, and the security controls it depends on. No authentication is configured in code in this phase. |

> **The mechanism is decided.** The project owner approved hybrid JWT authentication on 9 December 2026: a short-lived access token held in JavaScript memory and sent as a Bearer token, and a refresh token in a `Secure`, `HttpOnly` cookie, rotated on every use, single use, with reuse detection and session revocation. The project owner's later answers of the same day added the session entity, three account states, a token version, an audit trail, per-administrator permissions, emailed password reset for every actor and business approval on the customer profile; all of them are recorded in sections 3, 7, 8.7, 10.2a and 14. Django session authentication is no longer the recommendation; it is documented in section 9 as the alternative and as the reason the approved design carries the costs it carries. Nothing in this document is implemented in this phase.

## 1. What authentication has to do here

The constraints come from the project, not from a preference for one library.

| Constraint | Consequence |
| --- | --- |
| The only clients are two React areas in one build, running in a browser | There is no mobile app and no third-party API consumer, so the usual argument for JWT (many clients, no shared cookie jar) is not the reason for it here |
| The backend is one Django deployment with one PostgreSQL database | Server-side state is cheap, so a refresh-token table costs one table and two indexed reads |
| Deployment is one origin: the built React files and the API behind the same reverse proxy | The refresh cookie is first-party, so `SameSite=Lax` works and no `SameSite=None` is needed |
| Both a public storefront and an administrative dashboard use the same API | Every request must resolve to an account, and the account's role decides what it may do |
| An administrator can be deactivated at any moment | The access token must be short-lived, and the role must be read from the database rather than trusted from the token |
| Guests browse without an account | Most catalog reads work with no credentials at all |
| A stolen credential must not stay useful | Refresh tokens rotate on every use, and a replay ends that device's session |
| The project is academic and reviewed | Every mechanism here has to be explainable, and its failure paths have to be written down, not discovered in a demo |

## 2. The approved mechanism: a token pair

| Property | Access token | Refresh token |
| --- | --- | --- |
| Format | A signed JWT (HS256, server secret from the environment) | An opaque random string, 256 bits from a cryptographic source |
| Where the browser keeps it | JavaScript memory, in the React application's state. Never `localStorage`, never `sessionStorage`, never a cookie | A `Secure`, `HttpOnly`, `SameSite=Lax` cookie, scoped to the refresh and sign-out paths |
| Lifetime | 15 minutes | 7 days |
| What it carries | The account id, the session identifier (`sid`), the token version, issue and expiry times. No role, no email, no name | Nothing readable. Its meaning is entirely the row it hashes to |
| Server-side storage | None. It is verified by signature and expiry | One `session` row per device plus one `refresh_token` row per issued token, holding the SHA-256 hash, the expiry and the revocation state |
| How it is sent | `Authorization: Bearer <token>` on API requests | Automatically by the browser, only to the refresh and sign-out endpoints |
| Revocation | Revocable through its session: every request checks the `sid` claim against the `session` row (section 17), so revoking a session stops its access tokens at once, even before they expire. The account's token version invalidates every access token of that account at once | Revocable individually and by session, at any moment |
| What a database leak exposes | Nothing, because no access token is stored | Hashes only, which cannot be replayed |

**Why the access token carries no role.** A role inside the token is a claim that stays true until the token expires, so a demoted administrator would keep administrator rights for up to 15 minutes. The permission classes in section 10 read `role`, `is_staff` and `is_superuser` from the `account` row on every request. That costs one primary-key read, and it means AD-08's rule (authorization is enforced in the API) holds without an exception.

**Why the access token carries a session identifier.** The `sid` claim is what makes a revocation immediate. Without it an access token would stay usable until it expired, and the only lever would be the account-wide token version, which signs every device out at once. With it, one device can be ended while the others keep working, and section 17 turns that into four checks on every authenticated request: the signature and `exp`, the account's status, the existence of the session, and whether that session still belongs to the account, is unrevoked and inside its idle and absolute deadlines. The claim is an identifier, not an authority: it grants nothing, and the permission classes still read the role from the row.

**Why the refresh token is opaque rather than a JWT.** A JWT refresh token invites the team to trust its claims instead of looking up its row, and the row is exactly what makes single use and reuse detection possible. An opaque random string cannot be used without a lookup, so the lookup cannot be forgotten.

**Why the refresh cookie is path-scoped.** The cookie is set with `Path=/api/v1/auth/`, so the browser sends it to the refresh and sign-out endpoints and to nothing else. A stolen request log from a catalog endpoint therefore contains no refresh token.

## 3. Sign in, refresh, sign out

### 3.1 Sign in

1. The client posts the email and password to `POST /api/v1/auth/login/`.
2. The service looks up the account by email, verifies the password with Django's hasher, and refuses if the account is inactive. A wrong email and a wrong password produce the same message and the same timing shape.
3. The service creates a session: one `session` row holding the start time, the idle deadline of one day, the absolute deadline of seven days and the device description, then one `refresh_token` row in that session holding the hash of a fresh random token, and an access token signed with the account id, the new session's identifier and the current token version.
4. The response body carries the access token and the account summary. The refresh token is set as a cookie and never appears in the body, so no script and no log sees it.
5. A failed sign-in writes one `audit_log` row with `action = 'SIGN_IN_FAILED'` and `outcome = 'FAILURE'`, carrying the account id when it exists, the address, the IP and the reason. The password is never logged and never enters the audit row.

### 3.2 Refresh

1. The browser calls `POST /api/v1/auth/refresh/`. The refresh cookie travels; the body is empty.
2. The server checks the request's `Origin` (or `Referer` when `Origin` is absent) against the allowed origin, and requires the custom `X-Requested-With: XMLHttpRequest` header that the Axios client always sends. Section 6 explains why both checks exist.
3. The server hashes the cookie value and looks up `refresh_token` by `token_hash`. An unknown hash is a 401 with no detail.
4. The token's `session` row is loaded with it. If the session is already revoked, the device is signed out and the request is refused with a 401.
5. If the token row is revoked while its session is still live, this is a reuse. The session is revoked with `REUSE_DETECTED` in one transaction, which revokes every token row of it, and the request is refused with a 401 that tells the client to sign in again. The account's other sessions are untouched.
6. If the token has expired, or the session's idle deadline has passed, or its absolute deadline has passed, the session is revoked with `EXPIRED`, `IDLE_TIMEOUT` or `ABSOLUTE_TIMEOUT` and the request is refused. The three are distinguished because the audit trail should say which deadline ended the device.
7. If the account is not `ACTIVE`, the session is revoked with `ACCOUNT_SUSPENDED` or `ACCOUNT_DEACTIVATED` and the request is refused.
8. Otherwise, in one transaction: insert the successor row in the same session, set the presented row to `revoked_reason = 'ROTATED'` with `replaced_by_id` pointing at the successor, set `last_used_at` and move `idle_expires_at` one day forward, and commit. The absolute deadline is not touched, so a device that refreshes all day still ends seven days after it signed in.
9. The response carries a new access token and sets the new refresh cookie. The old cookie value is now worthless.

The full transaction is written out in `database-schema.md` section 4.8, because the guarantees are database guarantees, not application conventions.

### 3.3 Sign out

1. The browser calls `POST /api/v1/auth/logout/` with the refresh cookie. The same origin and header checks as refresh apply.
2. The service revokes the presented token and its session with `LOGOUT`, in one transaction, which revokes every token row of that session. Other devices stay signed in.
3. The cookie is cleared with the same attributes it was set with.
4. The client discards the access token from memory. It would stop working within 15 minutes anyway, and immediately if the token version is raised.

### 3.4 Other events that end a session

| Event | What happens | Revocation reason |
| --- | --- | --- |
| Password change | Every session of the account is revoked and the token version is raised, so existing access tokens stop working too | `PASSWORD_CHANGED` |
| Password reset, including an assisted reset by a Super Admin | Every session is revoked and the token version is raised | `PASSWORD_RESET` |
| Email change confirmed | Every session is revoked and the token version is raised, because the address is the login identifier | `EMAIL_CHANGED` |
| Customer signs out on one device | That session ends | `LOGOUT` |
| Customer revokes one device from the session list | That session ends | `SESSION_REVOKED` |
| Customer signs out everywhere | Every live session of the account ends | `LOGOUT_ALL` |
| Account suspended by an administrator | Every live session is revoked; the next request fails | `ACCOUNT_SUSPENDED` |
| Account deactivated | Every live session is revoked; the next request fails | `ACCOUNT_DEACTIVATED` |
| Administrator forces a sign-out | Every session of that account is revoked | `ADMIN_REVOKED` |
| Refresh token replayed | That session is revoked, including its newest token | `REUSE_DETECTED` |
| Refresh token expired | The session is revoked and the request refused | `EXPIRED` |
| No refresh for a day | The session is revoked at the next attempt | `IDLE_TIMEOUT` |
| Seven days since sign-in | The session is revoked at the next attempt, however active it was | `ABSOLUTE_TIMEOUT` |

### 3.5 Closing an account, and coming back

Two customer actions change the account's own state, and both are designed here rather than left to the endpoint map, because each one touches sessions and tokens.

**Closing the account.** `POST /api/v1/me/close/` requires the current password. It is refused with `409 OBLIGATIONS_PENDING` while a `PENDING_REVIEW` order or an unpaid invoice exists, and the message names the document; the endpoint never cancels an order to make the closure succeed (`A-15`). On success the account moves to `DEACTIVATED`, every live session is revoked with `ACCOUNT_DEACTIVATED`, `token_version` is raised so every access token stops working, and the closure is audited as `ACCOUNT_DEACTIVATED`.

**Coming back.** `POST /api/v1/auth/reactivate/` is one endpoint with two calls, and it opens no session at either step (`AQ-04`). The first call carries the email, the password and `confirm = false`: the password is verified, the status is read, and only a `DEACTIVATED` account that the customer closed itself proceeds. A `SUSPENDED` account, or one an administrator closed, answers `403 REACTIVATION_NOT_PERMITTED`; a wrong password answers a generic `401 INVALID_CREDENTIALS` with no status disclosure. When it proceeds, the service writes one `account_token` row with the purpose `REACTIVATION`, valid for fifteen minutes like every other account token (`AQ-16`, `AQ-17`), and the mailer sends it to the address on the account after the transaction commits. No state changes on this call.

The second call carries the same fields plus the token and `confirm = true`. The token is validated for purpose, expiry and single use, then consumed conditionally inside the transaction that performs the change: `status = ACTIVE`, `token_version` raised, and one audit row `ACCOUNT_REACTIVATED_BY_CUSTOMER` with the previous and new status. A missing, expired, consumed or wrong-purpose token is `400 TOKEN_INVALID`, and no status changes on any failure. The customer signs in afterwards like anyone else, which is why the endpoint issues no session and sets no cookie.

The identity check is the password plus the emailed single-use token (`AQ-14`). It is the only flow in the system where an unauthenticated caller can change an account's state, so it is throttled per address and per IP (section 8.2) and it refuses an administrator caller outright, writing a `FAILURE` audit row when one tries.

## 4. Why rotation and reuse detection, and what they cost

Rotation turns a long-lived credential into a chain of single-use credentials. The cost is one extra row per refresh and one extra write per refresh. The benefit is that a stolen refresh token is usable at most once, and that the theft becomes visible.

**The detection rule.** A refresh token that is presented twice is either a stolen token or a client bug. Both are treated the same way: that session ends. This is deliberately harsh, because the alternative (accept the second use) means an attacker with a stolen token keeps a session indefinitely. The user's experience is one unexpected sign-in, which is the correct trade for a financial application.

**The race that is not a bug.** Two requests refreshing at the same moment with the same token is the reuse case, and the second one loses. The client avoids it with a single in-flight refresh, a queue of waiting requests and a lock shared across tabs (section 8.3), so in practice the second request never happens. If it does, the user signs in again. The project owner decided this explicitly: there is no backend grace window, because a grace window is a window for the attacker too. A refresh that fails ambiguously is treated as a session expiry rather than retried, and a rotated token is never reused by the client.

**What is not stored.** The raw refresh token is never stored, never logged and never returned in a body. Only its SHA-256 hash is stored. A leaked database dump cannot be replayed as a session.

## 5. CSRF and XSS are different problems

The two are often conflated, and the confusion leads to real bugs. They are separated here because the approved design has both kinds of endpoint.

- **CSRF** is a request the browser makes on the user's behalf, from another site, carrying the user's cookie automatically. It matters only where a credential travels automatically: cookies.
- **XSS** is script running in the application's own origin, usually from injected content. It matters everywhere, because script in the origin can do anything the user's page can do.

### 5.1 Which endpoints need which defence

| Endpoint group | Credential | CSRF token needed | Why |
| --- | --- | --- | --- |
| Everything authenticated with the access token (`/api/v1/orders/`, `/api/v1/cart/`, the dashboard) | `Authorization: Bearer` header | No | A header is not attached automatically by another site's page. A cross-site form post cannot set `Authorization`, so there is nothing to forge. |
| Refresh (`/api/v1/auth/refresh/`) | Refresh cookie | Yes, in the form of the checks in section 6 | The cookie is attached automatically, so another site could trigger a refresh. The response is not useful to an attacker, but the rotation side effect is, because it can end the victim's session. |
| Sign out (`/api/v1/auth/logout/`) | Refresh cookie | Yes, the same checks | A forced sign-out is a denial of service, and a state change from another origin is exactly what CSRF is. |
| Sign in and registration | None yet | Yes, the same origin and header checks | Without them, an attacker can silently sign a victim into an account the attacker controls (login CSRF), and the victim's later activity lands in the attacker's account. |

### 5.2 The defence for the cookie endpoints

Four independent checks, because each one alone has a gap:

1. **`SameSite=Lax` on the cookie.** A cross-site `POST` does not carry the cookie at all. This is the primary defence, and it is enforced by the browser.
2. **Origin check.** The server compares the request's `Origin` header, falling back to `Referer` when `Origin` is absent, against the one allowed production origin. A request from any other origin, or one that carries neither header, is refused with 403. This covers the browsers and the edge cases where `SameSite` is not applied as expected.
3. **A required custom header.** The refresh and sign-out endpoints require `X-Requested-With: XMLHttpRequest`. A cross-site form post cannot set a custom header without a CORS preflight, and the preflight is refused because the origin is not allowed.
4. **`CORS_ALLOWED_ORIGINS` with the exact production origin, and no wildcard.** `CORS_ALLOW_CREDENTIALS` is `True` only for that origin. A wildcard with credentials is refused by the browser anyway, and it would defeat checks 2 and 3.

The refresh endpoint is `POST` only. A `GET` that rotates a token is a CSRF hole by construction, because a cross-site `GET` carries cookies and needs no preflight.

### 5.3 What the client does

1. Keeps the access token in memory only, and attaches it with an Axios request interceptor.
2. On a 401 with the code `TOKEN_EXPIRED`, performs one refresh, replays the original request, and queues any other requests that arrive during the refresh so they do not each start their own.
3. On a 401 from the refresh itself, clears the state and routes to sign in. It does not retry the refresh, because a refused refresh means the session is gone. It holds one refresh in flight at a time and shares that lock across tabs through the browser's storage events, so two tabs cannot present the same token at once.
4. On a full page reload, calls refresh once at start-up to obtain an access token, since memory did not survive the reload.

## 6. XSS: what `HttpOnly` does and does not do

`HttpOnly` on the refresh cookie means JavaScript cannot read that cookie. It does not mean an XSS bug is harmless, and this document does not claim it is.

| Attack | Does the approved design stop it? |
| --- | --- |
| Script reads the refresh token and exfiltrates it for use elsewhere | Yes. The cookie is `HttpOnly`, so the value is not readable by script. |
| Script reads the access token from memory and exfiltrates it | No. The token is in JavaScript memory, which is where the application uses it. The limit is its 15-minute life and the fact that the account's token version can invalidate it. |
| Script acts as the user while the page is open: reads their orders, places an order, changes their address | No. Any script in the origin can do what the page can do. This is true of session authentication as well, and it is why output escaping and CSP matter more than the credential format. |
| Script calls the refresh endpoint from the page and keeps itself supplied with access tokens | Partly. The refresh succeeds, because the request comes from the correct origin with the cookie, so the attacker gains a session for as long as the tab is open. What it cannot do is take the refresh token away and use it from another machine. |
| A stolen refresh token replayed later | Yes, once. Rotation and reuse detection make the second use end that device's session. |

The consequences for the implementation are concrete:

1. **Escape by default.** React escapes interpolated values, and the rule is no `dangerouslySetInnerHTML` anywhere in the codebase. Product descriptions are plain text, not HTML, which the data model already assumes.
2. **A Content Security Policy.** `default-src 'self'` with no `unsafe-inline` for scripts. This is the control that turns an injected string into a blocked request rather than a running payload.
3. **No third-party script tags.** A supplier widget is script in the origin, and it is reviewed like first-party code or not added.
4. **Dependency review.** The frontend dependency tree is small on purpose; `npm audit` runs in CI and a high-severity advisory blocks a merge.
5. **A short access token life.** It limits what a captured token is worth, which is the one part of XSS damage the credential design can reduce.
6. **Server-side authorization on every request.** An XSS payload can only do what the victim's own permissions allow, because the permission classes and the object-scoped querysets decide, not the interface.

## 7. Configuration

### 7.1 Token settings

| Setting | Value | Reason |
| --- | --- | --- |
| `ACCESS_TOKEN_LIFETIME` | 15 minutes | Long enough to cover a working screen, short enough that a leaked token expires quickly |
| `REFRESH_TOKEN_LIFETIME` | 7 days, matching the session's absolute deadline | A week is a reasonable session for a storefront, and the session is revocable at any moment |
| `SESSION_IDLE_WINDOW` | 1 day | A device that has not refreshed in a day is signed out. The value is written into `session.idle_expires_at` on each refresh, so changing the setting cannot extend a session already in flight |
| `SESSION_ABSOLUTE_WINDOW` | 7 days from sign-in | Rotation never extends it. `ck_session_absolute_window` holds the row to it |
| `ACCOUNT_TOKEN_LIFETIME` | 15 minutes | One lifetime for every out-of-band account token: a password reset, an email change verification and a self-reactivation alike, with no per-purpose value. Short enough that a link left in an inbox is worthless by the time it is read, and `ck_account_token_short_lived` holds every token to the same 15-minute maximum in the database, so a caller cannot issue a longer one |
| `ROTATE_REFRESH_TOKENS` | `True`, implemented by this design's own service rather than a library default | Rotation is the point of the refresh table, and the service owns the session and rotation logic |
| `ALGORITHM` | HS256 with a secret from the environment | One deployment, one signing key. RS256 buys nothing without a second party verifying the tokens |
| `SIGNING_KEY` | `JWT_SIGNING_KEY` in the environment, never in the repository | A secret in Git is a secret that has leaked |
| Token version | `account.token_version`, raised on a password change, a password reset, an email change, a forced sign-out, a suspension and a deactivation | One write invalidates every access token of an account, without a per-request blacklist |
| Session identifier | `sid`, the identifier of the `session` row the access token was issued for. Validated on every authenticated request, so revoking a session stops the tokens already issued for it immediately rather than at their fifteen-minute expiry. |
| Account states | `account.status` in `ACTIVE`, `SUSPENDED`, `DEACTIVATED` | Only `ACTIVE` may sign in. A suspension and a closure are different events and are recorded differently |

### 7.2 Cookie settings

| Setting | Value | Reason |
| --- | --- | --- |
| `REFRESH_COOKIE_NAME` | `th_refresh` | Not the default name, so it is distinguishable from other applications on the same host |
| `HttpOnly` | `True` | Script must never read the refresh token |
| `Secure` | `True` in production, `False` over local HTTP | The cookie must not travel over plain HTTP in production |
| `SameSite` | `Lax` | Blocks cross-site subrequests while keeping ordinary navigation working |
| `Path` | `/api/v1/auth/` | The cookie is sent to the refresh and sign-out endpoints only |
| `Domain` | Not set | A host-only cookie cannot leak to a sibling subdomain |
| `Max-Age` | 7 days, matching the session's absolute deadline | The browser and the database agree on when the session ends |

### 7.3 Transport, headers and platform settings

| Setting | Value | Reason |
| --- | --- | --- |
| `SECURE_SSL_REDIRECT` | `True` in production | No credential over plain HTTP |
| `SECURE_HSTS_SECONDS` | A small value first, raised once the deployment is stable, with `includeSubDomains` only after that | Wrong HSTS is hard to undo |
| `SECURE_HSTS_PRELOAD` | Not set in v1.1 | Preload is a one-way door and this is an academic deployment |
| `SECURE_CONTENT_TYPE_NOSNIFF` | `True` | Stops a browser guessing a content type |
| `X_FRAME_OPTIONS` | `DENY` | No framing, so no clickjacking of the dashboard |
| `SECURE_REFERRER_POLICY` | `same-origin` | No document numbers leaking in a referrer |
| `SECURE_PROXY_SSL_HEADER` | `HTTP_X_FORWARDED_PROTO` | The reverse proxy terminates TLS, and Django has to know that |
| `CORS_ALLOWED_ORIGINS` | The exact production origin, plus the development origin in development | No wildcard, and no credentials for any other origin |
| `CSRF_TRUSTED_ORIGINS` | The same origins | Anything else may not post with a token minted for this site |

## 8. The security controls the mechanism depends on

Authentication is one control among several. These are the rest, and each one is a design decision rather than a library default to be discovered later.

### 8.1 Passwords

| Control | Decision |
| --- | --- |
| Hashing | Django's `PBKDF2-SHA256` by default, with Argon2 first if the team installs it. A salted, deliberately slow hash, never a fast digest, never a reversible form |
| Validators | Django's four default validators: minimum length, common password, numeric-only, similarity to the account's own data |
| Storage | The hash only. No plaintext anywhere, no password in a log, no password in an error message |
| Reset | A single-use `account_token`, valid for 15 minutes, delivered by email and invalidated on use. In scope for every actor as of v1.2, with an assisted reset available to a Super Admin |
| Change | Requires the current password, revokes every session and raises the token version |

### 8.2 Rate limiting

| Endpoint | Limit | Reason |
| --- | --- | --- |
| Sign in | 5 attempts per minute per IP and per email, then a lockout that grows | Password guessing is the cheapest attack on any login |
| Registration | 3 per hour per IP | Bulk account creation |
| Refresh | 30 per minute per account | A refresh loop is a bug, and a stolen token being retried is an attack |
| Password change | 5 per hour per account | Same reasoning as sign in |
| Password reset request | 3 per hour per address, 10 per hour per IP | Each request writes a token and sends a message |
| Self-reactivation | 5 per hour per address, 10 per hour per IP | It verifies a password without a session, so it is guessed at like sign in |
| Refund creation | 20 per hour per administrator | A refund is a money operation, and a runaway loop is expensive |
| Everything else | A generous per-account limit | Enough to stop a scraping loop, not enough to annoy a real user |

Limits are counted in a shared store, not in process memory, because the deployment may run more than one application process. The store is Django's database cache: the counters are rows in a table inside the same PostgreSQL database, written through the cache backend DRF's throttling classes already use. That gives one count across every application process without a cache server, a broker or a new business table, so it does not disturb the approved decision that the deployment runs one Django process group and one database (AD-23). The cache table is Django infrastructure created by `manage.py createcachetable`; it is not one of the approved 27 tables, no module reads it, and no workflow depends on its contents (AD-40). A refused request is a 429 with `Retry-After`.

### 8.3 Client behaviour

One in-flight refresh with a queue of waiting requests. A single retry per request, so a failing endpoint cannot become an infinite loop. No retry on a 4xx other than 401. A refused refresh clears the session state and routes to sign in.

### 8.4 Secrets

Every secret comes from the environment: `SECRET_KEY`, `JWT_SIGNING_KEY`, the database URL, the SMTP host, port, user and password, and the address the account mail is sent from. `.env` is in `.gitignore`, and `.env.example` carries a placeholder for every one of them, together with `DJANGO_ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS` and `CSRF_TRUSTED_ORIGINS`, which the transport section below requires. A secret that appears in the repository is treated as leaked and rotated, not deleted from the latest commit.

### 8.5 Uploads

Product images are the only uploads in the system.

| Rule | Reason |
| --- | --- |
| Extension and MIME type checked against an allowlist (`.jpg`, `.jpeg`, `.png`, `.webp`) | A file named `.jpg` that is not an image is the classic upload attack |
| Size limit, 5 MB | Bounded storage and bounded processing |
| Stored with a generated name, never the client's | A path in a filename is a path traversal |
| Stored outside the application's static tree, served through the web server with `Content-Disposition` and no script execution | An uploaded file must never be executable or same-origin script |
| Metadata re-encoded on save | Strips an embedded payload and any EXIF the store should not publish |
| Admin only | No customer uploads exist in this design |

### 8.6 Least privilege

| Layer | Rule |
| --- | --- |
| Database roles | The application connects with a role that has no `SUPERUSER`, no `CREATEDB` and no schema-modification rights. Migrations run under a separate role. |
| Application permissions | Two role values, a `CUSTOMER` scope and an `ADMIN` scope, and object-scoped querysets (section 10) |
| Administrator creation | One endpoint, superuser only, no serializer accepts a privilege field (section 11) |
| Deployment | The application process does not run as root, and the reverse proxy is the only process exposed |
| Tokens | The access token carries no permissions, so a forged claim cannot grant one; the database decides |

### 8.7 Audit logging

**What the trail holds.** Two classes of event, and the approved contract decides both. The first is every administrative action, which is what the audit decision of 9 December 2026 requires: who changed what, before and after, success or failure. The second is the security and document events the approved contract names as audited, which is a wider set than "administrative": sign in, failed sign in, sign out, refresh reuse, self-reactivation, self-closure, account status changes, order placement, confirmation, rejection, cancellation and delivery, payment recording, refunds, stock adjustments, settings changes, permission changes and every read of the trail itself. The action codes, their target types and their outcomes are listed once, in `docs/api/api-authentication-authorization.md` section 8, and that list is the register of record.

**The consequence, stated plainly.** Because customer sign-in rows are in the same table, an administrator holding `audit.read` can read a customer's sign-in time, IP address and user agent. That is a deliberate consequence of the approved contract, not an oversight: the trail is the record of security events as well as of administrative ones. Two rules follow and are part of the design. `audit.read` is absent from the Admin baseline, so the capability is granted deliberately and every grant is itself audited (section 10.2a). And the trail grows with customer traffic, not only with administrative work, so it has a retention rule: rows are kept for twelve months and pruned by a scheduled maintenance task under a separate database role, which is the owner's decision of 10 December 2026 (`architecture-overview.md` section 12, O15, AD-41). The application's role keeps `INSERT` and `SELECT` only, so no endpoint can delete a row.

| Event | Recorded |
| --- | --- |
| Sign in, failed sign in, sign out, refresh reuse | Account id when known, IP, user agent, outcome, time |
| Self-reactivation and self-closure | Account id, IP, user agent, the previous and new status, the outcome |
| Account deactivated or reactivated | Who did it, when, and why |
| Order confirmed, rejected, cancelled, delivered | Who did it, when, and the state change |
| Payment recorded | Who recorded it, the method, the amount, the reference |
| Refund requested, processed, completed, failed or rejected | The refund number, the amount, the requester, the processor, the reason, and the idempotency key |
| Stock adjusted | Who, the product, the delta, the reason |
| Settings changed | Which setting, the old and new value, who |

These events are rows in `audit_log`, one row per action, written in the same transaction as the change they record. A refused action is written after its transaction rolls back, with `outcome = 'FAILURE'`.

The table is append-only: the application's database role holds `INSERT` and `SELECT` on it and no `UPDATE` or `DELETE`, so an endpoint cannot rewrite history even if one were written to try. `ck_audit_log_no_secrets` rejects a value map that carries a credential key, so a password, a hash or a token cannot reach the trail by accident. `previous_values` and `new_values` hold only the fields that changed, and `target_label` keeps the row readable after the target is renamed or removed.

The action codes are defined in one module and listed in `docs/api/api-authentication-authorization.md` section 8, which is the one place they are written down; `database-schema.md` section 3.25 points there too, and no third list exists. The database checks the shape of the code rather than holding a closed list, because the set grows with each phase and a missing value would fail a real action at run time.

### 8.8 Headers and transport

`Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, and a `Content-Security-Policy` with `default-src 'self'`. HTTPS only in production, with HTTP redirected.

### 8.9 Dependencies

`pip-audit` for the backend and `npm audit` for the frontend, both run in CI. A high or critical advisory blocks a merge, and the fix is an upgrade or a documented exception with a date, not a silence. The dependency tree stays small because every added package is code with the application's privileges.

## 9. The alternative that was not chosen: Django session authentication

This section is kept because the comparison is part of the design record, and because a reviewer will ask why a browser-only application uses JWT.

**How it would work.** Sign in creates a `django_session` row and sets a `sessionid` cookie. `SessionAuthentication` loads the account on every request. Signing out deletes the row, which revokes the session immediately on every device that used it. Every unsafe request needs a CSRF token in a header.

| Criterion | Django session authentication | Hybrid JWT (approved) |
| --- | --- | --- |
| Credential in the browser | One `HttpOnly` session cookie | Access token in memory plus an `HttpOnly` refresh cookie |
| What a database leak exposes | Session keys, which are live credentials unless hashed and expired | Refresh token hashes only, which cannot be replayed |
| Immediate sign-out everywhere | One row deleted | Every session revoked, plus the token version raised |
| Role change takes effect | Immediately, because the account is loaded per request | Immediately, because the role is read from the account per request |
| Revocation of one device | Delete that session | Revoke that session; the account's other sessions keep working |
| Server-side storage | One session row per signed-in browser | One `session` row per signed-in browser plus one row per issued refresh token, so one per refresh |
| CSRF surface | Every unsafe request | Only the refresh, sign-out, sign-in and registration endpoints |
| Custom security code | Near zero | Rotation, reuse detection, session revocation, the client refresh queue, and the origin and header checks |
| Horizontal scaling | Shared database session store | Native |
| Mobile or third-party clients later | Awkward | Native |
| Debugging | Cookie and row are both inspectable | Token expiry bugs look like 401s unless the client logs the code |
| Fit for this project | Workable, simpler, fewer ways to be wrong | Chosen. More code, and the code is the interesting part of the review |

**What the team gives up by choosing JWT.** The session option revokes with one delete and needs almost no custom code. The approved design revokes by session, needs the rotation service, and needs the client's refresh queue. The two things it buys are a refresh token that cannot be replayed after a database leak and a credential model that a mobile client or a separate API consumer could use without being redesigned.

**When session authentication would be the better answer.** A single-origin browser application with no prospect of another client, and a team with no time to get rotation right. That was the earlier recommendation in version 1.0 of this document, and the owner chose the other path with that trade in view.

## 10. Authorization model

Authorization answers a different question from authentication: not who you are, but what this account may do. It is enforced in the API, on every request, from the database.

### 10.1 The four actors

| Actor | Representation in the database | What it means |
| --- | --- | --- |
| Guest | No row anywhere | Anonymous. Public reads only, plus a browser-side cart. |
| Customer | `account.role = 'CUSTOMER'` with one `customer_profile` | Own data, own documents, own cart. |
| Admin | `account.role = 'ADMIN'` and `is_staff = true` | The dashboard and the administrative operations, including refunds. |
| Super Admin | The above, plus `is_superuser = true` | The above, plus creating administrator accounts, changing what an administrator may do, and triggering a password reset for an administrator. |

Two role values only. Super Admin is a flag on an administrator, not a third role, which the approved database design fixes with two check constraints: `is_staff` is true exactly when the role is `ADMIN`, and `is_superuser` can only be true on a staff account.

A customer's business privileges are not a role and not a flag. They come from `customer_profile.approval_status`: only an `APPROVED` business profile may request a quotation, and a `PENDING_REVIEW` or `REJECTED` profile may not. Every other customer right is unchanged by approval, which is why approval is checked in the two permission classes that guard business actions rather than in the role.

### 10.2 Permission classes

| Class | Rule | Used by |
| --- | --- | --- |
| `AllowAny` | No token needed | Public catalog reads, languages, health check, sign in, registration, refresh |
| `IsCustomer` | Authenticated and `role = 'CUSTOMER'` with a profile | Cart, checkout, own orders, RFQs, own invoices, own refund status |
| `IsAdmin` | Authenticated, `role = 'ADMIN'`, `is_staff = true` | Every administrative endpoint, including refunds |
| `IsSuperAdmin` | `IsAdmin` and `is_superuser = true` | Creating and listing administrator accounts, changing an administrator's status, granting and denying capabilities, reactivating a suspended customer |
| `PasswordChangeRequired` | Authenticated, and `must_change_password` false, unless the view declares an exemption | Every authenticated endpoint except the four the contract exempts (section 10.2b) |
| Object scope | The queryset starts from `request.user.customer_profile` | Every customer-owned document |
| `HasAdminPermission` | `IsAdmin`, then the account's `admin_permission` rows are applied to the baseline: every `DENY` removes a capability, every `ALLOW` adds one | Administrative actions that are individually grantable, such as approving refunds, reviewing business applications or reading the audit trail |

### 10.2a The permission layer above the role

The role gives a baseline. `admin_permission` adjusts that baseline per administrator, and the resolution is fixed and always the same order:

1. Start from the baseline the `IsAdmin` class grants for the role.
2. Subtract every `DENY` row the administrator holds. A denial always wins over the baseline.
3. Add every `ALLOW` row. A grant only ever adds.
4. A `DENY` for a capability the baseline does not grant, and an `ALLOW` for a capability the catalogue does not contain, are both refused when the row is written, so a stored row always means something.
5. No row, of either effect, changes a control or an invariant. A permission decides which endpoints and service methods an administrator may call. It never decides whether stock may go negative, whether an invoice may be edited after issue, or whether a total may be recalculated by the client.
6. A Super Admin holds every capability implicitly, and the catalogue contains no Super Admin capability, so there is no code an ordinary administrator could be granted that would reach a Super Admin action. A row against a Super Admin's account is refused by the service.
7. Only a Super Admin writes these rows, an administrator may read their own, and `ck_admin_permission_not_self_grant` stops a grant that names its own holder. Every write writes an `audit_log` row in the same transaction.

The catalogue itself is defined in one module and listed in `docs/api/api-authentication-authorization.md` section 7.1, which holds the approved 18 codes after the owner's `AQ-13` and `AQ-15` answers. `docs/use-cases/permission-matrix.md` section 8.2 lists 13 of them and predates those answers: it is the older list, it is not rewritten here because the matrix is an approved input, and where the two differ the 18-code list wins because it is the one the contract, the tests and the module all use. Codes follow `resource` or `resource.action`, with a plural resource name, for example `customers.read`, `customers.business.review` or `audit.read`.

### 10.2b The password-change gate

`403 PASSWORD_CHANGE_REQUIRED` applies to every authenticated operation while `account.must_change_password` is true, except four that the contract exempts: `API-004` (sign out of this device), `API-009` (set a new password from a reset link), `API-012` (`auth/me/`) and `API-013` (change own password). The exemptions are what make the gate usable: without them a new administrator could not read their own identity or set a password, and would be locked out of the product.

The gate is one DRF permission class, `PasswordChangeRequired`, listed in `DEFAULT_PERMISSION_CLASSES` after `IsAuthenticated`, so it applies to every view that is not explicitly exempt and a new endpoint inherits it the day it is written. The four exemptions are declared on those four views and nowhere else. Three placements were possible and two were rejected. Middleware cannot see the resolved view or the DRF user reliably, and would have to re-parse the token. An authentication class would make a policy rule part of establishing identity, so a request would be "unauthenticated" when it is in fact authenticated but blocked. A permission class is the layer whose job this is: it runs after authentication, it knows the user and the view, and it fails with the same `403` shape as every other refusal (AD-39).

The flag is set when an administrator account is created and when a Super Admin triggers a reset, and cleared by a successful password change. `auth/me/` returns it, so the frontend can route the administrator to the change screen instead of showing a dashboard that answers `403` on every call.

### 10.3 Access matrix

| Resource | Guest | Customer | Admin | Super Admin |
| --- | --- | --- | --- | --- |
| Categories and product text | Read | Read | Read, create, update, deactivate | Same as Admin |
| Product price and stock | No access | Read | Read | Read |
| Product images | Read | Read | Upload, reorder, delete | Same as Admin |
| Languages | Read | Read | Read | Read |
| Own profile and addresses | No | Read, update | Own profile only | Own profile only |
| Cart | Browser-side only, no API cart | Read, change | No | No |
| Own orders | No | Read, create, cancel while pending | Read all, confirm, reject, cancel, deliver | Same as Admin |
| Own RFQs | No | Create, read, convert, withdraw | Read all, quote, reject | Same as Admin |
| Own invoices | No | Read, download PDF | Read all, download PDF | Same as Admin |
| Payments | No | Create a simulated card payment on own order | Record cash or transfer payments | Same as Admin |
| Refunds | No | Read the refunds on their own orders | Create, process, complete, fail or reject a refund | Same as Admin |
| Inventory and stock ledger | No | No | Read, adjust | Same as Admin |
| Customer accounts | No | No | Read, suspend, deactivate | Read, suspend, deactivate, and reactivate a `SUSPENDED` account. A customer who closed their own account returns only through `auth/reactivate/` |
| Business applications | No | Submit and resubmit own application, read own status | Read the review queue, approve, reject with a reason | Same as Admin |
| Own sessions | No | Read own session list, revoke own device, sign out everywhere | Read any account's sessions, revoke them | Same as Admin |
| Own password | No | Reset through an emailed link | Reset own through an emailed link; trigger a reset for an administrator | Reset own, and trigger one for an administrator |
| Audit trail | No | No | Read only when granted `audit.read`, and every read is itself audited | Read |
| Administrator permissions | No | No | Read own rows | Grant, deny, revoke |
| Administrator accounts | No | No | No | Create, list, suspend and reinstate, never its own account and never the last active Super Admin |
| Store settings | No | No | Read, update | Read, update |
| Dashboard summary | No | No | Read | Read |

### 10.4 Object-level access

Row-level rules are enforced by the queryset, not by a check after loading. A view for customer documents starts from the authenticated customer's profile:

- `GET /orders/{order_number}/` filters by `customer_id` first, then looks up the document number. Another customer's order is a 404, which does not confirm that it exists.
- The same pattern applies to quotations, invoices, payments, refunds, addresses and cart items.
- An administrator's queryset is not filtered by customer, and the permission class decides whether that view is reachable at all.

### 10.5 Frontend route protection is not security

The dashboard is behind a `RequireRole` wrapper in React. That wrapper improves the experience and prevents a customer from seeing a broken screen. It is not a control, because:

- The JavaScript bundle is on the user's machine and can be modified.
- The API can be called directly with any HTTP client.
- A hidden button is still a live endpoint.

Every rule in the matrix above is enforced on the server, in the permission class and the queryset, and the tests assert it by calling the API directly as each actor.

## 11. Preventing privilege escalation

These rules come from the approved database design (section 6) and are repeated here because this is the document a reviewer will open when asking how an administrator is created.

1. **No serializer accepts a privilege field.** `role`, `is_staff` and `is_superuser` appear in no serializer's writable fields. Account serializers declare explicit field lists, never `__all__`. A test posts each of the three fields to every account endpoint and asserts the stored value did not change.
2. **Public registration writes `CUSTOMER` explicitly.** The service sets the role and `is_staff = False`; the column default and the check constraint are the second and third lines of defence.
3. **One endpoint creates administrators.** It requires `is_superuser`, and it is the only code path that may write `role = 'ADMIN'`. A test asserts that a normal administrator gets 403.
4. **The access token grants nothing by itself.** It carries no role and no permission. A forged claim cannot escalate, because the permission class reads the account row.
5. **A customer cannot create a profile for another account.** The profile endpoint operates on `request.user` only; there is no account identifier in the URL.
6. **Deactivation is a server decision.** A deactivated account cannot sign in, its refresh families are revoked, and its access tokens stop working when the token version is raised.
7. **Every query goes through the ORM with bind parameters.** No string-built SQL, so a value cannot be read as code.
8. **The application's database role is not a superuser.** Migrations run under a separate role. One injection bug does not become a total compromise.
9. **A permission row cannot create a capability.** The catalogue contains no Super Admin capability, `ck_admin_permission_not_self_grant` forbids a grant that names its own holder, and the service refuses a row written against a Super Admin's account. An `ALLOW` adds an existing, catalogued capability and nothing more.
10. **A permission row cannot bypass a control.** The permission layer gates endpoints and service methods. It is never consulted by a check constraint, a state machine or a server-side total, so no grant can let an administrator confirm an order twice, edit an issued invoice, or take stock below zero.
11. **Changing what an administrator may do is itself an audited action.** Every write to `admin_permission` writes an `audit_log` row with the previous and new effect in the same transaction, so a permission cannot be widened without a record of who widened it.

## 12. Guest access and the guest cart

1. A guest is an anonymous visitor. No row is created for them anywhere: no visitor table, no anonymous cart row in the database, no session-based cart.
2. A guest may read categories, product names, descriptions, images and the language list.
3. A guest may not see a price or a stock quantity. The public serializer omits both fields, so the values are not merely hidden in the interface.
4. A guest may keep a cart in the browser, in `localStorage`, holding product ids and quantities only. It is a convenience, not a record: it carries no price, no stock and no customer, and the server never trusts it.
5. At sign in the browser-side cart is merged into the customer's stored cart: quantities are added for products already present, capped at the available quantity, and each line is re-priced and re-checked against stock at that moment. The merge happens once, in one request, and the browser-side cart is cleared afterwards. `key-workflows.md` writes the merge out step by step.
6. A guest may not place an order, request a quotation, or read any order, quotation, invoice or refund.
7. A guest request to a customer endpoint is 401 with `NOT_AUTHENTICATED`, which the frontend uses as its signal to offer sign in.
8. Guest browsing creates no audit trail, because there is nothing to record and the database has no table for it.

## 13. Account and session security checklist

| Item | Rule |
| --- | --- |
| Password storage | Django's password hasher, salted per password, never a reversible form, never logged |
| Sign-in errors | One message and one timing shape for both a wrong email and a wrong password, so the endpoint does not confirm which accounts exist |
| Registration errors | The email uniqueness error is unavoidable and is accepted; the response says the address is already registered without revealing anything else |
| Session fixation | Not applicable to bearer tokens. The refresh token is new on every sign in and on every rotation, so a pre-set value is useless |
| Sign out | The session is revoked server-side, the cookie is cleared, and the access token is dropped from memory. Other devices stay signed in |
| Session list | A customer sees their own sessions with device, start time, last use and address, and can end one or all of them |
| Password change | Every session is revoked and the token version is raised |
| Password reset | A single-use link, valid for 15 minutes, delivered to the address on the account. Confirming it revokes every session and raises the token version |
| Email change | A single-use link, valid for 15 minutes, sent to the new address, with the new address taken from the token row and never from the request body. Confirming it revokes every session and raises the token version |
| Reset request disclosure | The request response is the same whether or not the address matches an account, so the endpoint cannot be used to enumerate customers |
| Assisted reset | A Super Admin may trigger a reset for an administrator. The administrator never sees or chooses the password; the link goes to the mailbox on the account, and the action is audited |
| Throttling | Sign in, registration, refresh, password change and refunds are limited, per the table in section 8.2 |
| Cookies | `HttpOnly`, `Secure` in production, `SameSite=Lax`, host-only, path-scoped to the auth endpoints |
| CSRF | Enforced on the cookie endpoints and on sign in and registration, by the four checks in section 5.2 |
| XSS | Escaping by default, no `dangerouslySetInnerHTML`, a CSP with no `unsafe-inline`, no third-party scripts |
| Logging | Sign-in success and failure, refresh reuse, sign-out and refunds are logged with identifiers, never with a password or a token |
| Administrator sessions | Same lifetimes as customer sessions: a one-day idle window and a seven-day absolute window. A shorter access lifetime for the dashboard is a reasonable later addition and is recorded as an open point in section 14. |

## 14. Decisions resolved

The project owner answered the questions this document raised. Each answer is recorded with the change it caused, so the reasoning does not have to be reconstructed later.

| # | Decision | Answer | What changed |
| --- | --- | --- | --- |
| 1 | Access token lifetime | 15 minutes, unchanged | None |
| 2 | Refresh token lifetime | Seven days, but as a session's absolute deadline, not as a per-token expiry that rotation can extend | `session.absolute_expires_at`, `ck_session_absolute_window` |
| 3 | A shorter access lifetime for the admin dashboard | Not now | None; still an open point below |
| 4 | Argon2 as the password hasher | PBKDF2, unchanged | None |
| 5 | Multi-factor authentication for administrators | Out of scope | None |
| 6 | Password reset by email | **In scope for every actor**: a customer, an administrator and a Super Admin each recover their own account through an emailed link, and a Super Admin may also trigger a reset for an administrator | `account_token` with the `PASSWORD_RESET` purpose, section 4.10 of `database-schema.md`, and SMTP as a deployment dependency, designed in AD-36 and section 9 of `architecture-overview.md` |
| 14 | Self-reactivation and self-closure | A customer may close their own account and may restore it with the password plus an emailed single-use token; an administratively suspended account is never restored this way | `account_token` with the `REACTIVATION` purpose, sections 3.5 and 10.2b, `API-015`, `API-018` |
| 7 | A grace window for a rotated refresh token | No backend grace window. Ambiguous failures are treated as a session expiry, and the client serialises refreshes across tabs and never reuses a rotated token | Section 4, section 8.3, no grace column on `refresh_token` |
| 8 | What a session is | Its own entity: one session per device, refresh tokens rotate inside it, idle window one day, absolute window seven days, reuse revokes that session only | `session`, `refresh_token.session_id` |
| 9 | Account states | Three: `ACTIVE`, `SUSPENDED`, `DEACTIVATED`, in a column | `account.status` |
| 10 | Invalidating access tokens already issued | Through `account.token_version`, raised on every credential change, forced sign-out, suspension and deactivation | `account.token_version` |
| 11 | Per-administrator permissions | `ALLOW` and `DENY` rows over the role baseline, from a code-defined catalogue that excludes Super Admin capabilities | `admin_permission`, section 10.2a |
| 12 | A central audit trail | Every administrative action, success and failure, with the values before and after, never a credential | `audit_log`, section 8.7 |
| 13 | Business approval | A review queue with a decision, a reviewer, a time and a reason; a rejection may be corrected and resubmitted; a rejected upgrade returns the profile to individual | `customer_profile.approval_status` and its three companions |

These five were open when version 1.2 was written. All five are now answered by the project owner, and none is still waiting on a decision:

| # | Question | Answer |
| --- | --- | --- |
| 1 | Does a business account need exactly one contact person, or may it have several? | **Answered as A-14: exactly one**, stored on the profile. Several would add a `customer_contact` table and change the application form and the review queue |
| 2 | May a customer close their account while an order is pending or an invoice is unpaid? | **Answered as A-15: refused**, with `409 OBLIGATIONS_PENDING` naming the document. It is a service check, not a constraint, and the endpoint never cancels an order to succeed |
| 3 | Must an administrator change their password at first sign-in? | **Answered as A-16: required, and approved.** `account.password_changed_at` is in the approved schema (`AQ-05`), and the check is the `403 PASSWORD_CHANGE_REQUIRED` gate designed in section 10.2b |
| 4 | Is reading the audit trail a grantable permission, or never grantable to an ordinary administrator? | **Answered as A-18: grantable.** `audit.read` is absent from the Admin baseline, a Super Admin may grant it, and every read is audited |
| 5 | Should a reset or a sign-in be checked against an external list of compromised passwords? | **Answered as A-19: no external service.** No outbound dependency and no password material leaves the system |

Two documentation gaps that this document used to record are now closed: the requirements baseline is committed at `docs/project-management/toolhub-requirements-v2.md`, now at version 3 with 28 rules in section 8 and no identifiers of its own, so citations use its section and rule numbers as quoted, and C-11 is closed; and "sensitive operation" is now defined in section 16, so the permission catalogue names operations explicitly instead of relying on the phrase (C-10, resolved).

## 15. What the implementation phase must do first

1. Configure the token settings, the cookie attributes and the platform settings in section 7 before writing the first view, so no endpoint is written against the wrong assumption.
2. Build the session and refresh services with their transactions (sign-in, rotation, reuse detection, session revocation) and test them against the failure paths in section 3.4 before any endpoint depends on it.
3. Write the permission classes and their tests before the endpoints that use them.
4. Implement the four CSRF checks in section 5.2 for the refresh, sign-out, sign-in and registration endpoints.
5. Implement the client refresh queue in section 5.3, and test the reload path.
6. Add the privilege-escalation tests described in section 11, because they are cheap now and expensive to retrofit.
7. Add the CSP and the upload rules from sections 6 and 8.5, and wire `pip-audit` and `npm audit` into CI.

## 16. Sensitive operations

A sensitive operation is one where a stolen or stale token does real damage, so the request is judged on the live state of the account and the session, not only on the token. The closed list:

1. **Credential changes.** Password change, password reset and email change.
2. **Permission and authorization changes.** Granting, revoking or modifying a role or a custom permission.
3. **Account status changes.** Deactivation, reactivation, suspension and unsuspension.
4. **Super Admin-assisted password resets.** The assisted reset in UC-AA-20.
5. **Audit Log access, including reads.** Every read of `audit_log` is itself an audited action.
6. **Session management.** Revoking one session, or all sessions.

Every operation on that list validates the current session state and the current authorization of the actor, read from the database at the moment of the request. A valid signature and an unexpired `exp` are necessary and are not sufficient. High-risk credential and privilege changes additionally ask the actor to re-authenticate. Delegating Audit Log read permission to a regular Admin grants the read and nothing else: it never carries a Super Admin-only capability, and the read itself writes an `audit_log` row.

## 17. Session identifier claim and per-request validation

Every access JWT carries a `sid` claim: the identifier of the `session` row it was issued for. One token belongs to one session, and a session belongs to one account.

Every authenticated request checks four things before the handler runs:

1. The JWT signature verifies and `exp` has not passed.
2. `account.status = 'ACTIVE'` for the account in `sub`.
3. The `session` row named by `sid` exists.
4. That session belongs to the account in `sub`, is not revoked and has not passed its idle or absolute expiry.

Because check 3 and check 4 read the row on every request, revoking a session stops every access token issued for it at once, even one whose fifteen-minute lifetime has not elapsed. This closes the window that `account.token_version` alone left open, and `token_version` stays as the account-wide lever for credential changes and forced sign-out.

The previously approved authentication decisions are unchanged: the access JWT lives in JavaScript memory only, the refresh token is a `Secure` `HttpOnly` cookie, refresh tokens rotate with reuse detection, the idle timeout is one day, the absolute session lifetime is seven days, rotation never extends the absolute lifetime, sessions are managed per device, and one session or all sessions can be revoked.

**Document status: Approved. Package status: Approved by the project owner on 10 December 2026.**
