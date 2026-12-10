# ToolHub API Contract: Traceability Matrix

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `docs/api/api-traceability-matrix.md` |
| Package | API Contract Design Package v1.1.1 |
| Version | 1.1.1 |
| Status | **Approved by the project owner on 9 December 2026, as part of the complete API Contract** |
| Date | 9 December 2026 |
| Depends on | `api-contract-specification.md`, `api-data-models.md`, `api-authentication-authorization.md`, `api-error-handling.md`, `docs/use-cases/traceability-matrix.md`, `docs/project-management/toolhub-requirements-v2.md` section 8 |
| Scope | Every endpoint traced forward to its use case, rule, decision and table, and every use case and baseline rule traced back to the endpoints that satisfy it |

## 1. The identifier scheme

This document uses the identifiers the approved package already defines, and invents no requirement identifier.

| Identifier | Meaning | Source |
| --- | --- | --- |
| `API-nnn` | One API operation, from the register in `api-contract-specification.md` section 4 | This package |
| `DM-nn` | One JSON model | `api-data-models.md` |
| `UC-AA-nn` | One use case, `01` to `25` | `accounts-authentication-use-case-specification.md` |
| `RB-nn` | Rule `nn` of section 8 of the requirements baseline, which carries no identifiers of its own | `toolhub-requirements-v2.md` section 8, quoted as `RB-01` to `RB-28` per `traceability-matrix.md` section 7 |
| `D-nn`, `A-nn`, `C-nn` | A design decision, an owner answer, a resolved conflict | `decision-and-conflict-register.md` |
| `AQ-nn` | An unresolved API design question raised by this phase | `api-contract-specification.md` section 14 |
| `NFR-AA-nn` | A non-functional requirement proposed by the use case package | `accounts-authentication-use-case-specification.md` section 13 |

**No `FR-nn` exists and none is invented.** The baseline numbers its rules and its sections and nothing else, and `A-20` requires that citations keep using those numbers.

## 2. What the trace covers, stated before the matrices

| Question | Answer |
| --- | --- |
| How many operations does the contract define? | 84, in nine modules |
| How many trace to a use case? | 49. Every one of the 25 use cases is covered by at least one operation. The 49 is the count of distinct `API-nnn` identifiers named in those 25 rows, each counted once: an operation named by two use cases counts once, a use case row is not an operation, and non-API steps in a row are not counted. The other 35 of the 84 are the operations in the row below |
| How many trace only to baseline rules, decisions and workflows? | 35: catalog administration, inventory, orders, quotations, billing and part of administration. Those domains have no use case in the approved package, and their absence is deliberate, not an oversight: `accounts-authentication-use-case-specification.md` section 14.2 records "Confirm an order, respond to a quotation — Orders and Quotations domain, out of scope for this phase", and section 5.4 places the order and quotation invariants in the database design instead. The API contract specifies those operations because the architectural endpoint map and the baseline require them, and it traces them to `RB-nn`, to `key-workflows.md` and to the schema's transaction sections |
| Is any operation traced to nothing? | No. Every operation carries at least one of `UC-AA-nn` or `RB-nn`, and every one names a service function in `backend-modules.md` section 8 |
| Is any approved rule left with no operation? | No. 27 of the 28 baseline rules attach to named operations, and `RB-25` is the wire-format rule that every amount-bearing response obeys; section 5 shows the mapping, and section 9 lists what has no endpoint on purpose |

## 3. Forward matrix: every operation and what it satisfies

