# ToolHub System Architecture: Key Workflows

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `key-workflows.md` |
| Package | System Architecture Design Package v1.3.1 |
| Version | 1.3.1 |
| Status | **Approved** by the project owner on 10 December 2026 |
| Date | 9 December 2026, corrected and approved 10 December 2026 |
| Diagrams | 7 Mermaid sequence diagrams |
| Depends on | `docs/database/database-schema.md` sections 4.1 to 4.8 |

## 1. Purpose

Seven workflows carry almost all of the business risk in ToolHub:

1. Product browsing, where the difference between a guest and a customer is decided, and where a guest's browser-side cart is built.
2. Checkout and order creation, where prices and stock are first committed to a document.
3. Administrator confirmation, where stock actually leaves the warehouse.
4. Request for quotation, where a bulk deal is negotiated without touching stock.
5. Invoice and simulated payment, where money is recorded and history is frozen.
6. Sign-in and token refresh, where a session is opened, rotated and ended, including what happens when a refresh token is replayed.
7. Refund, where money leaves again, in full or in part, without touching the invoice.

Workflows 6 and 7 are new in version 1.1, because the owner approved hybrid JWT authentication and put refunds in scope on 9 December 2026.

For each one, this document shows the interaction between the browser, the backend modules and PostgreSQL, names the transaction boundary, and explains what happens when two requests arrive at the same moment or when the same request arrives twice.

Every workflow below matches the approved database design. Where a rule comes from the database package, the section is cited so a reader can check it.

## 2. Reading conventions

- A participant is a component: a React area, a DRF API surface, a module's service, or PostgreSQL.
- `BEGIN`, `COMMIT` and `ROLLBACK` mark the transaction boundary. Everything between them is one atomic unit.
- "Lock" means `SELECT ... FOR UPDATE` on the named rows, held until the transaction ends.
- A service that receives the words "caller's transaction" does not open its own. It runs inside the transaction of the module that called it, so a failure rolls the whole use case back.
- Status values are written exactly as they appear in the data dictionary.

## 3. Workflow 1: Product browsing

### 3.1 What happens

A visitor opens the catalog. The API authenticates the request if it carries a valid access token, resolves the language, reads the catalog, and returns a different set of fields depending on who asked.

```mermaid
sequenceDiagram
    autonumber
    actor V as Visitor or Customer
    participant UI as React storefront
    participant API as products API
    participant LOC as localization
    participant SEL as products selectors
    participant DB as PostgreSQL
    V->>UI: opens a category page
    UI->>API: GET /api/v1/products/?category=3
    API->>API: authenticate if a Bearer access token is present
    API->>LOC: resolve the language from Accept-Language then the default
    LOC-->>API: language code
    API->>SEL: active products in the category, one cursor page
    SEL->>DB: products joined to one translation row and the primary image
    DB-->>SEL: rows
    API->>LOC: apply the translation fallback per row
    alt the request is an authenticated customer
        API-->>UI: price, currency and available quantity included
    else the request is a guest
        API-->>UI: price and stock fields omitted entirely
    end
```

### 3.2 Public information against customer information

| Field | Guest | Customer | Where the difference is enforced |
| --- | --- | --- | --- |
| SKU, name, description, images, category | Visible | Visible | Public serializer includes them |
| `price` and `currency` | Not sent | Sent | The public serializer has no price field, so the value never leaves the server |
| `quantity_on_hand` and available quantity | Not sent | Sent as available quantity | Same rule: the field is absent, not null |
| Stock reservation or any write | No | No | The catalog is read-only |

The difference is a serializer choice made from the authenticated request, not a frontend decision. A guest cannot obtain a price by calling the API directly, because the value is not in the response.

### 3.3 The guest cart, and what merging it does

A guest may collect products in the browser. Nothing about that cart is stored on the server: no visitor row, no anonymous cart row, no session. `localStorage` holds a list of product ids and quantities, and nothing else, so a price or a stock figure in it is never trusted.

At sign in the browser sends that list once to `POST /api/v1/cart/merge/`. The merge runs in one transaction:

1. Lock the customer's cart and its lines.
2. For each guest line, re-read the product and its availability. A deactivated product or one with no available quantity is dropped and reported back in the response, by SKU.
3. Add the quantity to the matching cart line, or create the line, capped at the available quantity.
4. Commit, then the browser clears its `localStorage` cart.

The customer sees the merged cart with current prices, which is the point: the guest cart carries quantities, and the server decides everything else. Merging is idempotent in effect, because a repeated merge with an already cleared browser cart changes nothing.

### 3.4 Notes

- **No session is created for a guest.** Nothing is written to the database during browsing, which is why the database has no visitor or anonymous-cart table.
- **One cursor page at a time.** The catalog does not run a count query, and page depth does not slow the query, as described in `database-schema.md` section 5.4.
- **Search is index-backed.** A search term shorter than three characters is rejected rather than scanning the translation table.
- **Language fallback happens once.** A product with no Arabic row falls back to the default language, and the response reports the language actually used in `Content-Language`.

## 4. Workflow 2: Checkout and order creation

### 4.1 What happens

