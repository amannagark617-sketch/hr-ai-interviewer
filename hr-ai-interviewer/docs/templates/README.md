# Template build scripts

Every other `.docx` in `backend/src/templates/` is a file HR authored in Word and uploaded.
The Job Description template is the exception: it is generated, because it is a layout
(masthead, detail table, section headings) rather than a letter someone typed.

```bash
cd backend/src/templates
python3 ../../../docs/templates/build-job-description.py \
    confirmation-letter.docx job-description.docx ../../../docs/templates/little-nap-logo.png
```

- `confirmation-letter.docx` is the base, used only for its `styles.xml` (real Heading1/2/3
  definitions), `numbering.xml` (the bullet list), fonts and theme. Its letterhead header part
  is deleted by the script.
- `little-nap-logo.png` was cropped out of the old letterhead artwork, so the masthead uses the
  same logo as every letter.
- The script prints the placeholder list it produced. Those names are what
  `documentTemplates.js` keys `FIELD_CHAR_LIMITS` / `FIELD_DEFAULTS` / `MULTILINE_FIELDS` on, so
  if a placeholder is renamed here it has to be renamed there too.

Needs only the standard library (`zipfile`, `re`).
