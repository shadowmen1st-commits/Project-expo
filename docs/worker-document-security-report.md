# Worker Document Security & Protection Report

This document details the security safeguards implemented in the Hyperlocal Marketplace to protect sensitive worker KYC documents (Aadhaar, PAN, etc.) from unauthorized access, uploads, and data leakage.

## 1. Upload Sanitization and Validation
All document uploads pass through `backend/src/utils/fileValidator.js` before storage:

* **File Type (MIME) Restricting**: JPEG, PNG, WebP, and PDF files are accepted; executables, scripts, and other active file types are blocked.
* **Size Enforcement**: KYC documents are capped at 10 MB and profile photos at 5 MB. Oversized files are rejected with `400 Bad Request`.
* **Double Extension Filtering**: File names are checked for double extension bypass patterns (e.g., `malware.png.exe`). The upload is immediately blocked if detected.
* **Null Byte Detection**: Checked for null bytes (`%00`, `\0`) in the multipart filename or headers. These are caught during parse time and return `400 Bad Request`.
* **Path Traversal Shielding**: Filenames are URL-decoded and checked for directory traversal patterns (`../`, `..\`, `/`, `\`).
* **Signature Validation**: MIME type and extension are checked against file signatures before a document is accepted.
* **Persistent Private Storage**: New KYC file content is streamed into the MongoDB `verificationDocuments` GridFS bucket. It is not served from a public static directory or an ephemeral application filesystem.

## 2. Encryption of Sensitive Identifiers
To prevent unauthorized database leakage of personal identifiers (e.g., full Aadhaar card numbers, PAN numbers):
* **AES-256-GCM Encryption**: Full document numbers are encrypted using AES-256-GCM before database write. The initialization vector (IV) and authentication tag are stored alongside the encrypted payload.
* **Last 4 Digits Disclosure**: Only the last 4 digits of the card (e.g., `•••• •••• 1234`) are stored as plaintext to allow user dashboard verification.
* **No New Plaintext Hashes**: New uploads do not write an unkeyed hash of the full document number. A legacy `documentNumberHash` field remains for existing records, but new uploads do not populate it.

## 3. Strict Document Access Control
* **Owner-Only & Admin-Only Enforcement**: The authenticated worker who owns a document or an authorized admin role can access the document stream. Other workers and customers are denied.
* **Authenticated Streaming**: The access endpoint streams a selected front/back side from private storage after authorization; it does not issue public or signed file URLs.
* **No Cache Directives**: Document responses set `Cache-Control: private, no-store, max-age=0` and `X-Content-Type-Options: nosniff`.
* **Admin Access Auditing**: Admin document views create an audit event without recording file contents or full identifiers.

## 4. Sensitive Data Masking & Redaction
* **DTO Exclusion**: Public worker search results and public profile responses exclude document content, IDs, and document numbers. The authenticated worker's own verification response contains only the last four digits, review status, expiry metadata, and side-presence flags.
* **No Content Logging**: Upload and preview handlers do not log document buffers or full document numbers. Structured request logs omit request bodies and redact authentication credentials.
* **Audit Trails**: Audit logs track admin document views and worker uploads/replacements without storing document contents or full identifiers.

## 5. Worker KYC Workflow
* Aadhaar and PAN are required for worker verification; address proof and skill certificates are optional.
* Driving licences are required only when the selected service category is a driving service. Police verification remains available as a document card and requires its reference number and issue date.
* Each side can be uploaded or replaced independently. Re-uploading clears the prior review decision and returns the document to `UPLOADED`; it never approves a document.
* Submission and resubmission remain pending until an admin explicitly reviews and approves or rejects the worker's KYC.
