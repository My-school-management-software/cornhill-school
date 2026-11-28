# CORNHILL V86 — restore Director's original Nursery report-card structure (source-bound Windows patch)

**Reason:** V85's Nursery colour boxes used one palette per learning area and did not use End-of-Term performance marks. The Director clarified that the originally supplied **Cornhill Nursery Report Card.png** must remain the default visual structure and that remarks/colour must follow **End-of-Term** scores.

## Original user-provided visual reference reopened

The source image shows: upper-left crest, school heading and slogan, navy Nursery title ribbon, left learner identity/photo panel, right four-colour Performance Guide, grouped Beginning / Midterm / End-of-Term assessment columns (Marks and Out of), individual Total Marks, Performance Level, Comment, end-term Overall Total and Aggregate/Division slots, Teacher's Comments and Headteacher's Remarks side-by-side, signature/date lines, next-term row and navy footer. The user has also approved the school motto **WE SHARE ONE DREAM**. The original is landscape in aspect; V86 requests **A4 landscape** only when printing Nursery cards. Personal photograph from the user's original reference was NOT included in V86.

Band mapping follows the original sample: Excellent 80–100 green, Very Good 65–79 blue, Good 50–64 yellow, Fair 0–49 pink/red. **These colours are now based on the saved End-of-Term subject mark, not the subject name, Beginning or Midterm score, or the combined three-assessment total.** If the End-of-Term subject has a recorded teacher comment, print that comment only. If no comment exists with a verified End-of-Term score, use the corresponding published performance label, not an invented teacher comment.

## Implemented staged patch (not yet installed in Windows)

`CORNHILL-V86-RESTORE-ORIGINAL-NURSERY-REPORT-CARD.zip`, generated in conversation:
- Exact-source guard requires the V85 installed `public/academics.js` SHA-256 `b41417954311563b28057b4470f96067f330ce2fcfbbd6f6f579687b38eebb3e`, and compares existing `public/academics.css` text against source-derived V85 reference after normalising only CRLF line endings.
- Backup, source syntax test, 63 focused Node tests, staged appending-only style changes, installed hash check and rollback.
- Pure score classifier uses saved EOT score/maximum with field/identity checks, same learner/class/term/year snapshots from existing *protected GET* `/academics/learners/:id/report-cards`. No fake beginning/midterm scores; no fake aggregate/divisions, photo, dates or school contact data.
- Nursery original structure is default in `buildReportCard`, with blank Class Teacher and Headteacher handwritten-signature areas respecting Director's signature mode, and one blank physical stamp box near the Headteacher; no digital signature/stamp fabrication.
- Other grade report structures unchanged; no migration, data or finance writes. Output contains synthetic screenshot preview only.
- Print-media Chromium check: one synthetic Nursery card 7 rows and 4 bands, no runtime JavaScript errors; about **694px** content height at 1062px landscape print width vs approximately 733px printable landscape A4 height, but genuine A4 printer and actual saved school report acceptance are **still required**.

## Known gaps

Current saved report DTO includes class/learner name, pupil code, assessment type, subject results, score/maxScore, teacher comment, aggregate, division, etc, but not gender, pupil photo, next-term start or school contact in that immutable report snapshot. Placeholders are shown rather than inventing personal or official details. Earlier local audit had zero saved report-card snapshots: ensure authorised real report generation and subject completeness prior to issuance. None of this patch changes report snapshots.

**Five formal release blockers still 0/5 accepted.** No authenticated printer acceptance, Windows source modification, cloud sync, EXE or APK completed by authoring this documentation or staged ZIP. The accompanying user PowerShell installer is the next executable step; it stops on any incompatible source.
