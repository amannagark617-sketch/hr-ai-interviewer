# Template build scripts

Every other `.docx` in `backend/src/templates/` is a file HR authored in Word and uploaded.
The Job Description template is the exception: it is generated, because it is a layout (header,
details table, section headings, social-icon strip) rather than a letter someone typed.

```bash
cd backend/src/templates
python3 ../../../docs/templates/build-job-description.py \
    confirmation-letter.docx job-description.docx ../../../docs/templates/assets
```

- `confirmation-letter.docx` is the base, used only for `styles.xml` (real Heading1-4
  definitions), `numbering.xml`, fonts and theme. Its letterhead header part is replaced.
- `assets/band-header.png` is the letters' own logo + rule, cut from the letterhead artwork, and
  goes in as a real Word header. The footer is plain text (navy rule, company line, "Page X of Y")
  rather than the letters' red contact bar - HR asked for no letterhead-style footer on a JD.
- `assets/icon-*.png` are the brand glyphs (from the `simple-icons` package) on brand-colour tiles.
- The script prints the placeholder list it produced. Those names are what the field rules are
  keyed on: labels, hints, required fields, formats and date/amount rules for EVERY template live
  in `backend/src/data/templateFields.js`; character limits, defaults, multi-line and bullet
  fields in `documentTemplates.js`. Rename a placeholder and it has to be renamed there too.
- Run sizes must stay within the four the letters use (28 / 22 / 21 / 18); the script's header
  says why.

## Links on the icon strip

Hyperlinks are written against a marker host and resolved at render time from
`backend/src/data/companyLinks.js` (or the `COMPANY_*_URL` environment variables). An icon whose
URL is blank is left off the document entirely - `instagram`, `facebook` and `x` ship blank
because no verified URL was supplied.

The other `edit-*.py` scripts are the one-off edits made to existing letters, kept for the record.
