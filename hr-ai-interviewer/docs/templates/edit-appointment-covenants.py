"""Makes the Appointment Letter's restrictive-covenant terms fillable.

Clauses 16-18 hard-coded a 6-month non-compete, a 6-month non-solicitation, and Rs 50,000 /
Rs 25,000 of liquidated damages and penalty. Those vary by position, so each becomes a
placeholder with the current value as its default (see FIELD_DEFAULTS in documentTemplates.js) -
a letter nobody edits comes out exactly as it does today.

The probation "06 months" earlier in the letter is a different clause entirely and is deliberately
left alone; every replacement below is anchored on enough surrounding words that it can only match
the intended clause.
"""
import sys
import zipfile

SRC, OUT = sys.argv[1], sys.argv[2]

REPLACEMENTS = [
    # 16. Non-Compete
    ("for a period of 6 months following the termination of employment, regardless of the",
     "for a period of [Non-Compete Period] following the termination of employment, regardless of the"),
    # 17 a) Non-Solicitation of Customers
    ("for a period of 6 months following the termination of employment, the Employee agrees",
     "for a period of [Non-Solicitation Period] following the termination of employment, the Employee agrees"),
    # 17 b) Non-Solicitation of Employees - same period as (a), so the same field drives both
    ("for a period of 6 months after the termination of employment, you will not",
     "for a period of [Non-Solicitation Period] after the termination of employment, you will not"),
    # 18 a) Liquidated Damages. The stray space before the comma is in the original; fixed here
    # since the surrounding text is being rewritten anyway.
    ("in the amount of Rs 50,000 , which you acknowledge",
     "in the amount of Rs [Liquidated Damages Amount], which you acknowledge"),
    # 18 b) Penalty
    ("to pay a penalty of Rs 25,000 for each instance",
     "to pay a penalty of Rs [Penalty Amount] for each instance"),
]

zin = zipfile.ZipFile(SRC)
xml = zin.read("word/document.xml").decode("utf8")

for old, new in REPLACEMENTS:
    count = xml.count(old)
    if count != 1:
        sys.exit(f"ABORT: expected exactly 1 match, found {count}: {old!r}")
    xml = xml.replace(old, new)

assert "06 months" in xml, "the probation clause must be untouched"

with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as zout:
    for item in zin.infolist():
        data = zin.read(item.filename)
        if item.filename == "word/document.xml":
            data = xml.encode("utf8")
        zout.writestr(item, data)

print(f"wrote {OUT}")
for _, new in REPLACEMENTS:
    print("  ", new[:90])