The customer submits the cart. The backend validates the cart, reads the authoritative prices, checks availability, computes every amount, creates the order and its snapshot lines, and reserves the stock. It does not deduct stock.

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    participant UI as React storefront
    participant API as orders API
    participant OS as orders service
    participant CS as cart service
    participant INV as inventory service
    participant CFG as configuration
    participant DB as PostgreSQL
    C->>UI: confirms the order
    UI->>API: POST /api/v1/orders/ with the address and an optional note
    API->>API: permission IsCustomer and payload validation
    API->>OS: place_order(customer, address, note)
    OS->>DB: BEGIN
    OS->>CS: lock the cart and read its lines
    alt the cart is empty
        OS->>DB: ROLLBACK
        API-->>UI: 409 CART_EMPTY
    else the cart has lines
        OS->>INV: reserve(the lines)
        INV->>DB: lock the inventory rows in product_id order
        alt a line is inactive or short
            INV-->>OS: StockConflict with the SKU and the available quantity
            OS->>DB: ROLLBACK
            API-->>UI: 409 INSUFFICIENT_STOCK
        else every line is available
            INV->>DB: raise quantity_reserved and insert ORDER_RESERVATION rows
            OS->>CFG: read vat_rate, shipping_fee, currency and reservation_window_hours
            OS->>DB: insert the order and its lines with every snapshot
            OS->>DB: set reservation_expires_at from the window
            OS->>CS: delete the cart lines
            OS->>DB: COMMIT
            API-->>UI: 201 order with its totals and status PENDING_REVIEW
        end
    end
```

### 4.2 What the backend computes, and what it ignores

| Value | Source | Client value |
| --- | --- | --- |
| Unit price | `product.price` read inside the transaction | Ignored, and the field is rejected if sent |
| Line subtotal | `ROUND(unit_price * quantity, 2)` | Ignored |
| Line VAT | `ROUND(line_subtotal * vat_rate, 2)` | Ignored |
| Order subtotal | Sum of the line subtotals | Ignored |
| Order VAT | Sum of the line VAT amounts | Ignored |
| Shipping fee | `store_setting.shipping_fee`, copied onto the order | Ignored |
| Total | `subtotal + vat_amount + shipping_fee` | Ignored |
| Delivery address | Copied from the chosen address into the `ship_*` columns | Read by id, and the id must belong to the customer |
| Reservation deadline | `placed_at + reservation_window_hours` | Ignored |

### 4.3 What the order snapshots, and why

Each `sales_order_item` stores the SKU, both product names, the unit price and the three line amounts. The order stores the VAT rate, the shipping fee, the currency and the delivery address fields. The invoice will later copy the same values again.

The reason is rule 16 of the requirements baseline: a later change to a product name, a price, the VAT rate or an address must not alter a document that was already issued. A reference would change with the thing it points at; a snapshot cannot.

### 4.4 Reservation is not deduction

Placing an order raises `inventory.quantity_reserved` and leaves `inventory.quantity_on_hand` untouched. The approved rule that creating an order does not deduct stock therefore holds literally, and the database can prove it: no `ORDER_CONFIRMATION` movement exists until an administrator confirms.

What the reservation buys is that the last unit cannot be promised twice. Two customers checking out the same final unit are serialised by the row lock: the second transaction reads a reserved figure that already includes the first, sees no availability, and fails with a clear error instead of creating an order that cannot be fulfilled.

### 4.5 Failure modes

| Failure | What the customer sees | What the database shows |
| --- | --- | --- |
| Cart is empty, for example a double submission | 409 `CART_EMPTY` | Nothing written; the first submission already cleared the cart |
| A product was deactivated after it was added | 409 `INSUFFICIENT_STOCK` naming the SKU | Nothing written |
| A line exceeds availability | 409 `INSUFFICIENT_STOCK` with requested and available | Nothing written |
| The address belongs to another customer | 404 `NOT_FOUND` | Nothing written |
| The database fails mid-transaction | 500 `SERVER_ERROR` | Rolled back: no order, no reservation, cart intact |

## 5. Workflow 3: Administrator order confirmation

### 5.1 What happens

An administrator reviews a pending order and confirms it. This is the only place in the system where stock is deducted, the only place where the invoice is created, and the operation most exposed to concurrency and repeated requests.

```mermaid
sequenceDiagram
    autonumber
    actor A as Administrator
    participant UI as Admin dashboard
    participant API as orders API
    participant OS as orders service
    participant INV as inventory service
    participant BL as billing service
    participant DB as PostgreSQL
    A->>UI: confirms the order
    UI->>API: POST /api/v1/orders/{order_number}/confirm/
    API->>API: permission IsAdmin
    API->>OS: confirm_order(order_number, admin)
    OS->>DB: BEGIN and select the order FOR UPDATE
    alt the status is not PENDING_REVIEW or stock_committed_at is already set
        OS->>DB: ROLLBACK
        API-->>UI: 409 ORDER_STATE_CONFLICT
    else reservation_expires_at has passed
        OS->>DB: ROLLBACK
        API-->>UI: 409 RESERVATION_EXPIRED
    else the order can be confirmed
        OS->>INV: commit(the lines)
        INV->>DB: lock the inventory rows in product_id order
        INV->>DB: check reserved and on hand for every line
        INV->>DB: insert ORDER_CONFIRMATION movements
        INV->>DB: lower quantity_on_hand and quantity_reserved
        OS->>DB: set status CONFIRMED, confirmed_at and stock_committed_at
        OS->>BL: issue_invoice(order) in the same transaction
        BL->>DB: insert the invoice and its lines with the seller snapshots
        OS->>DB: COMMIT
        API-->>UI: 200 order with the invoice number
    end