| ID | Method and path | Module | Use case | Baseline rules | Decisions | Tables | Audit action |
| --- | --- | --- | --- | --- | --- | --- | --- |
| API-001 | `POST /api/v1/auth/register/` | Authentication | UC-AA-01, UC-AA-02 | RB-07, RB-08, RB-21 | D-01, D-02, D-04, A-01, A-14 | `account`, `customer_profile`, `cart`, `language` | `ACCOUNT_REGISTERED` |
| API-002 | `POST /api/v1/auth/login/` | Authentication | UC-AA-04 | RB-28 | D-07, D-08, D-09, A-11 | `account`, `session`, `refresh_token`, `audit_log` | `SIGN_IN`, `SIGN_IN_FAILED` |
| API-003 | `POST /api/v1/auth/refresh/` | Authentication | UC-AA-07 | RB-28 | D-12, D-13, D-14, D-15, D-16, A-05, A-07 | `session`, `refresh_token`, `account` | — |
| API-004 | `POST /api/v1/auth/logout/` | Authentication | UC-AA-05 | RB-28 | D-10, D-45 | `session`, `refresh_token`, `audit_log` | `SIGN_OUT` |
| API-005 | `POST /api/v1/auth/logout-all/` | Authentication | UC-AA-06 | RB-28 | D-10, D-11, A-04 | `session`, `refresh_token`, `account`, `audit_log` | `SIGN_OUT_ALL` |
| API-006 | `GET /api/v1/auth/sessions/` | Authentication | UC-AA-08 | RB-28 | D-43, D-54, A-05 | `session` | — |
| API-007 | `DELETE /api/v1/auth/sessions/{id}/` | Authentication | UC-AA-09 | RB-28 | D-44, A-05 | `session`, `refresh_token`, `audit_log` | `SESSION_REVOKED_BY_OWNER` |
| API-008 | `POST /api/v1/auth/password/reset/` | Authentication | UC-AA-20 | RB-28 | D-41, A-06, C-08 | `account`, `account_token` | `PASSWORD_RESET_REQUESTED` |
| API-009 | `POST /api/v1/auth/password/reset/confirm/` | Authentication | UC-AA-20 | RB-28 | D-29, D-30, D-41, A-06, A-12 | `account`, `account_token`, `session`, `refresh_token`, `audit_log` | `PASSWORD_RESET_COMPLETED` |
| API-010 | `POST /api/v1/auth/email/change/` | Authentication | UC-AA-13 | RB-28 | D-31, A-06, A-12 | `account`, `account_token` | `EMAIL_CHANGE_REQUESTED` |
| API-011 | `POST /api/v1/auth/email/change/confirm/` | Authentication | UC-AA-13 | RB-28 | D-31, A-12 | `account`, `account_token`, `session`, `refresh_token`, `audit_log` | `EMAIL_CHANGED` |
| API-012 | `GET /api/v1/auth/me/` | Authentication | UC-AA-04, UC-AA-10 | RB-07 | D-25, A-11 | `account`, `customer_profile` | — |
| API-013 | `POST /api/v1/auth/password/change/` | Authentication | UC-AA-12 | RB-28 | D-29, D-30, A-04, A-12 | `account`, `session`, `refresh_token`, `audit_log` | `PASSWORD_CHANGED` |
| API-014 | `POST /api/v1/auth/admin/{id}/password-reset/` | Authentication | UC-AA-20 | RB-28 | D-42, A-18, C-08 | `account`, `account_token`, `audit_log` | `PASSWORD_RESET_BY_ADMIN` |
| API-015 | `POST /api/v1/auth/reactivate/` | Authentication | UC-AA-25 | RB-28 | A-11, A-15 | `account`, `audit_log` | `ACCOUNT_REACTIVATED_BY_CUSTOMER` |
| API-016 | `GET /api/v1/me/` | Profile | UC-AA-10, UC-AA-14 | RB-21 | D-25, D-32, A-01 | `account`, `customer_profile`, `language` | — |
| API-017 | `PATCH /api/v1/me/` | Profile | UC-AA-10, UC-AA-14 | RB-21 | D-25, D-32, D-33 | `account`, `customer_profile` | `PROFILE_UPDATED` |
| API-018 | `POST /api/v1/me/close/` | Profile | UC-AA-16 | RB-28 | D-35, D-36, A-15, A-24 | `account`, `session`, `refresh_token`, `audit_log` | `ACCOUNT_DEACTIVATED` |
| API-019 | `GET /api/v1/me/addresses/` | Profile | UC-AA-11 | RB-14 | D-27 | `address` | — |
| API-020 | `POST /api/v1/me/addresses/` | Profile | UC-AA-11 | RB-14 | D-27, D-28 | `address` | `ADDRESS_CREATED` |
| API-021 | `GET /api/v1/me/addresses/{id}/` | Profile | UC-AA-11 | RB-14 | D-27 | `address` | — |
| API-022 | `PATCH /api/v1/me/addresses/{id}/` | Profile | UC-AA-11 | RB-14 | D-27 | `address` | `ADDRESS_UPDATED` |
| API-023 | `DELETE /api/v1/me/addresses/{id}/` | Profile | UC-AA-11 | RB-14 | D-27, D-28 | `address` | `ADDRESS_DELETED` |
| API-024 | `POST /api/v1/me/business-application/` | Profile | UC-AA-02, UC-AA-03, UC-AA-15 | RB-21 | D-33, D-34, A-01, A-09, A-10 | `customer_profile`, `audit_log` | `BUSINESS_APPLICATION_SUBMITTED` |
| API-025 | `GET /api/v1/me/business-application/` | Profile | UC-AA-02, UC-AA-15 | RB-21 | A-01 | `customer_profile` | — |
| API-026 | `GET /api/v1/languages/` | Catalog | UC-AA-22 | RB-22 | D-46 | `language` | — |
| API-027 | `GET /api/v1/categories/` | Catalog | UC-AA-22 | RB-22 | D-46 | `category`, `category_translation` | — |
| API-028 | `GET /api/v1/categories/{id}/` | Catalog | UC-AA-22 | RB-22 | D-46 | `category`, `category_translation` | — |
| API-029 | `POST /api/v1/categories/` | Catalog | UC-AA-22 | RB-22 | D-46 | `category`, `category_translation` | `CATEGORY_CREATED` |
| API-030 | `PATCH /api/v1/categories/{id}/` | Catalog | UC-AA-22 | RB-22, RB-16 | D-46 | `category`, `category_translation` | `CATEGORY_UPDATED` |
| API-031 | `GET /api/v1/products/` | Catalog | UC-AA-22 | RB-01, RB-10, RB-11, RB-22 | D-46, D-47, A-13 | `product`, `product_translation`, `category`, `inventory` | — |
| API-032 | `GET /api/v1/products/{sku}/` | Catalog | UC-AA-22 | RB-01, RB-10, RB-11, RB-22 | D-46, D-47, A-13 | `product`, `product_translation`, `product_image`, `inventory` | — |
| API-033 | `POST /api/v1/products/` | Catalog | — | RB-01, RB-12, RB-19, RB-22, RB-23 | D-46 | `product`, `product_translation`, `inventory` | `PRODUCT_CREATED` |
| API-034 | `PATCH /api/v1/products/{sku}/` | Catalog | — | RB-01, RB-12, RB-16, RB-19 | D-46 | `product`, `product_translation` | `PRODUCT_UPDATED` |
| API-035 | `POST /api/v1/products/{sku}/images/` | Catalog | — | RB-22 | D-46 | `product_image` | `PRODUCT_IMAGE_ADDED` |
| API-036 | `PATCH /api/v1/products/{sku}/images/{id}/` | Catalog | — | RB-22 | D-46 | `product_image` | `PRODUCT_IMAGE_UPDATED` |
| API-037 | `DELETE /api/v1/products/{sku}/images/{id}/` | Catalog | — | RB-22 | D-46 | `product_image` | `PRODUCT_IMAGE_DELETED` |
| API-038 | `GET /api/v1/inventory/` | Inventory | — | RB-10, RB-15 | D-56, A-13 | `inventory`, `product`, `product_translation` | — |
| API-039 | `GET /api/v1/inventory/{sku}/` | Inventory | — | RB-10, RB-15 | D-56 | `inventory`, `stock_movement`, `product` | — |
| API-040 | `POST /api/v1/inventory/{sku}/adjustments/` | Inventory | — | RB-15, RB-13 | D-56 | `inventory`, `stock_movement`, `audit_log` | `STOCK_ADJUSTED` |
| API-041 | `GET /api/v1/inventory/movements/` | Inventory | — | RB-15, RB-16 | D-56 | `stock_movement`, `product` | — |
| API-042 | `GET /api/v1/cart/` | Cart | UC-AA-23, UC-AA-24 | RB-13 | D-49, D-59 | `cart`, `cart_item`, `product`, `inventory` | — |
| API-043 | `POST /api/v1/cart/items/` | Cart | UC-AA-23 | RB-10, RB-13 | D-48, D-49, D-59 | `cart`, `cart_item`, `product`, `inventory` | — |
| API-044 | `PATCH /api/v1/cart/items/{id}/` | Cart | UC-AA-23 | RB-10, RB-13 | D-48, D-59 | `cart_item`, `inventory` | — |
| API-045 | `DELETE /api/v1/cart/items/{id}/` | Cart | UC-AA-23 | RB-13 | D-48, D-59 | `cart_item` | — |
| API-046 | `POST /api/v1/cart/merge/` | Cart | UC-AA-24 | RB-10, RB-13, RB-15 | D-49, D-50, A-13, A-32 | `cart`, `cart_item`, `product`, `inventory` | — |
| API-047 | `POST /api/v1/orders/` | Orders | — | RB-01, RB-03, RB-04, RB-06, RB-13, RB-16, RB-19, RB-20, RB-24 | D-27, D-28, D-56, A-13 | `sales_order`, `sales_order_item`, `stock_movement`, `inventory`, `cart`, `cart_item`, `address`, `store_setting`, `audit_log` | `ORDER_PLACED` |
| API-048 | `GET /api/v1/orders/` | Orders | — | RB-14 | D-51 | `sales_order` | — |
| API-049 | `GET /api/v1/orders/{order_number}/` | Orders | — | RB-14, RB-16, RB-24 | D-51 | `sales_order`, `sales_order_item`, `invoice`, `payment` | — |
| API-050 | `POST /api/v1/orders/{order_number}/confirm/` | Orders | — | RB-03, RB-13, RB-15, RB-16, RB-19, RB-20, RB-24 | D-56 | `sales_order`, `stock_movement`, `inventory`, `invoice`, `invoice_item`, `audit_log` | `ORDER_CONFIRMED` |
| API-051 | `POST /api/v1/orders/{order_number}/reject/` | Orders | — | RB-03, RB-15 | D-56 | `sales_order`, `stock_movement`, `inventory`, `audit_log` | `ORDER_REJECTED` |
| API-052 | `POST /api/v1/orders/{order_number}/cancel/` | Orders | — | RB-15, RB-16, RB-26 | D-56, A-15 | `sales_order`, `stock_movement`, `inventory`, `invoice`, `payment`, `refund`, `audit_log` | `ORDER_CANCELLED` |
| API-053 | `POST /api/v1/orders/{order_number}/deliver/` | Orders | — | RB-16 | D-56 | `sales_order`, `audit_log` | `ORDER_DELIVERED` |
| API-054 | `POST /api/v1/quotations/` | Quotations | — | RB-01, RB-02, RB-05, RB-13 | D-53, A-10 | `quotation`, `quotation_item`, `product`, `store_setting` | `QUOTATION_SUBMITTED` |
| API-055 | `GET /api/v1/quotations/` | Quotations | — | RB-14 | D-51, D-53 | `quotation` | — |
| API-056 | `GET /api/v1/quotations/{quotation_number}/` | Quotations | — | RB-02, RB-14 | D-51, D-53 | `quotation`, `quotation_item` | — |
| API-057 | `POST /api/v1/quotations/{quotation_number}/respond/` | Quotations | — | RB-02, RB-13, RB-19, RB-20 | D-57 | `quotation`, `quotation_item`, `store_setting`, `audit_log` | `QUOTATION_RESPONDED` |
| API-058 | `POST /api/v1/quotations/{quotation_number}/convert/` | Quotations | — | RB-01, RB-02, RB-03, RB-04, RB-13 | D-57 | `quotation`, `quotation_item`, `sales_order`, `sales_order_item`, `stock_movement`, `inventory` | `QUOTATION_CONVERTED` |
| API-059 | `POST /api/v1/quotations/{quotation_number}/cancel/` | Quotations | — | RB-02 | D-53 | `quotation`, `audit_log` | `QUOTATION_CANCELLED` |
| API-060 | `POST /api/v1/quotations/{quotation_number}/reject/` | Quotations | — | RB-02 | D-53 | `quotation`, `audit_log` | `QUOTATION_REJECTED` |
| API-061 | `GET /api/v1/invoices/` | Billing | — | RB-14, RB-16 | D-51 | `invoice` | — |
| API-062 | `GET /api/v1/invoices/{invoice_number}/` | Billing | — | RB-14, RB-16, RB-20, RB-24 | D-60 | `invoice`, `invoice_item` | — |
| API-063 | `GET /api/v1/invoices/{invoice_number}/pdf/` | Billing | — | RB-16, RB-24 | D-60, O6 | `invoice`, `invoice_item` | — |
| API-064 | `GET /api/v1/orders/{order_number}/payments/` | Billing | — | RB-14, RB-27 | O4 | `payment` | — |
| API-065 | `POST /api/v1/orders/{order_number}/payments/` | Billing | — | RB-17, RB-18, RB-27 | O4, A-33 | `payment`, `sales_order`, `audit_log` | `PAYMENT_RECORDED` |
| API-066 | `GET /api/v1/payments/{payment_id}/refunds/` | Billing | — | RB-26, RB-27 | A-33 | `refund`, `payment` | — |
| API-067 | `POST /api/v1/payments/{payment_id}/refunds/` | Billing | — | RB-26, RB-27 | A-33, AD-27 | `refund`, `payment`, `audit_log` | `REFUND_REQUESTED` |
| API-068 | `POST /api/v1/refunds/{refund_number}/process/` | Billing | — | RB-26, RB-27 | A-33 | `refund`, `payment`, `sales_order`, `audit_log` | `REFUND_PROCESSED` |
| API-069 | `GET /api/v1/admin/dashboard/summary/` | Administration | — | RB-03 | D-51 | `sales_order`, `quotation`, `inventory`, `payment`, `refund` | — |
| API-070 | `GET /api/v1/customers/` | Administration | UC-AA-03 | RB-14 | D-51 | `account`, `customer_profile` | — |
| API-071 | `GET /api/v1/customers/{id}/` | Administration | UC-AA-03 | RB-14 | D-51 | `account`, `customer_profile`, `address`, `sales_order`, `quotation` | — |
| API-072 | `PATCH /api/v1/customers/{id}/` | Administration | UC-AA-03, UC-AA-16 | RB-28 | A-11, A-15, A-17 | `account`, `session`, `refresh_token`, `audit_log` | `CUSTOMER_STATUS_CHANGED` |
| API-073 | `GET /api/v1/admin/business-applications/` | Administration | UC-AA-03 | RB-21 | A-01, A-09 | `customer_profile`, `account` | — |
| API-074 | `POST /api/v1/admin/business-applications/{id}/approve/` | Administration | UC-AA-03 | RB-21 | A-01, A-09, D-37 | `customer_profile`, `audit_log` | `BUSINESS_APPLICATION_APPROVED` |
| API-075 | `POST /api/v1/admin/business-applications/{id}/reject/` | Administration | UC-AA-03 | RB-21 | A-01, A-10, D-37 | `customer_profile`, `audit_log` | `BUSINESS_APPLICATION_REJECTED` |
| API-076 | `GET /api/v1/admin/accounts/` | Administration | UC-AA-17, UC-AA-19 | RB-09 | D-20, D-21, A-17 | `account`, `admin_permission` | — |
| API-077 | `POST /api/v1/admin/accounts/` | Administration | UC-AA-17 | RB-09 | D-20, D-21, A-16, A-04 | `account`, `audit_log` | `ADMIN_ACCOUNT_CREATED` |
| API-078 | `PATCH /api/v1/admin/accounts/{id}/` | Administration | UC-AA-19 | RB-28 | D-38, D-39, D-40, A-11, A-17 | `account`, `session`, `refresh_token`, `audit_log` | `ADMIN_STATUS_CHANGED` |
| API-079 | `GET /api/v1/admin/accounts/{id}/permissions/` | Administration | UC-AA-18 | RB-09 | D-22, D-23, D-24, A-03, A-18 | `admin_permission`, `account` | `ADMIN_PERMISSIONS_READ` |
| API-080 | `PUT /api/v1/admin/accounts/{id}/permissions/` | Administration | UC-AA-18 | RB-09 | D-22, D-23, D-24, A-03 | `admin_permission`, `audit_log` | `ADMIN_PERMISSIONS_REPLACED` |
| API-081 | `GET /api/v1/admin/audit-log/` | Administration | UC-AA-21 | RB-28 | D-37, A-02, A-18, C-02 | `audit_log` | `AUDIT_LOG_READ` |
| API-082 | `GET /api/v1/admin/settings/` | Administration | — | RB-06, RB-19, RB-20 | O5 | `store_setting` | — |
| API-083 | `PATCH /api/v1/admin/settings/` | Administration | — | RB-06, RB-19, RB-20 | O5 | `store_setting`, `audit_log` | `SETTINGS_CHANGED` |
| API-084 | `GET /api/v1/health/` | Administration | — | — | — | — | — |

