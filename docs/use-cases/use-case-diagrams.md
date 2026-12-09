# ToolHub Use Case Diagrams: Accounts and Authentication

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `use-case-diagrams.md` |
| Package | Use Case Design Package (Accounts and Authentication) v1.4 |
| Version | 1.4 |
| Status | **Approved** by the project owner on 10 December 2026, at version 1.4 after the independent review recorded in `decision-and-conflict-register.md` section 7 |
| Date | 10 December 2026 |
| Diagrams | 6 UML use case diagrams |
| Notation | UML 2.5 use case diagrams, written in PlantUML |
| Rendering | PlantUML 1.2024 or later, from the source blocks in this file |
| Scope | Accounts and Authentication only. Documentation, no implementation. |

## How to read this document

Each section holds one diagram as PlantUML source, followed by a short statement of what it shows and what it deliberately leaves out. The source in this file is authoritative. If a rendering disagrees with the source, the source is correct, which is the same rule `docs/architecture/system-diagrams.md` applies to its Mermaid diagrams.

**Why PlantUML and not Mermaid.** The repository's existing diagrams are Mermaid, and that convention is kept everywhere Mermaid can express the diagram. Mermaid has no use case diagram type: it has flowcharts, sequence diagrams, class diagrams, state diagrams, entity relationship diagrams and several chart types, but nothing that draws actors, a system boundary and use case ellipses with include and extend relationships. Drawing a use case diagram as a flowchart would produce something that reads as a flowchart and would not satisfy a reviewer looking for UML use case notation. PlantUML is the same kind of artefact as Mermaid in every respect that matters here: plain text, committed to the repository, diffable, and rendered by a tool rather than drawn by hand.

To render, use the PlantUML jar, the PlantUML extension for Visual Studio Code, or any PlantUML server. For example:

```text
java -jar plantuml.jar -tpng use-case-diagrams.md
```

PlantUML reads the fenced `plantuml` blocks in a markdown file and renders one image per block.

**Notation used.**

| Element | PlantUML | Meaning here |
| --- | --- | --- |
| Actor | `actor "Customer" as C` | A role played by a person or an external system interacting with ToolHub |
| Use case | `usecase "UC-AA-01 Register..." as UC01` | A goal an actor pursues, identified exactly as in the specification |
| System boundary | `rectangle "..." { }` | The Accounts and Authentication scope |
| Association | `C --> UC01` | The actor participates in the use case |
| Include | `UC12 ..> UC06 : <<include>>` | The base use case always executes the included behaviour |
| Extend | `UC24 ..> UC04 : <<extend>>` | The extending use case runs optionally, at an extension point of the base |
| Generalization | `Customer <|-- BusinessCustomer` | The specialized actor can do everything the general actor can, and more |

## 1. Actors and generalization

| Actor | Generalizes | Why |
| --- | --- | --- |
| Guest | nothing | An anonymous context. No row, no role, no session. It interacts with the system, so it is an actor, but it is never stored (specification section 2.2). |
| Customer | nothing | The base actor for anyone with `role = 'CUSTOMER'`. It owns the shared customer baseline. |
| Business Customer | Customer | A business customer **is a** customer and can do everything a customer can, plus business goals once approved. UML generalization is the correct relationship: it inherits every Customer association and adds its own. |
| Admin | nothing | `role = 'ADMIN'` with `is_staff = true`. |
| Super Admin | Admin | A Super Admin **is an** administrator and can do everything an administrator can, plus governance goals. This is exactly the shape `AD-05` describes: Super Admin is an elevation on an Admin, not a third role. |
| React client | nothing | A system actor. It performs the refresh and session bookkeeping that no person triggers directly (specification UC-AA-07). |
| Scheduler | nothing | Not used in this package. The reservation expiry job is an Orders concern, and it is named here only so that a reader does not look for it. |

**What is deliberately not an actor.** The business approval status is a state of the Business Customer actor, not three actors. An actor is a role someone plays, and the same person plays the same role before and after approval; what changes is which goals they may reach, which is what the permission matrix records. Modelling `PendingBusinessCustomer`, `ApprovedBusinessCustomer` and `RejectedBusinessCustomer` as three actors would misrepresent a stored status as an identity, which is the confusion `permission-matrix.md` is written to prevent.

## 2. Diagram 0: actors, packages and the whole scope

Shows the six actors, the two actor generalizations, and the five use case packages this document splits the scope into. It is the map for the five detailed diagrams that follow.