```

If `INV` finds a line it cannot satisfy, it raises, the service does not catch it, and the whole transaction rolls back. There is no partial deduction and no confirmed order without an invoice.

### 5.2 Why this is safe under concurrency

Four independent guards, each catching what the one before it cannot:

1. **The order row lock.** Two administrators confirming the same order are serialised. The second waits, then reads the status the first one wrote.
2. **The status check inside the lock.** The second transaction sees `CONFIRMED` and refuses with 409. A check outside the lock would be a race.
3. **`stock_committed_at`.** Set once, inside the transaction. Any code path that reaches the deduction step with it already set is refused.
4. **The partial unique index.** `UNIQUE (sales_order_id, product_id) WHERE movement_type = 'ORDER_CONFIRMATION'`. Even if a future code path bypassed all three checks above, the database rejects the second deduction. This is the guard that survives a refactor, which is why the ledger exists.

**A walkthrough.** Two administrators click confirm on order 42 at the same moment. Transaction A locks order 42. Transaction B blocks on the same row. A checks the status, locks the inventory rows, writes the movements, lowers the figures, sets the status, writes the invoice, commits. B now acquires the lock, reads `status = 'CONFIRMED'`, and returns 409 without touching stock. The stock changed once. If the two administrators clicked on two different orders that both contain the same product, the inventory row lock serialises them instead, and the second order's availability check runs against the first order's committed figures.

**Deadlock avoidance.** Every transaction that locks several inventory rows does so in ascending `product_id` order. Two transactions touching the same products in the same order cannot deadlock on each other; one waits and then proceeds.

### 5.3 Why the invoice is issued here

The approved database design requires that a confirmed order always has an invoice, and that a confirmed order never exists without one. The only way to guarantee that is to write both in one transaction. The `orders` service therefore calls `billing.issue_invoice(order)` between the status change and the commit. It is the one cross-module call inside a transaction in the whole system, and it is documented in `backend-modules.md` section 6.

### 5.4 Rejection, and the other ways an order ends

| Action | Who | Transaction | Stock effect | Invoice effect |
| --- | --- | --- | --- | --- |
| Confirm | Admin | Lock order, lock inventory, deduct, issue invoice | `quantity_on_hand` falls, `quantity_reserved` falls | Invoice issued |
| Reject | Admin | Lock order, lock inventory, release | `quantity_reserved` falls, `quantity_on_hand` unchanged | None |
| Cancel from `PENDING_REVIEW` | Customer or Admin | Lock order, lock inventory, release | `quantity_reserved` falls | None |
| Cancel from `CONFIRMED` | Admin | Lock order, lock inventory, restore, void, refund | `quantity_on_hand` rises | Invoice `VOID`, amounts untouched |
| Reservation expires | Scheduled job | Lock order, lock inventory, release | `quantity_reserved` falls | None |
| Deliver | Admin | Lock order, set the status | None | None |

Each of those stock effects is guarded by its own partial unique index on the movement kind, so a repeated or concurrent run cannot apply it twice.

### 5.5 The reservation expiry job

The job runs as a management command at least every 15 minutes. It reads the candidate order ids through a partial index that contains only `PENDING_REVIEW` orders with a deadline, then handles each order in its own small transaction: lock the order, re-check the status and the deadline, lock the inventory rows, write one release movement per line, lower `quantity_reserved`, and cancel the order with the reason `reservation expired`.

Running it twice, or two workers racing, is harmless: the status re-check inside the lock skips work that is already done, and the release partial unique index rejects a second release even if the check were bypassed. A lapsed reservation therefore frees its stock exactly once.

## 6. Workflow 4: Request for quotation

### 6.1 What happens

A customer asks for a price on bulk quantities. An administrator quotes prices and a validity date. The customer may convert the quote into an order at those prices. Nothing in this path touches stock.

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    actor A as Administrator
    participant API as quotations API
    participant QS as quotations service
    participant OS as orders service
    participant DB as PostgreSQL
    C->>API: POST /api/v1/quotations/ with lines and a note
    API->>QS: create_rfq(customer, lines, note)
    QS->>DB: insert the quotation and its lines, status SUBMITTED
    API-->>C: 201 quotation with its document number
    A->>API: POST /api/v1/quotations/{quotation_number}/respond/
    API->>QS: respond(quotation, quoted prices, valid_until, note)
    QS->>DB: BEGIN and lock the quotation
    QS->>DB: write quoted prices, the VAT rate, totals and status QUOTED
    QS->>DB: COMMIT
    Note over QS,DB: no inventory read and no inventory write anywhere in this path
    C->>API: POST /api/v1/quotations/{quotation_number}/convert/
    API->>QS: convert(quotation)
    QS->>DB: BEGIN and lock the quotation
    QS->>DB: refuse unless the status is QUOTED and valid_until is not past
    QS->>OS: place_order_from_quotation(quotation)
    OS->>DB: reserve stock and insert the order at the quoted unit prices
    OS-->>QS: the new order
    QS->>DB: set status CONVERTED and converted_at
    QS->>DB: COMMIT
    API-->>C: 201 order in PENDING_REVIEW
```

### 6.2 The quotation lifecycle

| Status | Meaning | Who moves it there | Next states |
| --- | --- | --- | --- |
| `SUBMITTED` | The customer sent the request | Customer | `UNDER_REVIEW`, `QUOTED`, `CANCELLED`, `REJECTED` |
| `UNDER_REVIEW` | An administrator is preparing the response | Admin | `QUOTED`, `REJECTED` |
| `QUOTED` | Prices, totals and a validity date are given | Admin | `CONVERTED`, `EXPIRED`, `CANCELLED` |
| `CONVERTED` | The customer accepted and an order exists | Customer, by converting | Terminal |
| `REJECTED` | The administrator declined | Admin | Terminal |
| `EXPIRED` | The validity date passed without conversion | Scheduled job | Terminal |
| `CANCELLED` | The customer withdrew | Customer | Terminal |

