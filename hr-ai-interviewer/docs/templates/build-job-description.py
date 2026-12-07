"""Builds the Job Description .docx template.

Deliberately NOT letterheaded: HR hands a JD to candidates and job boards, where the formal
letterhead (meant for addressed, signed letters) reads wrong and eats a third of every page. So
this one carries its own masthead instead — the same logo, the same red, the same AmbitionBox
badge as the letters, laid out as a hiring document rather than a letter.

The base .docx is still confirmation-letter.docx, for its styles.xml (real Heading1/Heading2
definitions, which mammoth maps to <h1>/<h2> in the PDF fallback), numbering.xml (the bullet
list), fonts and theme. Everything letterhead-specific is stripped: the header part itself is
deleted, not just dereferenced, because docxBackgroundImages.js scans every word/headerN.xml and
would otherwise composite the letterhead back on in the finished PDF.
"""
import re
import sys
import zipfile

SRC, OUT, LOGO = sys.argv[1], sys.argv[2], sys.argv[3]

# Type scale and palette are measured off the letters themselves (Increment Letter is the
# reference HR supplied): Sylfaen throughout, body at 10.5pt, every table cell a step down at
# 9pt, the document title at 14pt in letter-spaced navy with a short rule under it. Nothing in
# this file is invented - each value below appears in the existing letters.
#
# The letters only ever use four run sizes: 28 (document title), 22 (sub-heading), 21 (body) and
# 18 (table cell / small print). Nothing here may fall outside that set - an off-scale size is
# what makes a document read as "not one of ours" even when the font and colours are right.
FONT = 'Sylfaen'
SZ_BODY = '21'      # 10.5pt - body paragraphs
SZ_CELL = '18'      # 9pt    - everything inside a table, as in the compensation break-up
SZ_META = '18'      # 9pt    - the meta line under the job title
SZ_SMALL = '18'     # 9pt    - the masthead tagline and footer line
SZ_HEAD = '22'      # 11pt   - section heading
SZ_DOCTITLE = '28'  # 14pt   - "JOB DESCRIPTION", matching "INCREMENT LETTER"
SZ_TITLE = '22'     # 11pt   - the role name, the same step the letters give a sub-heading
NAVY = '002060'    # the document title and section headings
BAR = '1F3864'     # a table's header row fill, white bold caps on top
LABEL = 'D5DCE4'   # the pale blue-grey a label column / sub-header bar is filled with
CALLOUT = 'DEEAF6' # the lighter blue of the letters' highlight box
INK = '2C2C2C'     # body text
GREY = '525252'    # secondary lines and table labels
RULE = 'BFBFBF'    # table borders

# Relationship ids that already exist in confirmation-letter.docx and are reused as-is:
#   rId8  -> the AmbitionBox hyperlink        rId9 -> media/image2.png (the 4.7 rating badge)
# rId20 is added below for the logo cropped out of the old letterhead artwork.
REL_BADGE_LINK = 'rId8'
REL_BADGE_IMG = 'rId9'
REL_LOGO_IMG = 'rId20'

_img_uid = [1000]


def esc(t):
    return t.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')


def rpr(bold=False, size=SZ_BODY, color=INK, italic=False, caps=False, spacing=None,
        underline=False):
    out = f'<w:rFonts w:ascii="{FONT}" w:hAnsi="{FONT}" w:cs="{FONT}"/>'
    if bold:
        out += '<w:b/><w:bCs/>'
    if italic:
        out += '<w:i/>'
    if caps:
        out += '<w:caps/>'
    if color:
        out += f'<w:color w:val="{color}"/>'
    if spacing:
        out += f'<w:spacing w:val="{spacing}"/>'
    out += f'<w:sz w:val="{size}"/><w:szCs w:val="{size}"/>'
    if underline:
        out += '<w:u w:val="single"/>'
    return f'<w:rPr>{out}</w:rPr>'


