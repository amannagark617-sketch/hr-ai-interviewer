"""Fixes ten spelling / missing-space typos in the Appointment Letter's fixed text.
Each phrase must match exactly once in a single text run, or nothing is written."""
import sys, zipfile
SRC, OUT = sys.argv[1], sys.argv[2]
# (old, new, expected match count) - "Cheif" is in both signature blocks (letter and annexure).
FIXES = [
    ("Cheif Financial Officer", "Chief Financial Officer", 2),
    ("during the term of you employment", "during the term of your employment"),
    ("for termination, youshall not", "for termination, you shall not"),
    ("extend the retiringage", "extend the retiring age"),
    ("PF deductionasperapplicable laws", "PF deduction as per applicable laws"),
    ("any of your previousemployment", "any of your previous employment"),
    ("has been creditedtoanyof your", "has been credited to any of your"),
    ("as andwhen required", "as and when required"),
    ("return or destroysuchinformation", "return or destroy such information"),
    ("responsibilities / keyresultareas", "responsibilities / key result areas"),
    # found by the dictionary pass, same kind: missing spaces, and "celling" for "ceiling"
    ("ThankingYou", "Thanking You"),
    ("the furnishingof theConfidential Information", "the furnishing of the Confidential Information"),
    ("third partytothisAgreement any right", "third party to this Agreement any right"),
    ("allowances as listedin", "allowances as listed in"),
    ("false and/ormisleading information", "false and/or misleading information"),
    ("estoppel orotherwise", "estoppel or otherwise"),
    ("remain the propertyof thecompany.", "remain the property of the company."),
    ("obligation tocontribute over and above the PF wage celling limit", "obligation to contribute over and above the PF wage ceiling limit"),
]
z = zipfile.ZipFile(SRC)
xml = z.read("word/document.xml").decode("utf8")
FIXES = [f if len(f) == 3 else (*f, 1) for f in FIXES]
for old, new, expected in FIXES:
    n = xml.count(old)
    if n != expected:
        sys.exit(f"ABORT ({n} matches): {old!r}")
    xml = xml.replace(old, new)
with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as out:
    for item in z.infolist():
        out.writestr(item, xml.encode("utf8") if item.filename == "word/document.xml" else z.read(item.filename))
print(f"applied {len(FIXES)} replacements ({sum(f[2] for f in FIXES)} places)")