**Reading the columns.** `Use case` is empty for the 35 operations whose domain has no use case in the approved package. `Baseline rules` cites section 8 rule numbers, never an invented identifier. `Decisions` cites the `D`, `A` and `C` records that govern the operation, and `AQ` where a question blocks part of it. `Tables` names the tables the operation reads or writes, all of which are owned by the module in the next column (`backend-modules.md` section 5). `Audit` names the `audit_log.action` value, or is empty for a read that is not itself audited.

## 4. Use case coverage: 25 of 25

| Use case | Title | Operations |
| --- | --- | --- |
| UC-AA-01 | Register an Individual Customer Account | API-001 |
| UC-AA-02 | Register a Business Customer Account | API-001, API-024, API-025 |
| UC-AA-03 | Review a Business Customer Registration | API-024, API-070, API-071, API-072, API-073, API-074, API-075 |
| UC-AA-04 | Sign In | API-002, API-012 |
| UC-AA-05 | Sign Out of the Current Device | API-004 |
| UC-AA-06 | Sign Out of All Devices | API-005 |
| UC-AA-07 | Refresh the Access Token | API-003 |
| UC-AA-08 | View Active Sessions | API-006 |
| UC-AA-09 | Revoke a Session | API-007 |
| UC-AA-10 | Manage Personal Profile | API-012, API-016, API-017 |
| UC-AA-11 | Manage the Address Book | API-019, API-020, API-021, API-022, API-023 |
| UC-AA-12 | Change Password | API-013 |
| UC-AA-13 | Change Email Address | API-010, API-011 |
| UC-AA-14 | Manage Business Account Information | API-016, API-017 |
| UC-AA-15 | Submit a Business Upgrade Request | API-024, API-025 |
| UC-AA-16 | Close Account | API-018, API-072 |
| UC-AA-17 | Create an Administrator Account | API-076, API-077 |
| UC-AA-18 | Manage Administrator Permissions | API-079, API-080 |
| UC-AA-19 | Suspend or Reactivate an Administrator Account | API-076, API-078 |
| UC-AA-20 | Recover Administrator Access | API-008, API-009, API-014 |
| UC-AA-21 | Review the Administrative Audit Trail | API-081 |
| UC-AA-22 | Browse the Public Catalog as a Guest | API-026, API-027, API-028, API-029, API-030, API-031, API-032 |
| UC-AA-23 | Manage the Guest Cart | API-042, API-043, API-044, API-045 |
| UC-AA-24 | Merge the Guest Cart at Sign-In | API-042, API-046 |
| UC-AA-25 | Customer Self-Reactivation | API-015 |

