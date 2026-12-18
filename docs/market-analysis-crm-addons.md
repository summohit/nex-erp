# MIRA add-ons: what the market has that we don't (12 Dec 2026)

Compared against Zoho CRM / Zoho One, HubSpot, Salesforce, Freshworks, Odoo, and on the HR side Keka, Darwinbox, greytHR. Document tools: DocuSign, Adobe Sign, Zoho Sign, Leegality, Digio.

**What MIRA already has (so not recommended again):** CRM leads, pre-sales, quotations with PDF, clients, lead forms; projects, tasks, timesheets, resource estimate; HRMS (attendance + biometric, shifts/roster, leave, comp-off, WFH, field visits, payroll, onboarding, offboarding/FNF, performance, appreciation); assets; recruitment + offer letters + public jobs; letter templates; tickets; approvals; notices; notifications; mail; AI chat; DPDP privacy page; kiosk.

**What it does not have (checked in code):** any e-signature, WhatsApp, payment links/UPI, GST e-invoice, Tally sync, DigiLocker/KYC verification.

Prices are rough list prices seen in 2025–26, excluding GST. Check them before you sign anything.

---

## Ranked list

| # | Add-on | Build or integrate | Rough cost | Effort | Priority |
|---|---|---|---|---|---|
| 1 | E-sign for HR letters (offer, appointment, NDA, FNF, relieving) | Integrate Leegality or Digio API | ₹25–₹60 per Aadhaar eSign; ₹5–₹15 per plain e-sign; low/no platform fee for API plans | M | **Highest** |
| 2 | E-sign on quotations and client contracts / work orders | Same provider as #1 | Same per-sign cost | S (after #1) | High |
| 3 | Signed-document vault + audit trail | Build (our storage) | ₹0 | S | High (comes with #1) |
| 4 | WhatsApp Business API notifications | Integrate Gupshup / Interakt / AiSensy / Meta Cloud API direct | Meta per-message: utility ~₹0.12, marketing ~₹0.80; BSP fee ₹0–₹3,000/month | M | High |
| 5 | Payment links / UPI on quotations and invoices | Integrate Razorpay or Cashfree | ~2% per transaction, no monthly fee | S–M | Medium |
| 6 | Tally sync (invoices, payroll journal, expenses) | Integrate via Tally XML/ODBC or a connector (e.g. Suvit, API2Books) | Connector ₹500–₹2,000/month, or build free | M | Medium |
| 7 | GST e-invoice (IRN + QR) and e-way bill | Integrate a GSP (ClearTax, Masters India, IRIS) | ~₹0.5–₹2 per IRN or ₹5k–₹25k/year | M | Medium (only if turnover ≥ ₹5 Cr — it is legally required then) |
| 8 | DigiLocker / KYC checks at onboarding (PAN, Aadhaar, bank verify) | Integrate Digio / Signzy / Surepass | ₹3–₹20 per check | S–M | Medium |
| 9 | Email inbox in CRM (log mails against lead/client, 2-way sync) | Integrate Microsoft Graph or Gmail API | ₹0 (uses the mailbox you pick) | M | Medium |
| 10 | Click-to-call + call logging | Integrate Exotel / Knowlarity / MyOperator | ₹1,000–₹3,000/user/month incl. minutes | M | Low–Medium |
| 11 | Sales pipeline extras: deal stages Kanban, forecasting, follow-up reminders/sequences | Build | ₹0 | M | Medium |
| 12 | Customer portal (clients see quotations, sign, pay, raise tickets) | Build | ₹0 | L | Low (after #1, #2, #5) |

---

## 1. E-sign for HR letters (do this first)

**What it does.** HR clicks "Send for signature" on an offer letter, NDA or FNF settlement. The person gets a link by email (later WhatsApp), reads the PDF, signs with Aadhaar OTP (or a simple typed/drawn signature), and the signed PDF comes back into MIRA automatically.

**Why it helps us.** Today letters are generated in MIRA but signing happens on paper or by email reply. That means no proof of acceptance, chasing people, and scanned copies. Our offer flow already sends a 7-day link and HR moves the candidate to Hired: signing slots into that exact step ("Accepted & signed" instead of a click). FNF letters signed by the leaver protect us in disputes.

**Which kind of signature.**
- **Aadhaar eSign** (legally the strongest in India under the IT Act; OTP to the Aadhaar-linked mobile): use for appointment letter, NDA, FNF settlement, contracts.
- **Plain e-sign** (typed/drawn + email OTP, with audit trail): fine for offer acceptance and internal policies. Much cheaper.

**Providers (India).**
- **Leegality** – India-first, Aadhaar eSign + plain sign, good API, stamp paper (e-stamping) if ever needed. Pay per document. Recommended.
- **Digio** – similar, strong API and also does KYC (#8), so one vendor for both.
- **Zoho Sign** – ₹~250–₹500/user/month plans plus Aadhaar credits; sensible only if we move to Zoho.
- **DocuSign / Adobe Sign** – global, priced per user (~₹1,000–₹3,500/user/month), Aadhaar only via add-ons. Overpriced for us.

**Build in MIRA.** A "Send for signature" button on letters and offer letters; a webhook that saves the signed PDF + certificate to the employee's documents; status chip (Sent / Viewed / Signed / Expired); reminder after 2 days.

**Rough monthly cost.** ~20 joiners + ~10 leavers a month at ₹30–₹50 each ≈ **₹1,000–₹2,000/month**.

## 2. E-sign on quotations and contracts

Reuse #1. Client signs the quotation or work order from the email link; the quotation status moves to Won automatically and links to the project. Saves the "please sign, scan and send" loop and gives a dated acceptance record.

## 3. Signed-document vault

Every signed file stored with who signed, when, IP, signature certificate, and a hash so tampering shows. Visible on the employee profile / client page. Needed for DPDP and audits anyway.

## 4. WhatsApp Business API

**What it does.** Sends MIRA's notifications on WhatsApp: leave approved, payslip ready, offer letter / sign link, interview slot, ticket update, payment reminder to client, birthday wish.

**Why.** People in India read WhatsApp far more than email; field staff especially. Template "utility" messages cost paisa.

**Providers.** Meta Cloud API directly (cheapest, more setup), or a BSP like Interakt / AiSensy / Gupshup (₹1,000–₹3,000/month, easier templates, shared inbox). Needs a business-verified number — not one already on regular WhatsApp.

## 5. Payment links / UPI

Add a "Pay now" link (UPI, card, netbanking) on quotations/invoices via Razorpay or Cashfree; payment webhook marks it paid. Shortens collection time. No monthly fee, ~2% per payment (UPI often cheaper).

## 6. Tally sync

Push sales invoices, payroll journal (salary, PF, ESI, TDS) and approved expenses to Tally so accounts doesn't re-type them. Start with a one-way export (Tally XML import file) — cheap to build; a live connector later.

## 7. GST e-invoice and e-way bill

Only if company turnover is ₹5 Cr or more (then it is mandatory for B2B invoices). MIRA would send the invoice to a GSP, get back the IRN + QR, and print it on the invoice. If accounts already does this in Tally, skip it in MIRA.

## 8. KYC checks at onboarding

During self-service onboarding, verify PAN, bank account (penny drop) and pull Aadhaar/education documents from DigiLocker with the employee's consent. Stops wrong bank details reaching payroll (we already have a bank-change approval step — this would make it a verified change). Keka and Darwinbox both offer this.

## 9. Email in CRM

Connect the sales mailbox (whichever email option you choose for info@nexpertsolutions.com — Microsoft 365 or Google Workspace both have proper APIs; hosting webmail does not) so mails to/from a lead appear on the lead's timeline. This is one more reason to pick M365 or Google over cPanel webmail.

## 10. Click-to-call

Call a lead from MIRA through a cloud number; call duration and recording get logged on the lead. Worth it only if the sales team does a lot of calling.

## 11. Pipeline extras (build)

Things Zoho/HubSpot have and MIRA can add cheaply: drag-and-drop deal stages, expected-close forecast, "no follow-up in 7 days" alerts, simple follow-up email sequences, win/loss reasons report.

## 12. Customer portal (later)

One page per client: their quotations, signed documents, invoices with Pay now, project status, tickets. Big job; only after #1, #2, #5 exist.

---

## Suggested order

1. E-sign (#1 → #2 → #3) with **Leegality or Digio** — one vendor, start with offer letters and FNF.
2. WhatsApp (#4) — also carries the sign links.
3. Payment links (#5) and Tally export (#6).
4. KYC (#8) in onboarding.
5. The rest when needed.

Nothing here is built yet; each needs your go-ahead and a vendor account (sign-up and KYC by you).