There is no accepted-but-not-ordered state. Conversion is the acceptance, and it happens at most once.

The `EXPIRED` transition is made by a scheduled management command, `quotations.expire_lapsed`, in one transaction per quotation. It is a separate command from the reservation job (`orders.expire_reservations`) and neither calls the other: both are invoked by the host scheduler, which is why the deployment runs two periodic jobs rather than one (AD-23, `system-diagrams.md` diagram 5). Expiry is not lazy. A quotation whose validity has passed is moved by the job, so a conversion attempt always reads a status that the database already holds, and the conversion service still refuses a lapsed validity itself in case the job has not run yet.

### 6.3 Why an RFQ cannot touch stock

Three structural facts, not three promises:

1. `quotation` and `quotation_item` have no column, no foreign key and no trigger path to `inventory` or `stock_movement`. Requesting, quoting and expiring are writes to two tables and nothing else.
2. The conversion creates an order, and the order reserves stock. The reservation belongs to the order, which is the `orders` module doing its normal job, and it is still only a reservation.
3. Deduction happens at administrator confirmation of that order, exactly as for any other order. A converted quotation does not skip the review step, does not deduct stock, and does not issue an invoice.

### 6.4 What the conversion carries

| Value | Source at conversion |
| --- | --- |
| Unit price per line | `quotation_item.quoted_unit_price`, recomputed into the line totals |
| Quantity per line | `quotation_item.requested_quantity` |
| SKU and both product names | The snapshots already held on the quotation line |
| VAT rate | `quotation.vat_rate`, so the customer pays the quoted total |
| Shipping fee | The current `store_setting.shipping_fee`, because a quotation covers goods only |
| Reservation deadline | The current reservation window, from the moment of conversion |
| Customer note | Carried over from the quotation |

A quotation whose validity date has passed cannot be converted. The service refuses, the quotation moves to `EXPIRED` in its own small transaction, and the customer requests a new one.

## 7. Workflow 5: Invoice and simulated payment

### 7.1 What happens

The invoice is created when the order is confirmed, not when it is placed and not when it is paid. Payment is recorded separately, and it moves a different status field.

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    actor A as Administrator
    participant API as billing API
    participant BS as billing service
    participant DB as PostgreSQL
    Note over BS,DB: the invoice is issued inside the confirmation transaction
    C->>API: POST /api/v1/orders/{order_number}/payments/ with method SIMULATED_CARD
    API->>BS: record_payment(order, method, amount)
    BS->>DB: BEGIN and lock the order
    alt the order is not CONFIRMED or DELIVERED
        BS->>DB: ROLLBACK
        API-->>C: 409 ORDER_STATE_CONFLICT
    else the order is confirmed or delivered
        alt a successful payment already covers the total
            BS->>DB: ROLLBACK
            API-->>C: 409 PAYMENT_ALREADY_RECORDED
        else the total is not covered yet
            BS->>DB: insert the payment with status PENDING
            BS->>BS: simulate the outcome
            alt the simulation succeeds
                BS->>DB: payment COMPLETED with paid_at
                BS->>DB: order payment_status PAID when the total is covered
            else the simulation fails
                BS->>DB: payment FAILED and the order stays UNPAID
            end
            BS->>DB: COMMIT
            API-->>C: 201 payment with its status
        end
    end
    A->>API: POST /api/v1/orders/{order_number}/cancel/
    API->>BS: void the invoice and refund, inside the cancellation transaction
    BS->>DB: invoice status VOID with every amount unchanged
    BS->>DB: one refund row per completed payment, PENDING then COMPLETED
    BS->>DB: payment REFUNDED with refunded_at, order payment_status REFUNDED