def run(text, **kw):
    return f'<w:r>{rpr(**kw)}<w:t xml:space="preserve">{esc(text)}</w:t></w:r>'


def para(text='', align=None, before=0, after=60, line='276', style=None, border=None,
         shade=None, indent=None, runs=None, **kw):
    ppr = '<w:pPr>'
    if style:
        ppr += f'<w:pStyle w:val="{style}"/>'
    if border:
        ppr += f'<w:pBdr><w:bottom w:val="single" w:sz="{border[0]}" w:space="{border[1]}" w:color="{border[2]}"/></w:pBdr>'
    if shade:
        ppr += f'<w:shd w:val="clear" w:color="auto" w:fill="{shade}"/>'
    if indent:
        ppr += f'<w:ind w:left="{indent}"/>'
    ppr += f'<w:spacing w:before="{before}" w:after="{after}" w:line="{line}" w:lineRule="auto"/>'
    if align:
        ppr += f'<w:jc w:val="{align}"/>'
    ppr += rpr(**kw) + '</w:pPr>'
    body = runs if runs is not None else (run(text, **kw) if text else '')
    return f'<w:p>{ppr}{body}</w:p>'


def heading(text):
    """A section heading.

    Carries BOTH the real Heading2 style and the direct red/size formatting. Drive's importer (the
    preferred PDF renderer) honours the direct formatting; mammoth drops it but maps the style to
    an <h2>, which docxToPdf.js's print stylesheet then colours and sizes to match. Either path
    ends up looking the same.
    """
    return para(text, style='Heading2', before=280, after=90, bold=True, size=SZ_HEAD,
                color=NAVY, caps=True, spacing='14', border=(4, 3, 'C9D3E4'))


def bullet(text):
    ppr = ('<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'
           '<w:spacing w:before="0" w:after="50" w:line="276" w:lineRule="auto"/>'
           '<w:ind w:left="400" w:hanging="260"/>' + rpr() + '</w:pPr>')
    return f'<w:p>{ppr}{run(text)}</w:p>'


def image_run(rel_id, cx, cy, name):
    """An inline picture. cx/cy are EMU (914400 per inch)."""
    _img_uid[0] += 1
    uid = _img_uid[0]
    return (
        f'<w:r><w:rPr><w:noProof/></w:rPr><w:drawing>'
        f'<wp:inline distT="0" distB="0" distL="0" distR="0">'
        f'<wp:extent cx="{cx}" cy="{cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>'
        f'<wp:docPr id="{uid}" name="{name}"/>'
        f'<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>'
        f'<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
        f'<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        f'<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        f'<pic:nvPicPr><pic:cNvPr id="{uid}" name="{name}"/><pic:cNvPicPr/></pic:nvPicPr>'
        f'<pic:blipFill><a:blip r:embed="{rel_id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
        f'<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>'
        f'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
        f'</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>')


def link(rel_id, inner):
    return f'<w:hyperlink r:id="{rel_id}">{inner}</w:hyperlink>'


def cell(width, paras, shade=None, valign='center', borders=None, margins=None):
    tcpr = f'<w:tcPr><w:tcW w:w="{width}" w:type="dxa"/>'
    if borders is not None:
        tcpr += '<w:tcBorders>' + ''.join(
            f'<w:{side} w:val="{val}" w:sz="{sz}" w:space="0" w:color="{col}"/>'
            for side, val, sz, col in borders) + '</w:tcBorders>'
    if shade:
        tcpr += f'<w:shd w:val="clear" w:color="auto" w:fill="{shade}"/>'
    if margins:
        tcpr += ('<w:tcMar>'
                 + ''.join(f'<w:{k} w:w="{v}" w:type="dxa"/>' for k, v in margins.items())
                 + '</w:tcMar>')
    tcpr += f'<w:vAlign w:val="{valign}"/></w:tcPr>'
    return f'<w:tc>{tcpr}{"".join(paras)}</w:tc>'


