# Mobile vs web — page by page (7 Dec 2026)

Every page in the web app, who gets it, and where it stands in the Android app.
Who sees a page is set per role in **Roles & Permissions** (and per person in User Access). The app's side menu reads the same server menu, so it already shows each person exactly the pages the web shows them. This table is about whether the page **works in the app** and has the **same features**.

**Status key**
- **Native** — a real app screen exists. Features still need checking against web, one page at a time.
- **Partial** — app screen exists but is known to lack web features (listed).
- **Web link** — the menu opens the web page in the browser; no app screen.
- **Missing** — no app screen and not in the menu.
- **Web only (ok)** — kiosk / public / setup pages that do not belong in the app.

"Redesign" = moved to the new Figma look (blue header, cards, fonts).

## Everyone (all roles)

| # | Web page | Route | App screen | Status | Redesign | Gaps to check vs web |
|---|---|---|---|---|---|---|
| 1 | Dashboard | /dashboard | Home | Partial | Done (top, My Workspace, My Team, Organization) | Probation watch, People watch; Payroll/Offboarding/Assets/Privacy detail rows; Regenerate/Open payroll buttons |
| 2 | My attendance | /attendance | Attendance | Native | Header done | Added 7 Dec: Report an issue from a day (attendance ticket to HR with date + proof), My Shift link. "Change this day" is a Super Admin team override → row 22 |
| 3 | Leaves | /attendance/leaves | Leaves | Native | Done (header, white summary card) | Added 7 Dec: CL payout request, edit pending leave, leave detail sheet, balance breakdown. Off-day check was already there. Urgent filter is an approver tool → row 20 |
| 4 | Timesheets | /timesheets | WeeklyTimesheet | Native | Yes (7 Dec) | Shared header; week nav; leave/holiday/week-off markers; add, edit and delete work with task picker; reviewer sees entries before approve/reject. Web-only: team overview filters and date ranges |
| 5 | My tasks | /tasks | MyTasks | Native | No | Proof upload, due date edit ("Failed to update due date" bug, 5 Dec) |
| 6 | Field visits (mine) | /field-visits/my | FieldVisit | Native | No | Request form, live route, travel allowance, PM edit/cancel while pending |
| 7 | My profile | /employees/me/profile | Profile | Native | No | Emergency contact, documents, bank/ID (encrypted), "My data" link to privacy notice |
| 8 | My data (DPDP) | /my-data | — | Missing | — | Consent status, download my data, withdraw consent |
| 9 | Privacy notice | /privacy-notice | Consent gate only | Partial | Done (gate) | Read notice any time from Profile |
| 10 | Notifications | /notifications | Notifications | Native | No | Filters, mark all read |
| 11 | Notice board | /notices | Notices | Native | No | HR posting, filters (11 Nov) |
| 12 | Helpdesk & tickets | /crm/tickets | Tickets | Native | No | Attendance issue type added 7 Dec. Check SLA, status changes |
| 13 | Appreciation | /appreciation | Appreciation | Native | No | Tabs (/appreciation/:tab) |
| 14 | Security / 2FA | /settings/security | Security | Native | No | — |
| 15 | Payslips | /payroll (payslips tab) | Payslips | Native | No | Download PDF, LOP detail |
| 16 | Expenses | /payroll/expenses | Attendance → expenses tab | Partial | Header + tabs (7 Dec) | Submit with receipt, approval status |
| 17 | Holidays | /attendance/holidays | Attendance → holidays tab | Native | Header + tabs (7 Dec) | — |
| 18 | Hardware requests | /assets/hardware-requests | HardwareRequests | Native | No | — |
| 19 | Resignation (own) | /offboarding | Offboarding | Partial | No | Employee side of 7-step offboarding flow |

## Managers (anyone with a team or projects)