```

The guard is the approved rule, not a preference: a payment is recorded only against an order that already has an invoice, which is a `CONFIRMED` or `DELIVERED` order, and a second successful payment that would cover a total already covered is refused (`AQ-01`, `API-065`). That is why the rejection path never has a payment to refund, and why O4 in `architecture-overview.md` is closed.

An administrator records a cash-on-delivery or bank-transfer payment through the same endpoint with the corresponding method. The response shape is the same.

### 7.2 Why the invoice belongs to confirmation

| Option | Consequence |
| --- | --- |
| Invoice at order placement | An invoice would exist for an order an administrator might reject, and it would have to be voided routinely, which trains everyone to ignore voids |
| **Invoice at confirmation (approved)** | The invoice records a sale that has been accepted, stock that has been committed, and a total that will not change. One order, one invoice, issued once. |
| Invoice at payment | Payment and invoicing become the same event, which breaks the separation the requirements baseline asks for |

### 7.3 Historical stability

An invoice never reads current data. It copies:

- the amounts it prints, line by line and in total;
- the VAT rate it was issued under;
- the billed party's name and, for a business customer, the tax registration and commercial register numbers;
- the delivery address as text;
- the seller's legal name, address, phone and email from settings at the moment of issue.

The result is a document that renders identically in a year, whatever happens to the catalog, the settings or the customer's profile. Voiding sets a status and changes no amount, and there is no update path to an issued invoice's money columns.

### 7.4 Order status and payment status are independent

| Order status | Meaning | Payment status | Meaning |
| --- | --- | --- | --- |
| `PENDING_REVIEW` | Placed, stock reserved, waiting for an administrator | `UNPAID` | No completed payment |
| `CONFIRMED` | Stock deducted, invoice issued | `PAID` | The completed payments cover the total and nothing has been refunded |
| `DELIVERED` | Received by the customer | `PARTIALLY_REFUNDED` | Part of what was paid has been refunded and a positive balance remains |
| `CANCELLED` | Ended before delivery | `REFUNDED` | Everything that was paid has been refunded |
| `REJECTED` | Refused during review | | |

No constraint ties one column to the other, and no rule derives one from the other. A cancellation of an unpaid order changes order status and leaves payment status `UNPAID`. A refund changes payment status and does not move the order. The two are reported separately on every screen.

**Three status columns, not one.** `sales_order.payment_status` is the order rollup with four values. `payment.status` is one attempt with five values (`PENDING`, `COMPLETED`, `FAILED`, `PARTIALLY_REFUNDED`, `REFUNDED`). `refund.status` is one refund operation with four values (`PENDING`, `COMPLETED`, `FAILED`, `REJECTED`). An order can be `PARTIALLY_REFUNDED` while one payment is `REFUNDED` and another is `COMPLETED`, and the refund rows are what explain it. The rollup is recomputed from the rows after every change; no endpoint sets it.

### 7.5 Cancelling a paid, confirmed order

One transaction does six things, in this order:

1. Lock the order and refuse unless it is `CONFIRMED`.
2. Lock the inventory rows and restore the deducted quantity with one `ORDER_CANCELLATION` movement per line.
3. Set the order to `CANCELLED` with the time, the account and the reason.
4. For each completed payment, create one refund for its remaining balance through `billing.refund_remaining`, with the idempotency key `cancel-{order_number}`, and complete it.
5. Set each payment's `refunded_amount` and status, then recompute the order's `payment_status` from the completed payments and refunds. An order cancelled with nothing paid stays `UNPAID`.
6. Set the invoice status to `VOID`, leaving every amount untouched.

A partial failure rolls all six back. There is no state where stock is restored but the invoice still stands, and none where stock is restored but the refund rows do not exist. Workflow 7 describes the refund mechanics on their own.

### 7.6 What is deliberately not here

- No card number, expiry, CVV or gateway token, anywhere. The payment table stores a method, an amount, a status and a simulated reference.
- No real gateway call. The simulation is a server-side decision, recorded as a payment row or a refund row.
- No credit notes and no returns. Both are out of scope for v1.1 and are recorded as such in the database package rather than half-built. Partial refunds are in scope as of v1.1 and are workflow 7.

## 8. Workflow 6: Sign-in, sessions, token refresh and recovery

### 8.1 What happens

The customer or the administrator signs in, receives a short-lived access token and a refresh cookie, and every later request carries the access token. The sign-in opens a session for that device. When the access token expires the client refreshes once, which rotates the token inside the session and moves the idle deadline but never the absolute one. When a token is replayed, that session is revoked and the account's other devices keep working.

```mermaid
sequenceDiagram
    autonumber
    actor U as Customer or Admin
    participant UI as React app
    participant API as auth API
    participant SVC as accounts service
    participant DB as PostgreSQL
    U->>UI: enters email and password
    UI->>API: POST /api/v1/auth/login/ with X-Requested-With
    API->>API: check Origin, or Referer, against the allowed origin
    API->>SVC: sign_in(email, password)
    SVC->>DB: SELECT account by email
    DB-->>SVC: account row with the password hash
    SVC->>SVC: verify the password, refuse an account that is not ACTIVE
    SVC->>DB: BEGIN, INSERT session with the two deadlines and the device, INSERT the first refresh_token, COMMIT
    SVC-->>API: access token, raw refresh token, account summary
    API-->>UI: 200 with the access token in the body, and Set-Cookie th_refresh
    UI->>UI: keep the access token in memory only, never in storage
    Note over UI,API: later, a request with an expired access token
    UI->>API: GET /api/v1/orders/ with an expired Bearer token
    API-->>UI: 401 TOKEN_EXPIRED
    UI->>API: POST /api/v1/auth/refresh/ with the cookie and X-Requested-With
    API->>API: check Origin, or Referer, against the allowed origin
    API->>SVC: rotate_refresh_token(raw token)
    SVC->>DB: SELECT refresh_token by token_hash, with its session
    alt the token is live and no deadline has passed
        SVC->>DB: BEGIN, INSERT the successor in the same session
        SVC->>DB: UPDATE the presented row to ROTATED with replaced_by_id
        SVC->>DB: UPDATE session.last_used_at and idle_expires_at, COMMIT
        SVC-->>API: new access token and new raw refresh token
        API-->>UI: 200 with a new access token and a rotated cookie
        UI->>API: replay the original GET once
    else the token is revoked while the session is live
        SVC->>DB: BEGIN, UPDATE the session to REUSE_DETECTED, which revokes its tokens, COMMIT
        SVC-->>API: refused
        API-->>UI: 401 REFRESH_INVALID
        UI->>UI: clear the auth state and route to sign in
    end
