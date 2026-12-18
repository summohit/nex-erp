# Security scan: Semgrep + Gitleaks (12 Dec 2026)

Tools: Semgrep 1.189 (rule packs: typescript, nodejsscan, secrets, owasp-top-ten) over the code, and Gitleaks 8.30 over all 704 commits of git history. Both ran locally. Nothing was uploaded and no code was changed.

Raw output (temporary): `/private/tmp/claude-501/s/392886677352/scratchpad/semgrep.json`, `/private/tmp/claude-501/s/392886677352/scratchpad/gitleaks.json`

## Summary

- **Gitleaks: 4 hits, none of them a real leaked secret.** `.env` files are correctly ignored and none were ever committed.
- **Semgrep: 52 hits.** Most are test files or false alarms. **5 are worth fixing** (below).

## Worth fixing (ranked)

| # | Issue | Where | Why it matters | Fix | Effort |
|---|---|---|---|---|---|
| 1 | Every new or imported employee gets the same password `Welcome@123` | `backend/src/employees/employees.service.ts:215`, `employees-import.service.ts:74`, `backend/import-ces-employees.ts:55` | Anyone who knows the pattern can log in as a new joiner who hasn't changed it yet. 2FA reduces the risk but doesn't remove it. | Generate a random password per person, email it (as self-service onboarding already does), and force a change on first login | S |
| 2 | Offer-letter document password = surname + last 4 phone digits | `backend/src/recruitment/offer-letters.service.ts:985` (`derivePassword`) | Easy to guess for anyone who knows the candidate. The letter shows salary. | Use an emailed one-time code (OTP) instead, or a random code sent separately | S–M |
| 3 | Temp password made with `Math.random()` | `backend/src/users/users.service.ts:21` | `Math.random` isn't secure randomness and produces 8 short characters | `crypto.randomBytes` / `crypto.randomInt` | S |
| 4 | Website-chat link formatting lets a `"` through into `href` | `frontend/src/app/crm/chat-inbox/chat-inbox.component.ts:654` (and the same pattern near `:886`) | `<` is escaped, but a visitor could send a URL containing `"` to inject an attribute (e.g. `onmouseover`) that runs in a staff member's inbox. Possible XSS; not yet proved with a test. | Also escape `"` → `&quot;` (and `'`) before building links, or use Angular's sanitizer instead of `bypassSecurityTrustHtml` | S |
| 5 | Docker containers run as root | `backend/Dockerfile:33`, `frontend/Dockerfile:36` | If the app is ever broken into, the attacker is root inside the container | Add a `USER node` line | S |

Also small: encryption uses AES-GCM without stating the tag length (`backend/src/common/crypto.service.ts:80`, `field-crypto.ts:38`). It's fine with Node's defaults, but adding `authTagLength: 16` is a one-line hardening step.

## False alarms / no action

- **Gitleaks:** `chatWidgetKey` in `frontend/src/environments/environment*.ts` is a public widget id that is meant to be visible in the browser. `abc123def456` in `backend/README.md` is the NestJS template's dummy badge token. `mobile/ios/Podfile.lock` is a package checksum.
- **Semgrep:** passwords/secrets in `*.spec.ts` are test values. `firebase.example.json` is an example file. MD5 in `scripts/dpdp/*` is file-checksum use, not security. `Math.random` in seed scripts, embed.js, GradientBg and custom ids is harmless. The 16 "regex DoS" hits are on fixed or internal patterns (only `ask-mira` takes user text, and that's Super Admin only). The other `bypassSecurityTrust` uses (ask-mira, project-detail, system-settings) show admin- or AI-generated content and are lower risk, but worth a look when convenient.
- `backend/test-gemini.js`: stray test script, could be deleted.
- `AndroidManifest.xml:50` exported activity: normal for the app's main/deep-link activity.

## Not covered by this scan

Dependency vulnerabilities (`npm audit` / Trivy), live-app testing (ZAP/Nuclei against localhost), and access-control logic (e.g. can a normal user call a Super Admin API). Pattern scanners can't find that last one, and it's usually the biggest real risk in an ERP.
