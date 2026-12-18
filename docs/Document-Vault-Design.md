# Document Vault — design

**Status:** design agreed on 12 Dec 2026. Not built yet.
**Where:** MIRA website first, opening in its own browser tab with its own Drive-style layout (see 4.0). The mobile app comes in a later release.
**Mockups:** the 4 screens shared on 14 Dec 2026: home, Add document, Manage Documents, Viewer.

---

## 1. What it is

A place in MIRA for company documents: policies, BOM verification sheets, SOPs and forms.

- The Super Admin uploads a document and chooses who can see it.
- Everyone else opens **Document Vault** and sees only the documents meant for them, sorted into folders.
- People don't have to click "I have read this". The document simply appears in their folders.

---

## 2. Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Who uploads and manages | **Super Admin only** |
| 2 | Who can see a document | Everyone, or any mix of the following, and a person sees it if they match **any one** of the choices:<br>• departments<br>• designations<br>• roles<br>• all Project Managers, or the PMs of chosen projects<br>• named people |
| 3 | When the audience is worked out | **Live.** Someone who joins a department later sees that department's documents right away. Someone who moves out of it stops seeing them. |
| 4 | "I have read this" | **No.** There's no acknowledgement step. (The design leaves room for e-sign later.) |
| 5 | View or download | Set **per document**: *View only* or *View & download* |
| 6 | Watermark | Documents set to *View only* show a faint watermark with the reader's **name and the date** |
| 7 | Logging | Every **open** and **download** is recorded (who, which document and version, when) |
| 8 | Folders | Starting folders: **Company Policy, HR Policy, BOM Verification, SOPs & Forms**. The Super Admin can add, rename and reorder folders. |
| 9 | Versions | Uploading a new file keeps the old one as history. Readers see only the latest version; the Super Admin sees all of them. |
| 10 | Review and expiry | Optional per document. **Review date:** the Super Admin is reminded to check it. **Expiry date:** after it, readers no longer see the document. |
| 11 | Notification | An **in-app notification** goes to the audience when a document or a new version is published. No email. |
| 12 | Platforms | **Website first**, mobile app later |
| 13 | Layout | Opens in a **new browser tab** as its own app, with a Drive-style sidebar (decided 14 Dec) |
| 14 | Starred and Recent | Each person can star documents, and the vault remembers what they opened recently (from the mockups) |

---

## 3. Who can do what

| Action | Super Admin | Everyone else |
|---|---|---|
| Create, rename and reorder folders | ✅ | — |
| Upload a document, or a new version of one | ✅ | — |
| Set the audience, view/download, review and expiry dates | ✅ | — |
| Unpublish or delete a document | ✅ | — |
| See version history and the open/download log | ✅ | — |
| See documents meant for them | ✅ (sees all) | ✅ |
| Download | ✅ | Only if the document allows it |

---

## 4. Screens (website)

### 4.0 Opens as its own app, in a new browser tab
- Clicking **Document Vault** in MIRA's menu opens it in a **new browser tab** (e.g. `/vault`), not inside the normal MIRA page.
- That tab has its **own layout**, like Google Drive, as in the mockups of 14 Dec:
  - **Top bar:** MIRA logo, a big "Search in Document Vault" box (⌘K), help, notifications, and the user's photo and name.
  - **Left sidebar:**
    - a **+ New** button (Super Admin only: Upload, New folder);
    - **Document Vault** (all my documents);
    - **Recent**, the documents I opened lately;
    - **Starred**, the documents I starred;
    - **Folders**, a list that can be expanded: Company Policy, HR Policy, BOM Verification, SOPs & Forms.
  - **Super Admin only, in the sidebar:** Manage Documents, Folders, Review & Expiry, Reports (open/download log).
- The tab uses the same login as MIRA, so nobody signs in again. If you're logged out, it sends you to MIRA's login page and then back to the vault.

### 4.1 Document Vault home (everyone)
- The breadcrumb, the title "Document Vault", and a one-line description.
- **Folder cards**, one per folder in its own colour (blue, purple, green, yellow), with the number of documents the person can see. Clicking a card opens that folder.
- One filter row: search by name, the **All Folders** dropdown, the **New in the last 30 days** toggle, and a **list/grid** view switch.
- **Table** columns:
  - Name, with a file-type icon (PDF, Word, Excel…);
  - Folder, as a coloured chip;
  - Version, as a pill;
  - Updated on;
  - Actions: **View**, **Download** (only when allowed), and **⋯** (Star, Details).
- At the bottom: "Showing 1–7 of 90", rows per page, and page numbers.

