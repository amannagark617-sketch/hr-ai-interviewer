"""Raises the Appointment Letter's PF threshold from 15,000 to 25,000.

Both places the Offer Letter was already changed in: the "if your basic salary is more than"
condition, and the qualifying-amount figure in the PF paragraph. Fixed text in both letters, not
a placeholder - it is a statutory figure the company applies uniformly, not a per-employee term.
"""
import sys
import zipfile

SRC, OUT = sys.argv[1], sys.argv[2]

REPLACEMENTS = [
    ("1) If your basic salary is more than Rs.15000/- per month, and",
     "1) If your basic salary is more than Rs.25000/- per month, and"),
    ("it will be 12% of the qualifying amount (i.e. Rs.15,000/-) by default",
     "it will be 12% of the qualifying amount (i.e. Rs.25,000/-) by default"),
]

zin = zipfile.ZipFile(SRC)
xml = zin.read("word/document.xml").decode("utf8")
for old, new in REPLACEMENTS:
    if xml.count(old) != 1:
        sys.exit(f"ABORT: expected exactly 1 match, found {xml.count(old)}: {old!r}")
    xml = xml.replace(old, new)
assert "15000" not in xml and "15,000" not in xml, "a 15,000 figure is still left in the letter"

with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as zout:
    for item in zin.infolist():
        data = zin.read(item.filename)
        if item.filename == "word/document.xml":
            data = xml.encode("utf8")
        zout.writestr(item, data)
print(f"wrote {OUT}")