```

### 8.2 Why the rotation is a database transaction

The successor row, the `ROTATED` mark on its predecessor and the session's new idle deadline must commit together. If they did not, a crash between them would leave either two live tokens in one session or none, and the reuse rule would fire on ordinary traffic. The unique index on `replaced_by_id` is the second guard: a token cannot be replaced twice, so a racing pair of refreshes cannot both succeed.

### 8.3 What the user sees when a token is replayed

The legitimate holder of that device is signed out and must sign in again. The account's other devices are untouched. This is deliberate. A token presented twice is either stolen or a client bug, and the design refuses to guess. The client makes the case rare by keeping one refresh in flight, queueing the requests that arrive during it, and sharing that lock across tabs. There is no backend grace window: an ambiguous refresh is treated as a session expiry, and a rotated token is never reused.

### 8.4 What ends a session

| Event | Effect |
| --- | --- |
| Sign out on this device | The session is revoked with `LOGOUT` |
| Sign out everywhere, or the customer revokes one device | The session or every session is revoked with `LOGOUT_ALL` or `SESSION_REVOKED` |
| Password change, password reset or email change | Every session is revoked, and the token version is raised so live access tokens stop working |
| Account suspended or deactivated | Every session is revoked with its own reason |
| Administrator forces a sign-out | Every session is revoked with `ADMIN_REVOKED` |
| Replay detected | That session is revoked with `REUSE_DETECTED` |
| A day without a refresh | The session is revoked with `IDLE_TIMEOUT` at the next attempt |
| Seven days after sign-in | The session is revoked with `ABSOLUTE_TIMEOUT`, however active it was |

### 8.5 Why there is no CSRF token on the refresh endpoint

There is one, in a different form. The cookie is `SameSite=Lax`, the server requires an allowed `Origin` (or `Referer`), the client sends `X-Requested-With: XMLHttpRequest`, and CORS allows exactly one origin with credentials. A cross-site page can satisfy none of those four. Bearer endpoints need none of this, because another site's page cannot attach an `Authorization` header. `authentication-authorization.md` section 5 states the distinction.

### 8.6 Password reset, including an assisted reset

1. The customer, administrator or Super Admin posts their address to `auth/password/reset/`. The response is `202` whether or not the address matches an account.
2. The service writes one `account_token` row: a 32-byte random token hashed into `token_hash`, `purpose = 'PASSWORD_RESET'`, 15 minutes of life (`AQ-16`), the requesting address and IP. In the same transaction it marks the account's earlier live reset token consumed, so only the newest link works.
3. The raw token is emailed to the address on the account, from a callback registered with `transaction.on_commit`, so the message leaves only after the row is durable and a provider failure cannot roll the row back (AD-36). The raw token is never stored, logged or returned in a response; a failed send is logged and the customer requests a new link, which invalidates the old one.
4. The customer follows the link and posts the token and a new password to `auth/password/reset/confirm/`.
5. Inside one transaction the service consumes the token with `UPDATE ... WHERE consumed_at IS NULL`, sets the password, raises `account.token_version`, revokes every live session with `PASSWORD_RESET`, and writes the audit row. A zero row count from the update means another request won the race, and this one is refused.
6. An assisted reset is the same flow with `requested_by_id` set to the Super Admin who triggered it and the audit action `PASSWORD_RESET_BY_ADMIN`. The administrator never sees or chooses the password; the link goes to the mailbox on the account.

### 8.7 Email change

1. The signed-in customer posts the new address and their current password to `auth/email/change/`. The password is required because the address is the login identifier.
2. The service writes one `account_token` with `purpose = 'EMAIL_CHANGE'`, the pending address in `payload`, 15 minutes of life (`AQ-16`), and marks the account's earlier live email-change token consumed. The link is emailed to the **new** address, which is the proof that the customer controls it.
3. The customer follows the link and posts only the token. The new address is read from the token row, never from the request body, so a stolen session cannot redirect the confirmation to an address the attacker controls.
4. The transaction consumes the token, moves `account.email` (and `uq_account_email` refuses an address that is already taken), raises `token_version`, revokes every session with `EMAIL_CHANGED`, and writes the audit row.

### 8.8 Closing an account, and coming back

The two customer actions that change the account's own state are designed here, because both touch sessions, tokens and the audit trail.

**Closing.** `POST /api/v1/me/close/` carries the current password. The service reads the customer's obligations first: a `PENDING_REVIEW` order or an unpaid invoice refuses the closure with `409 OBLIGATIONS_PENDING`, naming the document, and the endpoint never cancels an order to make the closure succeed (`A-15`). A customer who wants to close anyway cancels the order first, on their own action, and closes afterwards. When the closure proceeds, one transaction sets `status = DEACTIVATED`, revokes every live session with `ACCOUNT_DEACTIVATED`, raises `token_version` and writes the `ACCOUNT_DEACTIVATED` audit row.

**Coming back.** `POST /api/v1/auth/reactivate/` is one endpoint with two calls, and neither opens a session (`AQ-04`).

1. The first call carries the email, the password and `confirm = false`. The service verifies the password, then reads `status`. A `DEACTIVATED` account that the customer closed itself proceeds; a `SUSPENDED` account, or one an administrator closed, answers `403 REACTIVATION_NOT_PERMITTED`; a wrong password answers a generic `401 INVALID_CREDENTIALS` that says nothing about the account's state.
2. When it proceeds, the service writes one `account_token` with `purpose = 'REACTIVATION'`, fifteen minutes of life like every other account token (`AQ-16`), and marks the account's earlier live reactivation token consumed. The link is emailed after the commit. No state changes, and the response is the account preview.
3. The second call carries the same fields plus the token and `confirm = true`. Inside one transaction the service consumes the token conditionally, sets `status = ACTIVE`, raises `token_version` and writes `ACCOUNT_REACTIVATED_BY_CUSTOMER` with the previous and new status. A missing, expired, consumed or wrong-purpose token is `400 TOKEN_INVALID` and nothing changes.
4. No session is issued and no cookie is set: the customer signs in afterwards through the normal sign-in, which is what makes the reactivation a restoration rather than a bypass.
5. An administrator account cannot use this endpoint. A call from an administrator is refused with `403`, and a `FAILURE` row is written, so an attempt to restore an administratively closed account is visible in the trail.

## 9. Workflow 7: Refund, full and partial

### 9.1 What happens

An administrator refunds part or all of a completed payment. The service locks the payment, checks the remaining balance and the idempotency key, writes a `PENDING` refund, and only moves money when the refund is completed.

```mermaid
sequenceDiagram
    autonumber
    actor A as Administrator
    participant UI as React dashboard
    participant API as billing API
    participant SVC as billing service
    participant DB as PostgreSQL
    A->>UI: refund 1200 EGP of payment 310, with a reason and an idempotency key
    UI->>API: POST /api/v1/payments/310/refunds/
    API->>SVC: request_refund(payment_id, amount, reason, key)
    SVC->>DB: BEGIN, SELECT payment FOR UPDATE
    DB-->>SVC: amount, refunded_amount, status
    alt the payment is not COMPLETED or PARTIALLY_REFUNDED
        SVC-->>API: PAYMENT_NOT_REFUNDABLE
        API-->>UI: 409
    else the amount exceeds the remaining balance
        SVC-->>API: REFUND_EXCEEDS_BALANCE with the remaining figure
        API-->>UI: 409
    else the key was already used for this payment
        SVC->>DB: SELECT the existing refund by payment and key
        SVC-->>API: the original refund
        API-->>UI: 200, nothing created
    else the request is valid
        SVC->>DB: INSERT refund with status PENDING, COMMIT
        SVC-->>API: the refund
        API-->>UI: 201 with the refund number
        A->>UI: process the refund as COMPLETE
        UI->>API: POST /api/v1/refunds/{refund_number}/process/
        API->>SVC: process_refund(refund, COMPLETE)
        SVC->>DB: BEGIN, SELECT payment FOR UPDATE
        SVC->>DB: UPDATE refund to COMPLETED with completed_at and processed_by_id
        SVC->>DB: UPDATE payment refunded_amount and status, refunded_at on the first completion
        SVC->>DB: recompute sales_order.payment_status from payments and refunds
        SVC->>DB: COMMIT
        SVC-->>API: the refund and the new statuses
        API-->>UI: 200
    end
    Note over SVC,DB: a FAILED or REJECTED refund records failure_reason and leaves refunded_amount untouched