### 4.2 Viewer (everyone)
- Opens in the same tab.
- The breadcrumb, the file name, and a **View only** badge when the document is view-only.
- A **star** button.
- An info strip with the folder, version, last-updated date, and who updated it.
- The **PDF viewer**:
  - page thumbnails on the left;
  - page x / y;
  - zoom;
  - full screen.
- A *View only* document shows a large faint diagonal watermark with the reader's **name and the date**, and has no download or print button.
- Word, Excel and PowerPoint files are converted to PDF on the server for viewing. The original file can be downloaded only when downloading is allowed.

### 4.3 Manage Documents (Super Admin)
- The breadcrumb "Document Vault › Manage Documents", with **Upload** and **New Folder** buttons.
- **KPI cards:** Total Documents, Published, Due for Review, Expired. Each one can be clicked to filter the table.
- A filter row: select all, search, Filter (folder, status, access), Columns, **Export** (Excel).
- **Table** columns:
  - checkbox;
  - Name (with icon, version and size);
  - Folder;
  - **Audience summary**, e.g. "HR Team (48 users)";
  - **View & download setting**;
  - Review date;
  - Expiry date;
  - **Opens**;
  - **Status**: Draft, Published, Expired or Unpublished.
- **Row menu:** View, Edit, Upload new version, Version history, Open/download log, Unpublish, Delete.
- Rows per page and page numbers.

### 4.4 Add / Edit document (Super Admin, pop-up)
- **Drag & drop area**, or browse. Accepts PDF, DOCX, XLSX, PPTX, PNG and JPG.
- **Title***, **Folder***, and a **Description** (up to 500 characters).
- **Audience*** as tiles: **Everyone · Departments · Designations · Roles · Project Managers · Named people**.
  - Picking a tile opens the choices for it.
  - More than one tile can be used; someone who matches any of them sees the document.
  - A live count line below, e.g. "**42 people** will see this".
- **Access***:
  - **View only**: people can open and view the file;
  - **View & download**: they can also download a copy.
- **Review date** and **Expiry date**, both optional.
- Buttons: **Save as draft** or **Publish**.

### 4.5 Parts of the mockups not in the first build
The mockups were generated, and some of what they show was never agreed:
- **My Drive, Shared with me, Trash and Storage** don't fit this design. Only the Super Admin uploads, and nobody has a personal drive.
- **Contracts and Compliance** in the sidebar.
- **"Owner"** columns.
- Trend percentages on the KPI cards (e.g. "+6.2% from last 30 days").

Tell me if any of these should be added.

## 5. Data (new tables)

The SQL is handed to you to apply, as with the other new tables.

- **DocumentFolder**: id, companyId, name, sortOrder, createdAt.
- **VaultDocument**:
  - id, companyId, folderId, title, description;
  - status (DRAFT / PUBLISHED / UNPUBLISHED);
  - allowDownload;
  - audience (JSON: `everyone`, departmentIds, designationIds, roles, `allPMs`, projectIds, employeeIds);
  - reviewDate, expiryDate;
  - currentVersionId;
  - createdById, createdAt, updatedAt.
- **VaultDocumentVersion**: id, documentId, versionNo, fileUrl, fileName, mimeType, sizeBytes, uploadedById, uploadedAt, note.
- **VaultDocumentAccessLog**: id, documentId, versionId, employeeId, action (OPEN / DOWNLOAD), at. This also supplies "Recent" and the "Opens" count.
- **VaultDocumentStar**: documentId, employeeId, createdAt (for "Starred").

Files are stored the same way as other MIRA uploads, and are served only through a checked link: the server checks the audience on every request.

---

## 6. Server rules

- Only the Super Admin can upload, edit, publish or delete.
- When anyone else opens a document, the server checks four things: it's published, it hasn't expired, the person matches the audience, and (for downloads) downloading is allowed. If any check fails, it returns "not found".
- The watermark is added on the server for *View only* PDFs and images, so it can't be removed in the browser.
- Each open and download writes one log row.
- When something is published, everyone in the audience gets a notification.
- **Daily job:** remind the Super Admin about documents whose review date has passed. Expired documents simply stop showing to readers; nothing is deleted.

---

## 7. Later, not in the first build

- **Mobile app:** a Document Vault screen with the same folders and viewer.
- **E-sign or acknowledgement:** left out on purpose for now, but the version and log tables already support "who signed which version".
- **Email** on publish, if ever wanted.

---

## 8. Suggested build order

1. Tables, upload and storage, and the server's audience check.
2. The Super Admin's Manage tab and the Upload pop-up.
3. The reader's Document Vault page and the viewer, with the watermark.
4. Versions, the open/download log, and review and expiry dates with the daily reminder.
5. Notifications on publish.
6. Test locally on a few real documents, then push.