NO_BORDERS = [(s, 'nil', 0, 'auto') for s in ('top', 'left', 'bottom', 'right')]


def tbl(rows, grid, borders='grid', indent=0):
    if borders == 'grid':
        b = ''.join(f'<w:{s} w:val="single" w:sz="4" w:space="0" w:color="DCDCDC"/>'
                    for s in ('top', 'left', 'bottom', 'right', 'insideH', 'insideV'))
    else:
        b = ''.join(f'<w:{s} w:val="nil" w:sz="0" w:space="0" w:color="auto"/>'
                    for s in ('top', 'left', 'bottom', 'right', 'insideH', 'insideV'))
    out = (f'<w:tbl><w:tblPr><w:tblW w:w="{sum(grid)}" w:type="dxa"/>'
           f'<w:tblInd w:w="{indent}" w:type="dxa"/>'
           f'<w:tblBorders>{b}</w:tblBorders>'
           '<w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="130" w:type="dxa"/>'
           '<w:bottom w:w="60" w:type="dxa"/><w:right w:w="130" w:type="dxa"/></w:tblCellMar>'
           '<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>'
           + ''.join(f'<w:gridCol w:w="{g}"/>' for g in grid) + '</w:tblGrid>')
    for r in rows:
        out += '<w:tr><w:trPr><w:cantSplit/></w:trPr>' + ''.join(r) + '</w:tr>'
    return out + '</w:tbl>'


def facts(rows, label_w=3000, value_w=6400):
    """The 'at a glance' table, built like the letters' own detail tables: a navy header bar in
    white caps, then navy bold labels against a pale blue wash."""
    trs = [[cell(label_w + value_w, [para('Little Nap Designs Pvt. Ltd.', align='center',
                                          after=0, bold=True, size=SZ_CELL, color='FFFFFF',
                                          caps=True, spacing='16')], shade=BAR)],
           [cell(label_w + value_w, [para('Role Details', align='center', after=0, bold=True,
                                          size=SZ_CELL, color=INK, caps=True,
                                          spacing='16')], shade=LABEL)]]
    for label, value in rows:
        trs.append([
            cell(label_w, [para(label, after=0, bold=True, size=SZ_CELL, color=INK)],
                 shade=LABEL),
            cell(value_w, [para(value, after=0, size=SZ_CELL)]),
        ])
    # Row 1 spans both columns; a fixed-layout table takes that from the gridSpan.
    for i in (0, 1):
        trs[i][0] = trs[i][0].replace('<w:vAlign', '<w:gridSpan w:val="2"/><w:vAlign')
    return tbl(trs, [label_w, value_w])


body = []

# ------------------------------------------------------------------ masthead
# Logo and company line centred, then one red rule. This is what replaces the letterhead — kept
# as plain centred paragraphs rather than a layout table so it survives BOTH PDF renderers
# identically (mammoth drops a table's "no borders" and would draw a box around the logo).
body.append(para(runs=image_run(REL_LOGO_IMG, 1600200, 969010, 'Little Nap Recliners'),
                 align='center', after=30))
body.append(para('Little Nap Designs Pvt. Ltd.', align='center', after=20, bold=True,
                 size=SZ_HEAD, color=NAVY, caps=True, spacing='16'))
body.append(para('Joy of Comfort  |  Premium recliners, made in India since 2011',
                 align='center', after=0, size=SZ_SMALL, color=GREY))
body.append(para(after=0, before=60, size='4', border=(8, 1, NAVY)))

# --------------------------------------------------------------------- title
body.append(para('Job Description', style='Heading3', align='center', before=240, after=80,
                 size=SZ_DOCTITLE, color=NAVY, caps=True, spacing='60', bold=True,
                 underline=True))
body.append(para('[Job Title]', style='Heading1', align='center', after=30, bold=True,
                 size=SZ_TITLE, color=INK))