**No use case is uncovered, and none is served by a speculative operation.** Where a use case names a path that differs from the map, the operation follows the map and the divergence is recorded as finding F-9 or F-10 in `api-contract-specification.md` section 12.

## 5. Baseline rule coverage: 28 of 28

| Rule | Subject | Operations |
| --- | --- | --- |
| RB-01 | Same prices for all customers | API-031, API-032, API-033, API-034, API-047, API-054, API-058 |
| RB-02 | Bulk purchases through RFQ | API-054, API-056, API-057, API-058, API-059, API-060 |
| RB-03 | Admin confirms before stock is deducted | API-047, API-050, API-051, API-058, API-069 |
| RB-04 | Creating an order does not deduct stock | API-047, API-058 |
| RB-05 | RFQs never deduct inventory | API-054 |
| RB-06 | Fixed or zero shipping fee | API-047, API-082, API-083 |
| RB-07 | Public registration creates a Customer | API-001, API-012 |
| RB-08 | Admin cannot be chosen at registration | API-001 |
| RB-09 | Admin accounts created by authorised administrators | API-076, API-077, API-079, API-080 |
| RB-10 | Customers see real stock quantities | API-031, API-032, API-038, API-039, API-043, API-044, API-046 |
| RB-11 | Guests see no prices or stock | API-031, API-032 |
| RB-12 | SKU is unique | API-033, API-034 |
| RB-13 | Backend calculations are authoritative | API-040, API-042, API-043, API-044, API-045, API-046, API-047, API-050, API-054, API-057, API-058 |
| RB-14 | Customers reach only their own records | API-019, API-020, API-021, API-022, API-023, API-048, API-049, API-055, API-056, API-061, API-062, API-064, API-070, API-071 |
| RB-15 | Inventory never becomes negative | API-038, API-039, API-040, API-041, API-046, API-050, API-051, API-052 |
| RB-16 | Historical data does not change | API-030, API-034, API-041, API-047, API-049, API-050, API-052, API-053, API-061, API-062, API-063 |
| RB-17 | Simulated payment is enough | API-065 |
| RB-18 | No card data is stored | API-065 |
| RB-19 | Prices exclude tax; VAT separate; rate is configuration | API-033, API-034, API-047, API-050, API-057, API-082, API-083 |
| RB-20 | VAT rate snapshotted per document | API-047, API-050, API-057, API-062, API-082, API-083 |
| RB-21 | Business accounts carry company data | API-001, API-016, API-017, API-024, API-025, API-073, API-074, API-075 |
| RB-22 | Translation table, not duplicated columns | API-026, API-027, API-028, API-029, API-030, API-031, API-032, API-033, API-035, API-036, API-037 |
| RB-23 | SKU is a string, not a numeric key | API-033 |
| RB-24 | Every order and invoice line stores its sold price | API-047, API-049, API-050, API-062, API-063 |
| RB-25 | Fixed-precision decimals everywhere | Every operation that returns or accepts an amount, through the `money` and `vat_rate` types (`api-data-models.md` section 2) |
| RB-26 | Refunds full or partial, never above the paid amount | API-052, API-066, API-067, API-068 |
| RB-27 | Order, payment and refund states are distinct | API-064, API-065, API-066, API-067, API-068 |
| RB-28 | Sessions revocable, refresh tokens single use | API-002, API-003, API-004, API-005, API-006, API-007, API-008, API-009, API-010, API-011, API-013, API-014, API-015, API-018, API-072, API-078, API-081 |

