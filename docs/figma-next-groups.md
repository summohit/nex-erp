# MIRA Mobile – Figma: what's done and prompts for the rest (7 Dec 2026)

## A. Analysis of the new Figma pages

| Page | Screens | Covers | Gaps vs the app / web |
|---|---|---|---|
| 05 Me / Profile | 15 | Profile (3 lengths), edit emergency contact, Payslips + detail sheet, My data + withdraw consent, Security + 2FA setup, Resignation (not resigned / submit / in progress ×2), loading-empty-error states | No **My documents** (upload ID, PAN, certificates), no **My assets**, no **Leave balance / CL payout** card, no **Probation / confirmation** status, no **Change password** screen, no **app settings** (language, notifications, logout). Two "05 Profile" frames and two "05j" frames have the same name – rename (05, 05-short, 05j-1, 05j-2). |
| 06 Inbox | 11 | Notifications + swipe, Notices + detail + post (HR), Tickets + detail + raise, Appreciation + give, states & HR controls | Tickets list has no **"Assigned to" filter** (now built in the app for HR/IT/admins) and no **status tabs** shown; no **assign / reassign** sheet on ticket detail; notifications have no **"mark all read"** or filters by type. |
| 07 Field visits | 11 | My visits, start journey, request, edit pending, on the journey, detail, approver requests, reject sheet, live map, allowance, states | No **comp-off** link for approved visits; no **cancel / delete pending** (PM can edit/cancel/delete while pending – only "edit" is drawn); no **project field-visits tab**; allowance has no **per-km by grade** explanation (G1–G3 ₹4, G4–G5 ₹7). |

General notes for all three: every screen should use the **Dashboard blue header** (title + breadcrumb + chips inside the header), 16 px side padding, white cards with 16 px radius, Outfit for headings and Inter for text. Name frames `NNx Title` with no duplicates so they map 1:1 to app screens.

## B. Groups still without Figma

| # | Group | App screens it replaces |
|---|---|---|
| 08 | Leaves & Approvals | ESS Leaves tab, LeaveSheets, TeamLeave, Approvals (all 12 request types), ApprovalRequests |
| 09 | Projects & Tasks | Projects list, Project detail (Summary, Board, List, Calendar, Roadmap, Reports, Discussions, Attachments, Evidence, Tickets, Field visits, Archived), My Tasks, Issue detail / form, Team members |
| 10 | People (HR) | Employee directory, Employee profile, Manage employee, Documents, Org chart, Onboarding tracker, Profile completion, Offboarding |
| 11 | Assets | Assets, Hardware request |
| 12 | Expenses & Holidays | ESS Expenses tab (claim, receipts, status), Holidays tab |
| 13 | Clients & CRM | Clients, CRM |
| 14 | Recruitment | Job postings, Candidates, Interviews |
| 15 | First run | Permission onboarding, Privacy consent (DPDP) |

---

## C. Prompts (copy one block per group into Figma)

### 08 Leaves & Approvals
```
Create page "08 Leaves & Approvals" in the MIRA Mobile file, 390×844 frames, using the existing Design System page (blue Dashboard header with breadcrumb "Attendance › Leaves" and chip row, white 16px-radius cards, Outfit headings, Inter body, primary #1373E5). Frames, named exactly:
08 Leaves – balance cards (CL, SL, Comp-off, LOP) with used/left bars, upcoming leaves list, "Apply leave" button
08a Apply leave sheet – type, Single day / Multiple days switch, From–To dates, Half day (first/second half), reason, attachment, live "X days, balance after" line, loader state on Submit
08b Leave detail – status timeline (Applied → Manager → HR), cancel button while pending
08c CL payout request card (December only) – days available, amount estimate, Request button, HR status
08d Team leave (manager) – calendar strip, who is off today, list by person
08e Approvals inbox – filter chips (All, Leave, Regularization, WFH, OOO, Early release, Late clock-out, Task hours, Budget, Scope, Visit location, Field visit, Tickets), urgency badge (Emergency / Late leave), bulk select bar
08f Approval detail – requester card, request details, history, Approve / Reject with reason sheet
08g States – loading skeleton, empty, error toast, approved/rejected toasts
Use real-looking Indian names and ₹ amounts. Keep every frame consistent with 03 Attendance.
```

