# Document Vault: edit Word, Excel and PowerPoint in MIRA (OnlyOffice Docs Community)

Plan drafted 16 Dec 2026. Nothing has been built or installed yet.

## 1. What users get

- **Edit**: Super Admin only at first. Vault files open in an editor like MS Office (.docx, .xlsx, .pptx, plus .doc, .xls, .ppt, .odt, .csv converted on open) in a new tab. Several people can edit at once and see each other's cursors.
- **New blank file**: New → Document / Spreadsheet / Presentation, inside the current folder. You pick the title, audience and access, as on upload, and it opens straight in the editor. It starts as a **Draft** and readers see it only once published.
- **Saving makes a new version**: no "Save" step. When the last editor closes the file (about 10 seconds later), OnlyOffice sends it back and MIRA stores it as the next version ("v3 – edited in MIRA by …").
  - Version history, the "Updated" badge, the dashboard card, notifications (published documents only) and search inside files all keep working.
- **Better viewer for readers**: Office files open in OnlyOffice's read-only view (real layout, all sheets and slides) instead of the converted preview.
  - **View-only** files: printing, copying text and downloading are turned off in the viewer, and the name and date watermark appears on screen.
  - **Allow download** files keep Download.
- **PDF**: open, comment and fill PDF forms. Changing the paragraphs of a PDF is not possible in the free version.
- **Locking**: while someone edits, the card shows "Being edited by …". Uploading a new version is blocked until they finish, so no edits are lost.

## 2. Who can do what (proposed)

| Action | Super Admin | Readers (in audience) |
|---|---|---|
| Edit an existing file | ✅ | ❌ |
| Create blank Document / Sheet / Slides | ✅ | ❌ |
| View in OnlyOffice viewer | ✅ | ✅ (watermark + no print/copy if view-only) |
| Comment | ✅ | ❌ (later option) |

Later options: "Editors" on a document (named people who can edit it), or allowing comments for readers.

## 3. How it fits together

```
Browser (MIRA Vault tab)
  └─ loads OnlyOffice editor script from  https://office.ces-pl.com
        │  (config signed by MIRA backend with a secret key: JWT)
        ▼
OnlyOffice Docs container (Docker, on our VPS, port only to nginx)
  ├─ downloads the file from MIRA:   GET  /api/vault/oo/file/:versionId?token=…   (short-lived signed link)
  └─ sends the edited file back:     POST /api/vault/oo/callback/:docId            (signed; MIRA checks the key)
MIRA backend
  └─ stores the returned file as a new VaultDocumentVersion (same storage as uploads), logs it, notifies if published
```

- Files stay on our server. Nothing goes to Google or Microsoft.
- Every request between MIRA and OnlyOffice is signed with a shared secret (JWT), so no one else can open or overwrite files.
- The editor only gets a link that works for a few minutes, for one version.

## 4. Server setup (needs your OK before anything is installed)

1. **Subdomain**: `office.ces-pl.com` pointing at the VPS (94.136.188.176). One DNS "A" record; you add it, or tell me where DNS is managed.
2. **Docker container**: `onlyoffice/documentserver` (Community, free).
   - Uses about 2–3 GB memory and 2 CPU cores while editing; the VPS has 19 GB free and 8 cores.
   - Restarts by itself with the server.
   - Its port is open only to nginx on the server itself, not to the internet.
3. **nginx + SSL**: a new site for `office.ces-pl.com` with a free Let's Encrypt certificate, like mira.ces-pl.com.
4. **Secret key**: a long random JWT secret, saved in the server's backend `.env` (`ONLYOFFICE_URL`, `ONLYOFFICE_JWT_SECRET`) and in the container. It is never committed.
5. **Backups**: nothing new to back up. Files live in the Vault's existing storage, and the container keeps no lasting data.

## 5. Build steps

| # | Step | Where |
|---|---|---|
| 1 | Install container + nginx + SSL on VPS, test `https://office.ces-pl.com/healthcheck` | Server |
| 2 | Backend: signed file link, editor config (JWT), callback that saves a new version, "being edited" lock | `backend/src/vault/` (new `vault-office.service.ts` + controller routes) |
| 3 | Database: `VaultDocument.editingSince`, `editingBy` (lock), `VaultDocumentVersion.source` ('upload' / 'editor') | manual SQL file, your OK before applying |
| 4 | Blank templates: empty .docx / .xlsx / .pptx files shipped with the backend | `backend/assets/vault-templates/` |
| 5 | Frontend: editor page `/vault/edit/:id` (full screen in the Vault tab), Edit button in document menu / details panel / viewer, New → Document/Sheet/Slides | `frontend/src/app/vault/` |
| 6 | Readers' viewer switched to OnlyOffice for Office files (fallback to current preview if OnlyOffice is down) | `vault-viewer` |
| 7 | Test locally against the server's OnlyOffice (local backend reachable via tunnel), then push | — |

Steps 2–6 are code; step 1 is the server; step 3 needs the database change.

## 6. Limits to know

- **20 people editing at the same time** (free Community licence). Viewing doesn't count. A paid licence removes the limit if ever needed.
- **Mobile app**: editing is web only at first. Phones can view in the browser.
- **PDF text editing**: not in the free version (only comments and form filling).
- **If OnlyOffice is down**: Vault keeps working, just without Edit and with the current preview for viewing.

## 7. Decisions needed from you

1. **Who can edit**: Super Admin only to start (recommended), or also named "Editors" per document?
2. **Subdomain**: `office.ces-pl.com` OK? Who adds the DNS record?
3. **New version on every edit session** (recommended), or only when the editor clicks "Save as new version"?
4. **Readers' viewer**: switch Office files to the OnlyOffice viewer (recommended), or keep the current preview?