**Five rules need a word beyond the table.** `RB-01` (same prices for every customer) is served by the catalog reads and by every operation that produces a price, because the contract has no per-customer price anywhere: a price that varies by customer would be a field, and no model has one. `RB-25` (fixed-precision decimals) constrains the wire format rather than a behaviour, so it attaches to no single operation; it is asserted once by the `money` and `vat_rate` types in `api-data-models.md` section 2 and by the money test obligation in section 10. `RB-13` (the backend computes every total) is enforced on every write that produces an amount, and the check constraints on `sales_order`, `invoice`, `quotation` and their lines are the second line of defence. `RB-14` (a customer reaches only their own records) is enforced on every customer-owned operation through the queryset rule, not only on the ones that read a document by identifier. `RB-28` (revocable sessions, single-use refresh tokens) reaches every authenticated operation through the session check, which is why it names more operations than any other rule.

## 6. Decisions and answers that shape the API

| Record | What it decides | Operations it shapes |
| --- | --- | --- |
| `D-01` to `D-04`, `A-01` | Registration creates one account and one profile; business approval is a profile field | API-001, API-024, API-025, API-074, API-075 |
| `A-05`, `D-12` to `D-16`, `RB-28` | Session per device, rotating single-use refresh token, revocable | API-002 to API-007 |
| `A-11` | Three account states | API-002, API-015, API-018, API-072, API-078 |
| `A-04`, `C-06` | `token_version` invalidates live access tokens | API-005, API-009, API-011, API-013, API-018, API-072, API-078 |
| `A-15`, `D-35`, `D-36` | Closure is deactivation, refused while obligations exist | API-018 |
| `A-16` | First sign-in must change the temporary password | API-077, API-002, API-012, API-013, and the approved `AQ-05` |
| `A-17` | Only a Super Admin suspends or deactivates an administrator | API-072, API-078 |
| `A-18`, `C-02` | `audit_log` is central and append-only; the read is grantable and audited | API-079, API-081 |
| `A-32`, `D-48`, `D-49`, `D-50` | A guest cart is browser-side and merged at sign-in | API-042 to API-046 |
| `D-27`, `D-28` | Several addresses, one default, snapshot on the order | API-019 to API-023, API-047 |
| `D-53` | Approval grants a channel, not a price | API-054, API-058 |
| `D-56` | Reserve at placement, deduct at confirmation, available = on hand minus reserved | API-038, API-040, API-047, API-050 |
| `D-57` | A quotation becomes an order at the quoted prices | API-058 |
| `D-58` | Super Admin is `is_superuser` on an `ADMIN` account | API-076 to API-080 |
| `D-59` | The cart belongs to the customer, not the session | API-042 to API-046 |
| `D-60` | Invoice immutability and the void rule | API-052, API-062, API-063 |
| `C-08`, `A-06` | Email is a real dependency; tokens are single use and hashed | API-008 to API-011, API-014 |