```plantuml
@startuml Diagram-0-overview
left to right direction
skinparam packageStyle rectangle

actor "Guest" as Guest
actor "Customer" as Customer
actor "Business Customer" as Business
actor "Admin" as Admin
actor "Super Admin" as SuperAdmin
actor "React client" as Client

Customer <|-- Business
Admin <|-- SuperAdmin

rectangle "ToolHub Accounts and Authentication" {
  usecase "Group 1\nRegistration and\naccount management\n(Diagram 1)" as G1
  usecase "Groups 2 and 3\nLogin, logout, tokens\nand sessions\n(Diagram 2)" as G2
  usecase "Group 5\nCustomer profile\nmanagement\n(Diagram 3)" as G5
  usecase "Group 6\nAdministrator\ngovernance\n(Diagram 4)" as G6
  usecase "Group 7\nGuest public\naccess\n(Diagram 5)" as G7
}

Guest --> G1
Guest --> G2
Guest --> G7
Customer --> G2
Customer --> G5
Business --> G5
Admin --> G1
Admin --> G2
SuperAdmin --> G6
Client --> G2
@enduml
```

**What it shows.** Every actor that appears anywhere in this package, and the generalization that makes Super Admin an administrator and Business Customer a customer.

**What it leaves out.** Group 4, role based authorization, because it has no use cases: it is a constraint on every use case and is specified in section 9 of the specification. The group numbers are the brief's own, and group 4 is missing from this diagram on purpose rather than by oversight.

## 3. Diagram 1: Registration and account review (Group 1)

```plantuml
@startuml Diagram-1-registration
left to right direction

actor "Guest" as Guest
actor "Admin" as Admin

rectangle "ToolHub Accounts and Authentication: registration" {
  usecase "UC-AA-01\nRegister an Individual\nCustomer Account" as UC01
  usecase "UC-AA-02\nRegister a Business\nCustomer Account" as UC02
  usecase "UC-AA-03\nReview a Business\nCustomer Registration" as UC03
}

Guest --> UC01
Guest --> UC02
Admin --> UC03
@enduml
```

**What it shows.** Two registration goals that differ in their outcome and their postconditions: an individual account is Active at once, while a business account is Active with a pending approval. The review is a separate goal with a different actor, a different precondition and a different postcondition, so it is a separate use case rather than a step of registration.

**What it leaves out.** The atomic creation of the account, the profile and the cart, which is a business rule inside both registration use cases. The approval status field itself: `customer_profile.approval_status` carries it (C-01 resolved), and the diagram shows the goal rather than the columns behind it.

## 4. Diagram 2: Sign in, sign out, token lifecycle and sessions (Groups 2 and 3)

```plantuml
@startuml Diagram-2-session
left to right direction

actor "Customer" as Customer
actor "Admin" as Admin
actor "Super Admin" as SuperAdmin
actor "React client" as Client

Admin <|-- SuperAdmin

rectangle "ToolHub Accounts and Authentication: session and tokens" {
  usecase "UC-AA-04\nSign In" as UC04
  usecase "UC-AA-05\nSign Out of the\nCurrent Device" as UC05
  usecase "UC-AA-06\nSign Out of All\nDevices" as UC06
  usecase "UC-AA-07\nRefresh the\nAccess Token" as UC07
  usecase "UC-AA-08\nView Active\nSessions" as UC08
  usecase "UC-AA-09\nRevoke a Session" as UC09
  usecase "UC-AA-24\nMerge the Guest Cart\nat Sign-In" as UC24
}

Customer --> UC04
Customer --> UC05
Customer --> UC06
Customer --> UC08
Admin --> UC04
Admin --> UC05
Admin --> UC06
Admin --> UC08
Client --> UC07

UC09 ..> UC08 : <<extend>>
UC24 ..> UC04 : <<extend>>
@enduml
```

**What it shows.** The whole session life of an account. Sign in is shared by every human actor, which is why it is one use case and not four. Refresh has a system actor, because no person triggers it: the client does, on a timer or on a 401. Revoking a session extends viewing the session list, because a person views the list first and revokes from it.

**What it leaves out.** The rotation transaction, reuse detection, the idle and absolute limits and the cross tab coordination, all of which are steps and exception flows inside UC-AA-07 rather than separate goals. The revocation that a password change, an account closure or a suspension performs, which is a step inside those use cases and not a goal any actor initiates there.

**Why UC-AA-24 extends rather than includes UC-AA-04.** Merging a guest cart happens only when the person had one, and it happens after the sign in has succeeded. Optional behaviour at an extension point of a base use case is an extend, not an include.

## 5. Diagram 3: Customer profile management (Group 5)

