"""Corrects the Increment Letter's employer ESIC rate from 3.75% to 3.25%.

3.25% is the employer's statutory share (the employee's 0.75%, stated correctly two rows above,
is the other half). The Offer Letter's annexure already said 3.25%, so the two documents
contradicted each other on the same deduction.
"""
import sys
import zipfile

SRC, OUT = sys.argv[1], sys.argv[2]
OLD = "Company ESIC Contribution (3.75%)"
NEW = "Company ESIC Contribution (3.25%)"

zin = zipfile.ZipFile(SRC)
xml = zin.read("word/document.xml").decode("utf8")
if xml.count(OLD) != 1:
    sys.exit(f"ABORT: expected exactly 1 match, found {xml.count(OLD)}")
xml = xml.replace(OLD, NEW)
assert "(0.75%)" in xml, "the employee ESIC row must be untouched"
assert "3.75" not in xml, "a 3.75 figure is still left in the letter"

with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as zout:
    for item in zin.infolist():
        data = zin.read(item.filename)
        if item.filename == "word/document.xml":
            data = xml.encode("utf8")
        zout.writestr(item, data)
print(f"wrote {OUT}")