**Every `A` answer that names an endpoint behaviour appears in this table.** A reader can start from an owner answer and reach the operations it governs without reading the endpoint register.

## 7. Table coverage

| Table | Exposed by | Never exposed as |
| --- | --- | --- |
| `account` | API-012, API-016, API-067, API-070 to API-078 | A writable resource: no endpoint creates a customer account except API-001, and no endpoint writes `role` except API-077 |
| `customer_profile` | API-016, API-017, API-024, API-025, API-070 to API-075 | A second account per person (`AD-04`) |
| `address` | API-019 to API-023 | A copy on an order: the order holds `ship_*` columns |
| `language` | API-026 | — |
| `category`, `category_translation` | API-027 to API-030 | — |
| `product`, `product_translation` | API-031 to API-034 | A price on a guest response |
| `product_image` | API-031, API-032, API-035 to API-037 | An executable file (`authentication-authorization.md` section 8.5) |
| `inventory` | API-038 to API-041, and as a computed availability on the catalog | A writable quantity outside API-040 and the order transactions |
| `stock_movement` | API-039, API-041 | A writable or deletable ledger |
| `cart`, `cart_item` | API-042 to API-046 | A server-side guest cart (`D-52`) |
| `sales_order`, `sales_order_item` | API-047 to API-053 | An editable document after confirmation |
| `invoice`, `invoice_item` | API-061 to API-063 | An editable document after issue (`RB-16`) |
| `payment` | API-064, API-065 | A stored card value (`RB-18`) |
| `quotation`, `quotation_item` | API-054 to API-060 | A stock reservation (`RB-05`) |
| `refund` | API-066 to API-068 | A refund above the balance (`RB-26`) |
| `store_setting` | API-082, API-083 | A per-document override: the rate is snapshotted, not referenced |
| `session` | API-006, API-007 | A raw refresh token or a raw user agent |
| `refresh_token` | Nothing | Never returned, in any shape |
| `account_token` | Nothing | Never returned; consumed by the endpoint that owns it |
| `admin_permission` | API-076, API-079, API-080 | A grant of a Super Admin capability |
| `audit_log` | API-081 | A writable, updatable or deletable row |

