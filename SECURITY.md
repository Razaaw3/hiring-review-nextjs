# Security

Resumes are personal data. This page lists the main risks, what protects against each, and what remains.

| Risk | Protection |
|---|---|
| Someone opens the app without permission | Shared password, required in production. Signed, expiring, HTTP-only cookies. Sign-in attempts are limited. |
| Another website sends requests as a signed-in reviewer | Same-site cookies, and cross-site changes are refused |
| Resume text runs as code in the browser | Pages add text only as text. A strict content security policy blocks inline and outside scripts. |
| Resume text runs as an Excel formula | Every exported text cell is stored as plain text |
| Resume text instructs the AI | See "Bias and safety" in the README. Tests are in `tests/unit/injection.test.ts`. |
| Harmful or huge files and requests | Only PDFs are read. Request size is checked before anything is read, and file, page and count limits apply. The container runs as an ordinary user. |
| Secrets or resumes reach Git | `.gitignore` covers `.env`, data, PDFs and exports. Keys are read only from the environment. |
| Another project's AWS account is charged | Bedrock credentials must be named for this app |
| Deleted resumes remain | The file, text, answers and database pages are erased. Tests check the disk. |
| Vulnerable dependencies | Versions are pinned. `npm audit`, type checks and ESLint run on every change. |

## What remains

- PDFs are read inside the app process, one at a time. A PDF built to hang the reader would block other uploads until a restart.
- Signing out clears the browser's cookie. A copied cookie stays valid for up to 12 hours or until a restart.
- Everyone shares one password, so the reviewer name on a correction is not proof of who made it.
- The sign-in limit applies to everyone together, so repeated wrong attempts can delay real reviewers for a minute.
- Data on disk is not encrypted by the app. Use an encrypted volume.
- The AI provider receives resume text and keeps it under its own terms.
- Deleting a resume here does not remove host backups or the provider's copy.