body.append(para('[Department]  |  [Location]  |  [Employment Type]', align='center', after=180,
                 size=SZ_META, color=GREY))

# ------------------------------------------------------- the role at a glance
# Everything a candidate screens on, in the first thing they see. Salary, working days and the
# apply contact are the ones the old JD left out entirely, which is why they lead here.
body.append(facts([
    ('Position', '[Job Title]'),
    ('Department', '[Department]'),
    ('Location', '[Location]'),
    ('Employment type', '[Employment Type]'),
    ('Experience', '[Experience Required]'),
    ('Salary range', '[Salary Range]'),
    ('Working days & hours', '[Working Days and Hours]'),
    ('Reports to', '[Reports To]'),
]))

# ------------------------------------------------------------------ the role
body.append(heading('About the role'))
body.append(para('[Job Brief]'))

body.append(heading('What you will do'))
body.append(para('[Key Responsibilities]'))

body.append(heading('What we are looking for'))
body.append(para('[Skills Required]'))

body.append(heading('Qualification'))
body.append(para('[Qualification]'))

body.append(heading('What we offer'))
body.append(para('[What We Offer]'))

# ---------------------------------------------------------------- about us
body.append(heading('About Little Nap Recliners'))
body.append(para(
    'Little Nap Recliners is the flagship brand of Little Nap Designs Pvt. Ltd. We have been '
    'designing and manufacturing premium recliners in India since 2011.'))
body.append(para(
    'Today we are a team of 500+ people, with 19 exclusive showrooms across India and two of our '
    'own manufacturing plants. We work with international partners including La-Z-Boy (USA) and '
    'Seating Spectrum (Malaysia), and our recliners are used in homes, home theatres, multiplexes, '
    'hospitals, clubhouses and luxury spaces across the country.'))

# The rating badge is the same artwork the letters carry, reused here as a real inline picture so
# the whole badge is a live link to the AmbitionBox page (a letterhead can only do that through a
# PDF annotation — see letterheadOverlay.js — which a JD without a letterhead never gets). It
# sits in the letters' own highlight box: the lighter blue wash inside a thin navy rule, exactly
# as the Increment Letter frames its headline figure.
CALLOUT_BORDER = [(side, 'single', 6, NAVY) for side in ('top', 'left', 'bottom', 'right')]
body.append(tbl([[
    cell(2300, [para(runs=link(REL_BADGE_LINK,
                               image_run(REL_BADGE_IMG, 1325880, 618490, 'AmbitionBox rating')),
                     after=0)], shade=CALLOUT,
         borders=[('top', 'single', 6, NAVY), ('left', 'single', 6, NAVY),
                  ('bottom', 'single', 6, NAVY), ('right', 'nil', 0, 'auto')]),
    cell(7100, [
        para('Do not take our word for it.', after=30, bold=True, size=SZ_CELL, color=INK),
        para('Our own employees rate Little Nap 4.7 out of 5 on AmbitionBox. Tap the badge to '
             'read their reviews before you apply.', after=0, size=SZ_CELL, color=GREY),
    ], shade=CALLOUT,
         borders=[('top', 'single', 6, NAVY), ('right', 'single', 6, NAVY),
                  ('bottom', 'single', 6, NAVY), ('left', 'nil', 0, 'auto')]),
]], [2300, 7100], borders='none'))

body.append(para(before=120, after=60, size='2'))
body.append(tbl([
    [cell(3000, [para('Website', after=0, bold=True, size=SZ_CELL, color=INK)], shade=LABEL),
     cell(6400, [para('www.littlenap.in', after=0, size=SZ_CELL)])],
    [cell(3000, [para('LinkedIn', after=0, bold=True, size=SZ_CELL, color=INK)], shade=LABEL),
     cell(6400, [para('linkedin.com/company/little-nap-recliners', after=0, size=SZ_CELL)])],
    [cell(3000, [para('YouTube', after=0, bold=True, size=SZ_CELL, color=INK)], shade=LABEL),
     cell(6400, [para('youtube.com/@littlenaprecliners', after=0, size=SZ_CELL)])],
    [cell(3000, [para('Employee reviews', after=0, bold=True, size=SZ_CELL, color=INK)], shade=LABEL),
     cell(6400, [para('ambitionbox.com/overview/little-nap-recliners-overview', after=0,
                      size=SZ_CELL)])],
], [3000, 6400]))