**Three tables are never exposed**, and that is the point of them: a token table that can be read is a token table that can be replayed.

## 8. Mechanical verification

| # | Check | Result |
| --- | --- | --- |
| 1 | Every `API-nnn` in the register appears in the contract document, in the actor matrix, in the error index and in the forward trace below; the six operations that exchange no JSON model are named in `api-data-models.md` section 17 | Passed, 84 of 84 |
| 2 | No duplicate path-and-method pair | Passed, 84 unique pairs |
| 3 | Every `DM-nn` cited by an endpoint exists in `api-data-models.md` | Passed |
| 4 | Every error code cited by an endpoint is registered in `api-error-handling.md` section 4 | Passed |
| 5 | Every audit action cited by an endpoint appears in the register in `api-authentication-authorization.md` section 8 | Passed |
| 6 | Every `UC-AA-nn` cited exists in the catalogue, and every one of the 25 is covered | Passed |
| 7 | Every `RB-nn` cited is between 01 and 28, and every one of the 28 is covered: 27 by named operations and `RB-25` by the `money` type across every amount-bearing response | Passed, 28 of 28 |
| 8 | Every `D`, `A` and `C` record cited exists in the register | Passed |
| 9 | Every table named by an endpoint exists in `database-schema.md` | Passed, all 27 tables accounted for |
| 10 | Every endpoint names a module that owns the tables it touches | Passed against `backend-modules.md` section 5 |
| 11 | Every endpoint maps to a service function in `backend-modules.md` section 8, or is a read served directly by a selector | Passed |
| 12 | The counts in the five documents agree: 84 operations, 81 models, 48 error codes, 17 of 17 questions decided | Passed |