```plantuml
@startuml Diagram-3-profile
left to right direction

actor "Customer" as Customer
actor "Business Customer" as Business
actor "Admin" as Admin

Customer <|-- Business

rectangle "ToolHub Accounts and Authentication: profile" {
  usecase "UC-AA-10\nManage Personal\nProfile" as UC10
  usecase "UC-AA-11\nManage the\nAddress Book" as UC11
  usecase "UC-AA-12\nChange Password" as UC12
  usecase "UC-AA-13\nChange Email\nAddress" as UC13
  usecase "UC-AA-14\nManage Business\nAccount Information" as UC14
  usecase "UC-AA-15\nSubmit a Business\nUpgrade Request" as UC15
  usecase "UC-AA-16\nClose Account" as UC16
  usecase "UC-AA-25\nCustomer\nSelf-Reactivation" as UC25
  usecase "UC-AA-06\nSign Out of All\nDevices" as UC06
  usecase "UC-AA-03\nReview a Business\nCustomer Registration" as UC03
}

Customer --> UC10
Customer --> UC11
Customer --> UC12
Customer --> UC13
Customer --> UC16
Customer --> UC15
Customer --> UC25
Business --> UC14
Admin --> UC03

UC12 ..> UC06 : <<include>>
UC16 ..> UC06 : <<include>>
@enduml
```

**What it shows.** Business Customer is drawn as a specialization of Customer, so the business actor inherits profile, address book, password, email and closure without redrawing every association. It adds UC-AA-14, the business specific profile goal, and UC-AA-25, the goal of restoring an account the customer closed itself.

**What it leaves out.** The legal company information approval, which is an alternative flow inside UC-AA-14 with an Admin decision, shown here as the Admin association to UC-AA-03 only so the reviewer can see that approval is a governance goal and not a profile goal. The distinction between contact information, which changes directly, and legal information, which needs approval, is a business rule inside UC-AA-14.

**Why the two includes are justified.** A password change and an account closure both always end every session on every device. That behaviour is specified once, in UC-AA-06, and the include records that it is always executed rather than optional. The rule that a suspension also revokes sessions is **not** drawn as an include, because there the actor is the Super Admin and the sessions belong to another account, so it is a different goal with a different subject.

## 6. Diagram 4: Administrator account management and governance (Group 6)

```plantuml
@startuml Diagram-4-governance
left to right direction

actor "Admin" as Admin
actor "Super Admin" as SuperAdmin

Admin <|-- SuperAdmin

rectangle "ToolHub Accounts and Authentication: administrator governance" {
  usecase "UC-AA-17\nCreate an\nAdministrator Account" as UC17
  usecase "UC-AA-18\nManage Administrator\nPermissions" as UC18
  usecase "UC-AA-19\nSuspend or Reactivate\nan Administrator Account" as UC19
  usecase "UC-AA-20\nRecover Administrator\nAccess" as UC20
  usecase "UC-AA-21\nReview the Administrative\nAudit Trail" as UC21
}

SuperAdmin --> UC17
SuperAdmin --> UC18
SuperAdmin --> UC19
SuperAdmin --> UC21
Admin --> UC20
@enduml
```

**What it shows.** Every governance goal belongs to the Super Admin, because the generalization means a Super Admin can also do everything an administrator can. UC-AA-20 is associated with both: an administrator recovers their own access, and a Super Admin assists a reset for another administrator.

**What it leaves out.** The permission catalogue and the rule that a Super Admin capability is not in it. That is a constraint inside UC-AA-18, not a separate goal. The audit records written by the other governance use cases, because writing an audit record is a step in every audited use case and not a goal of its own; UC-AA-21 is the goal of *reading* the trail, which is why it appears.

## 7. Diagram 5: Guest public access (Group 7)

```plantuml
@startuml Diagram-5-guest
left to right direction

actor "Guest" as Guest
actor "Customer" as Customer

rectangle "ToolHub Accounts and Authentication: guest access" {
  usecase "UC-AA-22\nBrowse the Public\nCatalog as a Guest" as UC22
  usecase "UC-AA-23\nManage the\nGuest Cart" as UC23
  usecase "UC-AA-24\nMerge the Guest Cart\nat Sign-In" as UC24
  usecase "UC-AA-04\nSign In" as UC04
}

Guest --> UC22
Guest --> UC23
Customer --> UC24

UC24 ..> UC04 : <<extend>>
@enduml
```

**What it shows.** The two goals a guest can actually pursue, and the one goal that follows a guest becoming a customer. Guest appears as an actor and nowhere as a stored role, which is the point of the distinction in specification section 2.2.

**What it leaves out.** Everything a guest cannot do, which is a long list in the brief and belongs in the permission matrix rather than in a use case diagram: no price, no exact stock, no order, no RFQ, no profile, no order history, no dashboard. A use case diagram shows what the system offers an actor, and drawing the prohibitions as use cases with a negation would be unreadable and would not be UML.

## 8. Include and extend relationships, and why each exists