# -------------------------------------------------------------------- apply
body.append(heading('How to apply'))
body.append(para('[How To Apply]'))

body.append(heading('Equal opportunity'))
body.append(para(
    'Little Nap Designs Pvt. Ltd. is an equal opportunity employer. We consider every applicant '
    'on merit, regardless of gender, religion, caste, age, marital status or disability. Our '
    'workplace is governed by a zero-tolerance POSH policy.'))

# ------------------------------------------------------------------- footer
body.append(para(before=240, after=80, size='4', border=(8, 1, NAVY)))
body.append(para('Little Nap Designs Pvt. Ltd.', align='center', after=20, bold=True,
                 size=SZ_SMALL, color=NAVY, caps=True, spacing='16'))
body.append(para('844, M.G. Road, Ghitorni, New Delhi - 110030, India  |  IVR +91 88828 00600  '
                 '|  info@littlenap.in  |  www.littlenap.in', align='center', after=0,
                 size=SZ_SMALL, color=GREY))

# --------------------------------------------------------------------- write
zin = zipfile.ZipFile(SRC)
xml = zin.read('word/document.xml').decode('utf8')

# No letterhead: drop the header reference and give the page ordinary print margins instead of the
# oversized ones that were only there to clear the letterhead artwork.
sectpr = re.search(r'<w:sectPr.*?</w:sectPr>', xml, re.S).group(0)
sectpr = re.sub(r'<w:headerReference[^/]*/>', '', sectpr)
sectpr = re.sub(r'<w:pgMar[^/]*/>',
                '<w:pgMar w:top="1000" w:right="1000" w:bottom="900" w:left="1000" '
                'w:header="0" w:footer="0" w:gutter="0"/>', sectpr)

head = xml[:xml.index('<w:body>') + len('<w:body>')]
new_xml = head + ''.join(body) + sectpr + '</w:body></w:document>'

rels = zin.read('word/_rels/document.xml.rels').decode('utf8')
rels = re.sub(r'<Relationship Id="rId10"[^>]*/>', '', rels)   # the header part
rels = re.sub(r'<Relationship Id="rId7"[^>]*/>', '', rels)    # the signature image
rels = rels.replace('</Relationships>',
                    f'<Relationship Id="{REL_LOGO_IMG}" Type="http://schemas.openxmlformats.org/'
                    'officeDocument/2006/relationships/image" Target="media/logo.png"/>'
                    '</Relationships>')

# header1.xml has to be deleted, not merely dereferenced: docxBackgroundImages.js scans every
# word/headerN.xml in the package and would composite the letterhead straight back onto the PDF.
DROP = {'word/header1.xml', 'word/_rels/header1.xml.rels',
        'word/media/image3.jpeg', 'word/media/image1.png'}

with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED) as zout:
    for item in zin.infolist():
        if item.filename in DROP:
            continue
        data = zin.read(item.filename)
        if item.filename == 'word/document.xml':
            data = new_xml.encode('utf8')
        elif item.filename == 'word/_rels/document.xml.rels':
            data = rels.encode('utf8')
        elif item.filename == '[Content_Types].xml':
            data = data.decode('utf8').replace(
                '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>',
                '').encode('utf8')
        zout.writestr(item, data)
    zout.write(LOGO, 'word/media/logo.png')

print(f'wrote {OUT}')
print('placeholders:', re.findall(r'\[([^\[\]]{1,60}?)\]', new_xml))