| # | Web page | Route | App screen | Status | Redesign | Gaps to check vs web |
|---|---|---|---|---|---|---|
| 20 | Approvals | /approvals | Approvals | Native | No | Urgency filter (emergency / late leave); All types: leave, regularization, WFH, OOO, early release, late clock-out, task hours, budget, scope, visit locations, field visits, tickets (Figma list has 9, app shows 6) |
| 21 | Approval requests (tasks) | /task-requests | ApprovalRequests | Native | No | — |
| 22 | Team attendance | /attendance/all | TeamAttendance | Native | Header + tabs (7 Dec), body old | Timeline view (/attendance/timeline); Super Admin "Change this day" override |
| 23 | Team leave | — | TeamLeave | Native (app only) | No | — |
| 24 | Projects | /projects | Projects | Native | No | Add member hours with live cost (3 Dec #5), budget, estimate |
| 25 | Project detail | /projects/:id | ProjectDetail | Native | No | Tasks board, members, files, tickets |
| 26 | Field visit requests | /field-visits/requests | FieldVisit | Partial | No | Approve / reject, detail (/requests/:id) |
| 27 | Live field visits map | /field-visits/live | FieldVisitMap | Native | No | — |
| 28 | Performance | /performance | — | Web link | — | Reviews, goals |

## HR

| # | Web page | Route | App screen | Status | Redesign | Gaps to check vs web |
|---|---|---|---|---|---|---|
| 29 | Employee directory | /employees/directory | EmployeeDirectory | Native | No | Role dropdown + reporting manager edit (5 Dec #1), import, send emails |
| 30 | Employee profile (other) | /employees/:id/profile | EmployeeProfile / EmployeeEdit / EmployeeManage | Partial | No | Salary edit Super Admin only, documents, letters |
| 31 | Org chart | /employees/org-chart | OrgChart | Native | No | — |
| 32 | Onboarding tracker | /employees/onboarding | OnboardingTracker | Native | No | Start onboarding, per-section HR review (13 Nov) |
| 33 | Employee documents | /employees/documents | EmployeeDocuments | Native | No | — |
| 34 | Profile completion | /employees/profile-completion | ProfileCompletion | Native | No | HR report, exempt emails |
| 35 | Shift roster | /attendance/shift-roster | ShiftRoster | Native | Header + tabs (7 Dec), body old | Bulk shift modal (11 Nov) |
| 36 | Shift summary | /attendance/shift-summary | — | Web link | — | — |
| 37 | Leave quota report | /attendance/leave-quota | LeaveQuota | Native | Done (7 Dec) | — |
| 38 | Clock-out approvals | /attendance/clock-out-approvals | Approvals | Native | Done (7 Dec) | — |
| 39 | Biometric | /attendance/biometric | — | Web link | — | — |
| 40 | WFH report | /wfh-report | — | Missing | — | — |
| 41 | Recruitment: jobs | /recruitment/jobs | JobPostings | Native | No | Job detail (/jobs/:id) |
| 42 | Candidates | /recruitment/candidates | Candidates | Native | No | Interviewer list for HR |
| 43 | Interviews | /recruitment/interviews | Interviews | Native | No | — |
| 44 | Offer letters | /recruitment/offer-letters | — | Web link | — | — |
| 45 | Recruitment reports | /recruitment/reports | — | Web link | — | — |
| 46 | Offboarding (company) | /offboarding | Offboarding | Partial | No | Manager → HR → Super Admin steps, FNF 45 days, asset recovery |
| 47 | Assets | /assets | Assets | Native | No | Add (Lalit Modi), delete Super Admin only (3 Dec #3) |
| 48 | Letter templates | /settings/letter-templates | — | Web link | — | CTC / last date tags, PDF with stamp |
| 49 | Privacy consents | /settings/privacy-consents | — | Web link | — | — |
| 50 | Data retention | /settings/data-retention | — | Web link | — | — |

## Super Admin / Finance

| # | Web page | Route | App screen | Status | Redesign | Gaps to check vs web |
|---|---|---|---|---|---|---|
| 51 | Payroll run | /payroll/:tab | — | Web link | — | Run, regenerate, freeze, bulk bar (Super Admin only) |
| 52 | Payroll compare / dry run | /payroll/compare, /payroll/dry-run | — | Web link | — | — |
| 53 | Pay profiles | /payroll/pay-profiles/:id | — | Web link | — | — |
| 54 | Delivery report | /delivery-report | — | Web link | — | — |
| 55 | Resource estimate | /resource-estimate | — | Web link | — | — |
| 56 | Inventory setup | /assets/setup | — | Web link | — | Super Admin only |
| 57 | Roles & permissions | /settings/permissions | — | Web link | — | — |
| 58 | Company, master data, system, approvals, payroll rules | /settings/* | — | Web link | — | — |
| 59 | Privacy notice editor, data access log, breaches | /settings/privacy-notice, /data-access-log, /data-breaches | — | Web link | — | — |
| 60 | Security overview | /security-overview | — | Web link | — | — |
| 61 | Log in as user | (directory) | — | Missing | — | Super Admin only, opens new window on web |
| 62 | Ask MIRA | (dashboard) | — | Web only | — | Super Admin only |

## Sales / CRM

| # | Web page | Route | App screen | Status | Redesign | Gaps to check vs web |
|---|---|---|---|---|---|---|
| 63 | Clients | /clients | Clients | Native | No | Client detail (/clients/:id) |
| 64 | CRM leads | /crm/leads | CRM | Partial | No | Leads dashboard, lead detail, follow-ups |
| 65 | Lead contacts | /crm/lead-contacts | — | Web link | — | — |
| 66 | Lead forms | /crm/lead-forms | — | Web link | — | — |
| 67 | Chat inbox / website chat | /crm/chat-inbox, /website-chat | — | Web link | — | — |
| 68 | Sales orders, quotations, POS, follow-ups | /sales/* | — | Web link | — | — |

## Web only (not needed in the app)

Login, sign up, verify email, forgot password (app has its own), careers / public job pages, kiosk, offer accept link, public lead form, terms, privacy policy.

## Totals

| Status | Pages |
|---|---|
| Native | 34 (one is app only: Team leave) |
| Partial | 8 |
| Web link | 22 |
| Missing | 3 |
| Web only | 1 (Ask MIRA) |

Next: go through each Native / Partial page one at a time, compare every button and field with the web for each role, fix gaps, and move it to the new design (with the same blue header as the Dashboard).