## 9. What has no endpoint, and why

| Item | Why there is no endpoint | Where it is recorded |
| --- | --- | --- |
| A legal company information change request and its review | The flow is deferred by the owner's decision, so there is no table to specify an endpoint against, and no endpoint is invented | `AQ-06`; `customers.legal.review` in the catalogue therefore gates nothing until a future change request adds the storage and the flow |
| Reservation expiry (`orders.expire_reservations`) | A scheduled job, not a client goal | `database-schema.md` section 4.4 |
| Quotation expiry (`quotations.expire_lapsed`) | A scheduled job | `database-schema.md` section 4.5, `api-contract-specification.md` section 6.2 |
| The Django admin site | Development only, for superusers (`architecture-overview.md` O8) | Not part of `/api/v1/` |
| A refresh-token list, an account-token list | Reading a token table is a replay risk; the session list is the customer-facing view | `api-authentication-authorization.md` section 11 |
| A delete for an account, a product with history, an order, an invoice | Deactivation or void, never deletion (`RB-16`, `D-36`, NFR-AA-14) | `api-contract-specification.md` section 9 |
| A restock on refund | Restocking is a separate `ADMIN_ADJUSTMENT` (`S17`) | `api-contract-specification.md` section 5.4 |
| Returns | Out of v1.0 scope; the schema holds what a return would need | `database-schema.md` section 3.14 |

## 10. Test obligations this trace creates

The matrix is only useful if it becomes assertions. These are the obligations it places on the implementation phase, one line per class of rule.

| Class | Obligation | Source |
| --- | --- | --- |
| Actor matrix | One permission-class test per row of `api-authentication-authorization.md` section 5, including the `N` and `O` rows | 84 rows |
| Object scoping | A second customer receives `404` on every customer-owned document endpoint | `RB-14`, section 5 rows marked `O` |
| Guest field omission | A guest response has no `price` key, not a null one | `RB-11`, NFR-AA-15 |
| Role field refusal | A payload carrying `role`, `is_staff` or a price is refused, on every create and update | `RB-08`, `RB-09`, `RB-13` |
| State transitions | One test per row of the two transition tables in `api-contract-specification.md` section 6, including every refused transition | 20 rows |
| Idempotency | One test per row of the idempotency table, section 7 | 10 rows |
| Error register | One test per code in `api-error-handling.md` section 4, asserting the status and the code | 48 codes |
| Audit | One test per audited action asserting exactly one row, and none when the transaction rolls back | `NFR-AA-08` |
| Money | Every amount asserted as a two-decimal string, never a number | `RB-25` |
| Snapshots | Changing a product price leaves an issued order and invoice unchanged | `RB-16`, `RB-24` |
| Thresholds | The stock, refund, VAT and session limits are asserted at the boundary | `RB-15`, `RB-26`, `RB-19`, `RB-28` |

## 11. Status

The trace is complete for the operations the contract defines, and it is complete for the approved package it serves: 25 of 25 use cases and 28 of 28 baseline rules are covered by at least one operation.

It **is** a statement that the API is approved: the project owner approved the complete package on 9 December 2026. All seventeen questions are decided, and the two database revisions the package depended on are approved as well: `AQ-05` (section 14.3 of the contract) and `AQ-17`, the `account_token` purpose value (section 14.5). The trace covers 84 operations, 25 of 25 use cases and 28 of 28 baseline rules.

**Document status: Approved (project owner, 9 December 2026). Package status: Approved.**