### 09 Projects & Tasks
```
Create page "09 Projects & Tasks", 390×844 frames, same Design System (blue header with breadcrumb "Projects › <name>", chips for tabs inside the header, white cards). Frames:
09 Projects list – search, status chips (Active, On hold, Completed, Archived), project cards with client, progress bar, hours used/budget, team avatars
09a Project summary – KPIs (tasks open/done, hours, cost vs budget – cost hidden unless allowed), milestones, team
09b Board – columns To do / In progress / Review / Done, draggable task cards with assignee, due date, priority
09c List – grouped tasks with filters (Assignee, Status, Due)
09d Task detail sheet – title, description, assignee, due date (edit), time log list + "Log time", comments, attachments
09e New / edit task sheet
09f Calendar and Roadmap (two frames: 09f-1, 09f-2)
09g Reports – hours by person, cost by grade, over-hours tasks
09h Discussions, Attachments, Evidence (three frames 09h-1..3)
09i Project tickets and project field visits (two frames)
09j My tasks – Today / Overdue / This week chips, timer button
09k Team members – add member sheet with hours box and live cost / budget impact
09l States – loading, empty, "Failed to update due date" error toast
```

### 10 People (HR)
```
Create page "10 People", 390×844 frames, same Design System (blue header, breadcrumb "People › …"). Frames:
10 Directory – search, department chips, role/manager shown on each row, filter sheet (department, grade G1–G5, status)
10a Employee profile (HR view) – header card, tabs: Overview, Job, Pay (Super Admin only), Documents, Assets, Attendance
10b Edit role & reporting manager sheet
10c Documents – required list with uploaded / missing / pending review states, approve / reject
10d Org chart – zoomable tree, tap a person to open profile
10e Onboarding tracker – per-person checklist with HR section review
10f Profile completion – % per person, nudge button
10g Offboarding – 7 steps (Manager → HR → Super Admin), last working day, FNF due in 45 days, asset recovery checklist
10h States – loading, empty, permission denied
```

### 11 Assets · 12 Expenses & Holidays
```
Create two pages in the same file, 390×844 frames, same Design System.
Page "11 Assets": 11 My assets (cards with tag, serial, assigned date), 11a Asset detail with history, 11b Hardware request sheet (type, reason, urgency), 11c Admin assets list (search, category chips, assign/return), 11d Assign asset sheet, 11e States.
Page "12 Expenses & Holidays": breadcrumb "Attendance › Expenses" / "Attendance › Holidays" with the Attendance chip row in the header. 12 Expenses – month summary card, claims list with status pills; 12a New claim sheet – category, amount ₹, date, project, receipt photo; 12b Claim detail with approval timeline; 12c Holidays – year list grouped by month, optional/restricted badge, next-holiday card; 12d States.
```

### 13 Clients & CRM · 14 Recruitment · 15 First run
```
Create three pages, 390×844 frames, same Design System.
"13 Clients & CRM": 13 Clients list, 13a Client detail (contacts, projects, tickets), 13b CRM pipeline (stage chips, deal cards with ₹ value), 13c Lead detail, 13d New lead sheet, 13e States.
"14 Recruitment": 14 Job postings, 14a Candidates (stage chips Applied → Interview → Negotiation → Offered → Hired → Onboarded), 14b Candidate detail with offer letter card (View / Download / Resend, link expiry), 14c Interviews list and 14d Schedule interview sheet, 14e States.
"15 First run": 15 Permissions onboarding (location, notifications, camera) one step per frame (15a–15c), 15d Privacy consent (DPDP) with accept / read more, 15e Consent withdrawn state.
```