| Relationship | Type | Justification | Alternative rejected |
| --- | --- | --- | --- |
| UC-AA-12 Change Password **includes** UC-AA-06 Sign Out of All Devices | include | Every password change ends every session on every device, unconditionally. The behaviour is a complete goal in its own right and is specified once | Duplicating the revocation rule inside UC-AA-12, which would let the two drift apart |
| UC-AA-16 Close Account **includes** UC-AA-06 Sign Out of All Devices | include | Closing an account always ends every session, unconditionally | As above |
| UC-AA-09 Revoke a Session **extends** UC-AA-08 View Active Sessions | extend | Revoking is optional, happens at a specific point in the session list, and does not always happen when the list is viewed | Making revocation a step of viewing, which would make a read only goal write |
| UC-AA-24 Merge the Guest Cart at Sign-In **extends** UC-AA-04 Sign In | extend | The merge happens only when the person had a guest cart, after the sign in succeeded | An include, which would claim every sign in merges a cart |

Nothing else in this scope is an include or an extend, and that is a deliberate restraint. Common candidates that were rejected:

| Candidate | Why it is not drawn | Where it lives |
| --- | --- | --- |
| Write an audit record | Not a goal any actor pursues, and it has no actor of its own. Making it an include of ten use cases would add ten arrows that say nothing a reader does not already know from the specification | Section 5.3 of the specification, D-37 |
| Validate a password | A step, not a goal, and it appears in three different use cases with different preconditions | UC-AA-01, UC-AA-12, UC-AA-20 |
| Detect refresh token reuse | An exception flow of the refresh goal | UC-AA-07 E2 |
| Revoke a session | A step inside five use cases with five different triggers | UC-AA-05, UC-AA-06, UC-AA-09, UC-AA-12, UC-AA-19 |
| Confirm an order, respond to a quotation | Another domain, and out of scope for this phase | Section 5.4 of the specification |

## 9. Diagram to specification consistency

Every use case in the specification appears in exactly one detailed diagram, and every use case in the diagrams exists in the specification.

| Use case | Diagram | Actor drawn |
| --- | --- | --- |
| UC-AA-01 Register an Individual Customer Account | 1 | Guest |
| UC-AA-02 Register a Business Customer Account | 1 | Guest |
| UC-AA-03 Review a Business Customer Registration | 1, 3 | Admin |
| UC-AA-04 Sign In | 2, 5 | Customer, Admin, Super Admin |
| UC-AA-05 Sign Out of the Current Device | 2 | Customer, Admin |
| UC-AA-06 Sign Out of All Devices | 2, 3 (included) | Customer, Admin, Super Admin |
| UC-AA-07 Refresh the Access Token | 2 | React client |
| UC-AA-08 View Active Sessions | 2 | Customer, Admin, Super Admin |
| UC-AA-09 Revoke a Session | 2 (extends 08) | Customer, Admin |
| UC-AA-10 Manage Personal Profile | 3 | Customer, Business Customer |
| UC-AA-11 Manage the Address Book | 3 | Customer, Business Customer |
| UC-AA-12 Change Password | 3 (includes 06) | Customer |
| UC-AA-13 Change Email Address | 3 | Customer |
| UC-AA-14 Manage Business Account Information | 3 | Business Customer |
| UC-AA-15 Submit a Business Upgrade Request | 3 | Customer |
| UC-AA-16 Close Account | 3 (includes 06) | Customer |
| UC-AA-25 Customer Self-Reactivation | 3 | Customer |
| UC-AA-17 Create an Administrator Account | 4 | Super Admin |
| UC-AA-18 Manage Administrator Permissions | 4 | Super Admin |
| UC-AA-19 Suspend or Reactivate an Administrator Account | 4 | Super Admin |
| UC-AA-20 Recover Administrator Access | 4 | Admin, Super Admin |
| UC-AA-21 Review the Administrative Audit Trail | 4 | Super Admin |
| UC-AA-22 Browse the Public Catalog as a Guest | 5 | Guest |
| UC-AA-23 Manage the Guest Cart | 5 | Guest |
| UC-AA-24 Merge the Guest Cart at Sign-In | 2, 5 (extends 04) | Customer |

Twenty five use cases, twenty five rows, no orphan in either direction.

## 10. What the diagrams deliberately leave out

- **Group 4.** Role based authorization has no use cases, so it has no diagram. It is a constraint on every use case, and it is specified in section 9 of the specification and in `permission-matrix.md`.
- **Account states.** A deactivated account cannot pursue any goal, so drawing a Deactivated Customer actor would produce an actor with no associations. The states are in the permission matrix, where they can be read against each permission.
- **Business approval states.** Three states of one actor, not three actors. See section 1.
- **Cross domain use cases.** Order confirmation and quotation response are named in section 5.4 of the specification as invariants and are not drawn here.
- **Sequences and timing.** A use case diagram does not show order of events. The refresh flow and the rotation transaction are written out in `key-workflows.md` section 8 and in UC-AA-07.

**Document status: Approved. Package status: Approved by the project owner on 10 December 2026.**
