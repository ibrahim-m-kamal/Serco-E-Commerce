# ToolHub Use Cases: Accounts and Authentication

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Package | Use Case Design Package (Accounts and Authentication) |
| Version | 1.4 |
| Status | **Approved** by the project owner on 10 December 2026, at version 1.4 after the independent review of the same day |
| Date | 10 December 2026 |
| Phase | Use Case Design and Review, Accounts and Authentication domain |
| Baseline | Requirements baseline V3 (as quoted in `docs/database/database-schema.md` section 13), Database Design Package v1.2 (revision 8), Architecture Design Package v1.3.1 (AD-01 to AD-43) |
| Scope | Documentation and analysis only. No application code, no migration, no SQL, no API implementation. |

## What is in this package

| # | Artifact | File | What it answers |
| --- | --- | --- | --- |
| A | Use Case Specification | `accounts-authentication-use-case-specification.md` | What each user goal is, who performs it, what happens on the happy path and on every failure path, and which rules and decisions each use case depends on |
| B | Use Case Diagrams | `use-case-diagrams.md` | The same scope as UML use case diagrams, in Mermaid, with the actors, the include and extend relationships and the four subdomain splits |
| C | Authorization and Permission Matrix | `permission-matrix.md` | Who may do what, separating authentication, authorization, business eligibility and account status |
| D | Requirements Traceability | `traceability-matrix.md` | Which requirement, decision and database entity each use case rests on, what is uncovered, and a proposed identifier scheme |
| E | Decision and Conflict Register | `decision-and-conflict-register.md` | Every design decision applied, the project owner's twenty answers of 9 December 2026, every conflict with the earlier packages and how each was resolved, and the independent review of 10 December 2026 with every finding and its correction |
| F | Decision to Change Map | `decision-change-map.md` | Where each answer landed: file, section, table, column, constraint and index, plus every placeholder that was replaced |

## How to read it

1. Start with the specification, section 2, for the actors and the four things that are easy to confuse: account, profile, role and business approval status.
2. Read the use case catalogue in section 4. It is one table, twenty five rows, and it is the index into everything else.
3. Read the group you care about. Section 5 holds the cross-cutting behaviour that applies to every use case, so a use case does not repeat it.
4. Open the diagrams next to the specification, not instead of it. The diagrams are a view of the specification and carry the same identifiers.
5. Read the decision register before proposing a change to the schema or the architecture. It records what was decided and why, and section 4.1 gives the status of every question.
6. Read the decision to change map when you need to find a specific change. It names the file, the section and, for a schema change, the table, column, type, constraint and index.

## Conventions

The package follows the conventions the repository already uses in `docs/database/` and `docs/architecture/`:

- A metadata table at the top of every document, with the same fields.
- Numbered sections, tables rather than prose lists where the content is tabular.
- Stable identifiers for everything that is referenced across documents.
- Diagrams as Mermaid source inside the markdown, with the markdown treated as authoritative. This matches `docs/architecture/system-diagrams.md`, which states that the Mermaid source wins if a rendering disagrees with it.
- Every claim about the schema cites a table or a section of `docs/database/database-schema.md`; every claim about behaviour cites a section of the architecture package.

## Identifiers used across the package

| Prefix | Meaning | Where it is defined |
| --- | --- | --- |
| `UC-AA-nn` | Use case, Accounts and Authentication domain | Specification, section 4 |
| `D-nn` | Design decision taken in this package | Decision register, section 2 |
| `C-nn` | Conflict between this phase's requirements and an earlier approved document. C-01 to C-11 are all resolved | Decision register, section 3 |
| `Q-nn` | Question for the project owner. Q-01 to Q-15 are all answered | Decision register, section 4 |
| `A-nn` (answer) | The project owner's answer of 9 December 2026 | Decision register, section 2.2 |
| `R-n` | Rule n of the requirements baseline V3, section 8, as quoted in `database-schema.md` section 13 | `docs/database/database-schema.md` |
| `AD-nn` | Architecture decision record | `docs/architecture/architecture-decisions.md` |
| `A-n` (database) | Database assumption, A1 to A47 | `docs/database/database-schema.md` section 9 |
| `O-n` | Architecture open point | `docs/architecture/architecture-overview.md` section 12 |
| `F-n` | Finding requiring review | `docs/architecture/architecture-overview.md` section 13 |
| `NFR-AA-nn` | Non functional requirement referenced by this package. **Proposed here**, because the repository carries no NFR identifiers | Specification, section 13 |
| `AQ-nn` | Decision taken in the approved API contract package | `docs/api/api-contract-specification.md` section 13 |
| `RF-nn` | Finding of the independent review of 10 December 2026 | Decision register, section 7 |

`D-nn`, `C-nn`, `Q-nn`, `RF-nn` and `NFR-AA-nn` are new identifiers created by this package. `R-n`, `AD-nn`, `A-nn`, `AQ-nn`, `O-n` and `F-n` are references to text that already exists in the repository. No requirement identifier has been invented and presented as the project's own; `traceability-matrix.md` section 6 explains the gap and recommends a scheme.

## What this package deliberately does not do

- It does not redesign the database or the architecture on its own authority. Where a requirement could not be met by the design as it stood, the gap was recorded as a conflict with the evidence; the project owner then decided each one, and the database and architecture packages were updated to carry the decisions rather than this package quietly patching around them.
- It does not specify API contracts. Likely operations are named where they already exist in `api-architecture.md` section 9, and marked as proposed where they do not.
- It does not design Orders, Inventory, Quotations or Billing. Those appear only where an Accounts and Authentication rule depends on them.
- It does not start UI or UX design.

## Status

Every document in this package is **Approved** by the project owner on 10 December 2026, at version 1.4, so the three packages agree: this one, the architecture package and the approved API contract. The five product questions this package carried are answered and recorded in section 4.1 of the decision register: one contact person per business account (`A-14`), closure refused while an order or an invoice is outstanding (`A-15`), a forced password change at an administrator's first sign-in (`A-16`), the audit read delegable to an ordinary administrator and every read audited (`A-18`), and no external compromised-password service (`A-19`). Nothing in this package is waiting on an answer.

The independent review of 10 December 2026 checked every document against the approved contract and architecture rather than against this package's own summary of them, and raised thirty-two findings: one critical, ten major, nineteen minor and two observations. Thirty-one are corrected at version 1.4 and recorded in the decision register's section 7, and one is referred to the architecture and contract packages because the contradiction is in their text, not in this one: `authentication-authorization.md` section 2 says the access token carries no session identifier while its section 17 requires one, and the API-014 row of the contract carries a sentence against `AQ-07`. Nothing in this package depends on either being resolved, because both are followed in their approved form, and both were corrected in their own packages on the owner's instruction of 10 December 2026.