```

### 9.2 The three guarantees

| Guarantee | How it is kept |
| --- | --- |
| The cumulative refund never exceeds what was paid | The remaining balance is read under `SELECT ... FOR UPDATE` on the payment, and `ck_payment_refunded_amount_range` refuses any stored total above `amount` |
| One request cannot create two refunds | `uq_refund_idempotency` on `(payment_id, idempotency_key)`, and the service returns the original row for a repeated key |
| A failed attempt never looks like money moved | Only `COMPLETED` increments `refunded_amount`, and the increment happens in the same transaction that sets the status |

### 9.3 Partial, then final

A payment of 5000 with 1200 refunded is `PARTIALLY_REFUNDED` with `refunded_amount = 1200`. A second refund of 3800 completes the balance: the status becomes `REFUNDED`, `refunded_amount` equals `amount`, and `ck_payment_refund_consistency` would refuse any other combination. There is no separate "final refund" code path; the last refund is the one that reaches the total.

### 9.4 Failure, rejection and the audit trail

A `FAILED` refund records `failure_reason` and stays visible on the payment. A `REJECTED` refund is an administrator's refusal, recorded with its reason. Both leave `refunded_amount` and the payment status untouched, so the billing screen shows an attempt that did not move money. Every state change writes an audit row with the refund number, the amount, the requester, the processor and the reason.

### 9.5 What a refund does not do

- It does not restock. Restocking is an `ADMIN_ADJUSTMENT` movement recorded by `inventory` with its own reason (A35).
- It does not change the invoice. The invoice keeps the amounts it was issued with, and credit notes are out of scope (A36).
- It does not move the order status. Only the payment rollup changes (AD-29).

## 10. Cross-workflow summary

| Workflow | Modules involved | Transaction | Rows locked | Writes |
| --- | --- | --- | --- | --- |
| Product browsing | `products`, `localization` | None, read only | None | None |
| Checkout | `orders`, `cart`, `inventory`, `products`, `store_settings` | One | Cart, inventory rows | Order, order lines, reservation movements, inventory reserved, cart cleared |
| Confirmation | `orders`, `inventory`, `billing`, `store_settings` | One | Order, inventory rows | Confirmation movements, inventory figures, order status, invoice, invoice lines |
| Rejection | `orders`, `inventory` | One | Order, inventory rows | Release movements, inventory reserved, order status |
| Cancellation from pending | `orders`, `inventory` | One | Order, inventory rows | Release movements, inventory reserved, order status |
| Cancellation from confirmed | `orders`, `inventory`, `billing` | One | Order, inventory rows, payment rows | Restore movements, inventory on hand, order status, one refund per completed payment, invoice voided |
| Reservation expiry | `orders`, `inventory` | One per order | Order, inventory rows | Release movements, inventory reserved, order cancelled |
| RFQ create and quote | `quotations`, `products`, `store_settings` | One | Quotation | Quotation, quotation lines |
| RFQ conversion | `quotations`, `orders`, `inventory`, `products` | One | Quotation, inventory rows | Order, order lines, reservation movements, inventory reserved, quotation status |
| Payment | `billing` | One | Order | Payment row, order payment status |
| Sign in | `accounts` | One | None | Refresh token row, access token issued |
| Token refresh | `accounts` | One | Refresh token row | Successor row, predecessor marked `ROTATED` |
| Replay detected | `accounts` | One | The session and its refresh token rows | The session revoked, which revokes every token row of it |
| Guest cart merge | `cart`, `products`, `inventory` | One | Cart and cart lines | Merged cart lines, re-priced |
| Refund request | `billing` | One | Payment | Refund row in `PENDING` |
| Refund completion | `billing` | One | Payment, refund | Refund `COMPLETED`, `payment.refunded_amount` and status, order payment rollup |
| Invoice PDF | `billing` | None, read only | None | Nothing. Rendered after the issuing transaction committed. |

## 11. Edge cases and how they are handled

| Situation | Behaviour | Where the rule lives |
| --- | --- | --- |
| Two customers take the last unit at once | The second checkout sees the reservation and fails with `INSUFFICIENT_STOCK` | Inventory row lock and availability check |
| Two administrators confirm at once | The second gets 409 and changes nothing | Order row lock, status check, `stock_committed_at`, partial unique index |
| An administrator confirms a lapsed reservation | Refused with `RESERVATION_EXPIRED`; the expiry job owns the order | Status and deadline check inside the lock |
| A customer cancels while an administrator confirms | Whichever transaction gets the lock first wins; the other gets 409 | Order row lock |
| A product is deactivated after it was added to a cart | Checkout refuses the line and names the SKU | Checkout availability check |
| A price changes between browsing and checkout | The order uses the price read inside the transaction, and the customer sees the final totals on the confirmation screen before paying | Checkout pricing |
| A quotation expires while the customer is converting it | The conversion is refused and the quotation moves to `EXPIRED` | Conversion transaction |
| The same quotation is converted twice | The second attempt fails on the unique index on `sales_order.quotation_id` | Database constraint |
| A paid order is cancelled | Stock restored, one refund per completed payment created and completed, invoice voided, all in one transaction | Cancellation transaction |
| Two partial refunds race for the same balance | They serialise on the payment row; the second sees the reduced balance and is refused if it no longer fits | Payment row lock and `ck_payment_refunded_amount_range` |
| A refund request is retried | The idempotency key returns the original refund instead of creating a second one | `uq_refund_idempotency` |
| A refund fails after the invoice was voided | The refund row records `FAILED` and the money record is unchanged; the invoice stays void | Refund status rules |
| A refresh token is replayed | That session is revoked and the holder of that device must sign in again; other devices keep working | Rotation transaction in section 8 |
| Two clients refresh at once with one token | The second is treated as a replay and ends that session; the client prevents it with a single-flight refresh shared across tabs | Rotation transaction and the client queue |
| A delivered order is cancelled | Refused. Cancelling a delivered order is a return, which v1.0 does not model | Service layer |
| The expiry job runs twice at the same time | The second run finds nothing to do, and the release index would reject a duplicate anyway | Status re-check and partial unique index |
| The invoice PDF is requested for a voided invoice | Rendered with the void marking, amounts unchanged | Billing read path |

## 12. Open points that touch these workflows

| # | Point | Effect on the workflows | Status |
| --- | --- | --- | --- |
| 1 | Whether a payment may be recorded before confirmation | **Answered, and the contract carries it**: a payment is recorded only against a `CONFIRMED` or `DELIVERED` order, `409 ORDER_STATE_CONFLICT` otherwise, and a second successful payment on a covered total is `409 PAYMENT_ALREADY_RECORDED`. Section 7.1 draws both guards. The rejection path therefore never holds a payment to refund. | **Accepted** (`AQ-01`, `API-065`, O4 in `architecture-overview.md`) |
| 2 | Whether a guest may build a browser-side cart | **Answered on 9 December 2026: yes, in the browser only**, merged at sign in as section 3.3 describes. No backend transaction changes. | **Accepted** (O3) |
| 3 | Whether the reservation stays in the design | If removed, workflow 2 becomes a validation step and the release paths disappear, but the double-sale guard goes with them | **Approved as designed** (database assumption A1, AD-09) |
| 4 | Whether a business account needs exactly one contact person or several | Workflow 8 assumes one, stored on the profile. Several would add a `customer_contact` table and change the application form and the review queue | **Answered 9 December 2026**: exactly one Contact Person per Business Customer for now (A-14) |
| 5 | Whether a customer may close their account with a pending order or an unpaid invoice | **Answered**: the closure is refused with `409 OBLIGATIONS_PENDING` naming the document, as a service check in the closure endpoint and not a constraint. The endpoint never cancels an order itself; the customer cancels first if they wish, then closes. Section 8.8 draws the flow (A-15, `API-018`) | **Accepted** |
| 6 | Whether an administrator must change their password at first sign-in | Adds one nullable column and a check in the sign-in service; no transaction changes | **Answered 9 December 2026**: the temporary password must be changed at first sign-in (A-16), and the column `account.password_changed_at` is approved (`AQ-05`) |
| 7 | Whether reading the audit trail is grantable to an ordinary administrator, and who may suspend an administrator | Decides whether `audit.read` enters the permission catalogue, and whether an administrator's status is a Super Admin capability. The read endpoint and its index are unchanged either way | **Answered 9 December 2026**: `audit.read` is delegable and every read is audited (A-18); only a Super Admin may suspend or deactivate an administrator, and only a Super Admin may reactivate a suspended customer (A-17) |
| 8 | Whether a reset or a sign-in checks an external compromised-password list | Adds an outbound call at reset time, and a privacy question about what is sent | **Answered 9 December 2026**: no external service; Django validators or an offline blocklist (A-19) |

**Package status: Approved by the project owner on 10 December 2026.**
