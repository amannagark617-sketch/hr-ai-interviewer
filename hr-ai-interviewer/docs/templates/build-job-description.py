"""Builds the Job Description .docx template.

    python3 build-job-description.py <base.docx> <out.docx> <assets-dir>

Laid out the way the letters are, because HR's complaint was that the JD "looks different":

  * Header  - the letters' own logo + grey rule, as a real Word header (full page width).
  * Footer  - a plain one: thin navy rule, company line and "Page X of Y". Deliberately NOT the
              letters' red contact bar - HR did not want letterhead-style artwork at the foot of a
              JD. It is still a real Word footer, so it sits at the BOTTOM of every page instead
              of floating mid-page after the last paragraph.
  * Title   - 14pt navy letter-spaced caps with the short navy rule under it (Offer Letter).
  * Tables  - black TableGrid borders, a navy header bar, a F4F7FB label column (Offer Letter).
  * Headings- 11pt bold navy, no caps, no rule (Appointment Letter's "Heading9").

No full-page letterhead artwork (the grey swoosh) - the bands are cut from it with the swoosh
flattened out, so the page stays clean while the header and footer match the letters exactly.

Hyperlink targets are written against a marker host (https://links.littlenap.invalid/<key>) and
resolved at render time from backend/src/data/companyLinks.js, so the icon strip is never baked
into the file and an unconfigured network is dropped rather than left as a dead link.

The base .docx is only used for styles.xml (real Heading1/2/3 definitions, which mammoth maps to
<h1>/<h2>/<h3> in the PDF fallback), numbering, fonts and theme. Its own letterhead header part is
replaced.

Run sizes are restricted to the four the letters use: 28 title, 22 sub-heading, 21 body, 18 small.
"""
import os
import re
import sys
import zipfile

SRC, OUT, ASSETS = sys.argv[1], sys.argv[2], sys.argv[3]

FONT = 'Sylfaen'
SZ_BODY, SZ_CELL, SZ_HEAD, SZ_TITLE = '21', '18', '22', '28'
NAVY, BAR, INK, GREY = '002060', '002060', '2C2C2C', '555555'
LABEL_FILL, CALLOUT_FILL = 'F4F7FB', 'DEEAF6'
BLACK = '000000'

PAGE_W, MARGIN_LR = 11906, 1100
TEXT_W = PAGE_W - 2 * MARGIN_LR          # 9706 twips of usable width
TABLE_W = 9696                           # what the Offer Letter's tables use

EMU_CM = 360000
BAND_W_EMU = int(21 * EMU_CM)            # full A4 width
HDR_H_EMU = round(BAND_W_EMU * 296 / 1819)

LINK = 'https://links.littlenap.invalid/'
# (rId, media file, link key, alt text) - rIds are chosen clear of the base package's own.
ICONS = [
    ('rId31', 'icon-linkedin.png', 'linkedin', 'LinkedIn'),
    ('rId32', 'icon-youtube.png', 'youtube', 'YouTube'),
    ('rId33', 'icon-instagram.png', 'instagram', 'Instagram'),
    ('rId34', 'icon-facebook.png', 'facebook', 'Facebook'),
    ('rId35', 'icon-x.png', 'x', 'X (Twitter)'),
]
LINK_RIDS = {'website': 'rId41', 'ambitionbox': 'rId42', 'linkedin': 'rId43', 'youtube': 'rId44',
             'instagram': 'rId45', 'facebook': 'rId46', 'x': 'rId47'}
RID_HEADER, RID_FOOTER = 'rId10', 'rId40'
RID_BADGE = 'rId9'                       # the 4.7 rating badge already inside the base package

_uid = [1000]


def esc(t):
    return t.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')


def rpr(bold=False, size=SZ_BODY, color=INK, italic=False, spacing=None, underline=False):
    out = f'<w:rFonts w:ascii="{FONT}" w:hAnsi="{FONT}" w:eastAsia="Arial" w:cs="Arial"/>'
    if bold:
        out += '<w:b/><w:bCs/>'
    if italic:
        out += '<w:i/>'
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


def para(text='', align=None, before=0, after=120, line='276', style=None, border=None,
         ind=None, runs=None, keep_next=False, **kw):
    ppr = '<w:pPr>'
    if style:
        ppr += f'<w:pStyle w:val="{style}"/>'
    if keep_next:
        ppr += '<w:keepNext/>'
    if border:
        ppr += (f'<w:pBdr><w:bottom w:val="single" w:sz="{border[0]}" w:space="{border[1]}" '
                f'w:color="{border[2]}"/></w:pBdr>')
    if ind:
        ppr += f'<w:ind w:left="{ind[0]}" w:right="{ind[1]}"/>'
    ppr += f'<w:spacing w:before="{before}" w:after="{after}" w:line="{line}" w:lineRule="auto"/>'
    if align:
        ppr += f'<w:jc w:val="{align}"/>'
    ppr += rpr(**kw) + '</w:pPr>'
    body = runs if runs is not None else (run(text, **kw) if text else '')
    return f'<w:p>{ppr}{body}</w:p>'


def heading(text):
    """Section heading, as the Appointment Letter's own: 11pt bold navy, no caps, no rule.

    Carries the real Heading2 style AND the direct formatting - Drive's importer honours the
    direct run properties; mammoth (the PDF fallback) drops them but maps the style to <h2>, which
    docxToPdf.js's print stylesheet then colours and sizes to match."""
    return para(text, style='Heading2', before=240, after=100, bold=True, size=SZ_HEAD,
                color=NAVY, keep_next=True)


def image(rel_id, w_emu, h_emu, name, dist_r=0):
    _uid[0] += 1
    n = _uid[0]
    return (
        f'<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="{dist_r}">'
        f'<wp:extent cx="{w_emu}" cy="{h_emu}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>'
        f'<wp:docPr id="{n}" name="{name}" descr="{name}"/><wp:cNvGraphicFramePr>'
        '<a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/>'
        '</wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
        '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        f'<pic:nvPicPr><pic:cNvPr id="{n}" name="{name}"/><pic:cNvPicPr/></pic:nvPicPr>'
        f'<pic:blipFill><a:blip r:embed="{rel_id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
        f'<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{w_emu}" cy="{h_emu}"/></a:xfrm>'
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>'
        '</wp:inline></w:drawing>')


def linked(key, inner):
    return f'<w:hyperlink r:id="{LINK_RIDS[key]}" w:history="1">{inner}</w:hyperlink>'


# ---------------------------------------------------------------- tables
def cell(width, paras, fill=None, span=None, borders=None):
    tcpr = f'<w:tcPr><w:tcW w:w="{width}" w:type="dxa"/>'
    if span:
        tcpr += f'<w:gridSpan w:val="{span}"/>'
    if borders:
        tcpr += '<w:tcBorders>' + ''.join(
            f'<w:{side} w:val="{val}" w:sz="{sz}" w:space="0" w:color="{col}"/>'
            for side, val, sz, col in borders) + '</w:tcBorders>'
    if fill:
        tcpr += f'<w:shd w:val="clear" w:color="auto" w:fill="{fill}"/>'
    tcpr += '<w:vAlign w:val="center"/></w:tcPr>'
    return f'<w:tc>{tcpr}{"".join(paras)}</w:tc>'


def tbl(rows, grid, border_color=BLACK, sz=4, header_row=False):
    b = ''.join(f'<w:{s} w:val="single" w:sz="{sz}" w:space="0" w:color="{border_color}"/>'
                for s in ('top', 'left', 'bottom', 'right', 'insideH', 'insideV'))
    out = (f'<w:tbl><w:tblPr><w:tblW w:w="{sum(grid)}" w:type="dxa"/><w:tblBorders>{b}</w:tblBorders>'
           '<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="40" w:type="dxa"/>'
           '<w:left w:w="108" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/>'
           '<w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>'
           + ''.join(f'<w:gridCol w:w="{g}"/>' for g in grid) + '</w:tblGrid>')
    for i, r in enumerate(rows):
        # tblHeader marks a real header row. Word ignores that for a single-page table, but mammoth
        # (the PDF fallback) turns it into <th>, the only way the navy bar's fill survives there.
        flag = '<w:tblHeader/>' if header_row and i == 0 else ''
        out += f'<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="340"/>{flag}</w:trPr>' + ''.join(r) + '</w:tr>'
    return out + '</w:tbl>'


def details_table(rows):
    """The Offer Letter's "OFFER DETAILS" table: navy bar, F4F7FB label column in bold navy."""
    lw = 3000
    trs = [[cell(TABLE_W, [para('ROLE DETAILS', align='center', after=0, bold=True,
                                size=SZ_CELL, color='FFFFFF')], fill=BAR, span=2)]]
    for label, value in rows:
        trs.append([
            cell(lw, [para(label, after=0, bold=True, size=SZ_CELL, color=NAVY)], fill=LABEL_FILL),
            cell(TABLE_W - lw, [para(value, after=0, size=SZ_CELL, color=GREY)], fill=LABEL_FILL),
        ])
    return tbl(trs, [lw, TABLE_W - lw], header_row=True)


# ------------------------------------------------------------- body
body = []

# Title: 14pt bold navy, letter-spaced, then the short navy rule under it - as on the Offer Letter.
body.append(para('JOB DESCRIPTION', style='Heading1', align='center', before=0, after=60,
                 bold=True, size=SZ_TITLE, color=NAVY, spacing='80', keep_next=True))
rule_in = (TEXT_W - 1800) // 2
body.append(para(after=240, size='2', ind=(rule_in, rule_in), border=(12, 1, NAVY), line='240'))

body.append(para('[Job Title]', style='Heading3', align='center', after=20, bold=True,
                 size=SZ_HEAD, color=INK))
body.append(para('[Department]  |  [Location]  |  [Employment Type]', style='Heading4', align='center',
                 after=200, bold=False, size=SZ_CELL, color=GREY))

body.append(details_table([
    ('Position', '[Job Title]'),
    ('Department', '[Department]'),
    ('Location', '[Location]'),
    ('Employment Type', '[Employment Type]'),
    ('Experience', '[Experience Required]'),
    ('Salary Range', '[Salary Range]'),
    ('Working Days & Hours', '[Working Days and Hours]'),
    ('Reports To', '[Reports To]'),
]))

body.append(heading('About the Role'))
body.append(para('[Job Brief]'))
body.append(heading('What You Will Do'))
body.append(para('[Key Responsibilities]'))
body.append(heading('What We Are Looking For'))
body.append(para('[Skills Required]'))
body.append(heading('Qualification'))
body.append(para('[Qualification]'))
body.append(heading('What We Offer'))
body.append(para('[What We Offer]'))

body.append(heading('About Little Nap Recliners'))
body.append(para(
    'Little Nap Recliners is the flagship brand of Little Nap Designs Pvt. Ltd. We have been '
    'designing and manufacturing premium recliners in India since 2011.'))
body.append(para(
    'Today we are a team of 500+ people, with 19 exclusive showrooms across India and two of our '
    'own manufacturing plants. We work with international partners including La-Z-Boy (USA) and '
    'Seating Spectrum (Malaysia), and our recliners are used in homes, home theatres, multiplexes, '
    'hospitals, clubhouses and luxury spaces across the country.', after=160))

# AmbitionBox: the same badge the letters carry, as a real picture so the whole badge is a link,
# framed in the highlight box the Increment Letter uses (lighter blue inside a thin navy rule).
nb = [(s, 'single', 6, NAVY) for s in ('top', 'left', 'bottom', 'right')]
badge = linked('ambitionbox', f'<w:r><w:rPr><w:noProof/></w:rPr>'
                              f'{image(RID_BADGE, 1325880, 618490, "AmbitionBox rating 4.7")}</w:r>')
body.append(tbl([[
    cell(2300, [para(runs=badge, after=0)], fill=CALLOUT_FILL,
         borders=[nb[0], nb[1], nb[2], ('right', 'nil', 0, 'auto')]),
    cell(TABLE_W - 2300, [
        para('Do not take our word for it.', after=30, bold=True, size=SZ_CELL, color=INK),
        para('Our own employees rate Little Nap 4.7 out of 5 on AmbitionBox. Tap the badge to '
             'read their reviews before you apply.', after=0, size=SZ_CELL, color=GREY),
    ], fill=CALLOUT_FILL, borders=[nb[0], ('left', 'nil', 0, 'auto'), nb[2], nb[3]]),
]], [2300, TABLE_W - 2300], border_color=NAVY, sz=6))

body.append(heading('How to Apply'))
body.append(para('[How To Apply]'))
body.append(heading('Equal Opportunity'))
body.append(para(
    'Little Nap Designs Pvt. Ltd. is an equal opportunity employer. We consider every applicant '
    'on merit, regardless of gender, religion, caste, age, marital status or disability. Our '
    'workplace is governed by a zero-tolerance POSH policy.', after=200))

body.append(para('Connect with us for a successful and exciting career path with Little Nap '
                 'Designs Pvt. Ltd.', align='center', before=120, after=100, bold=True,
                 italic=True, size=SZ_BODY, color=NAVY, keep_next=True))
ICON_EMU = 288000                         # 0.8 cm
gap = run('   ', size=SZ_CELL)
strip = ''.join(
    linked(key, f'<w:r><w:rPr><w:noProof/></w:rPr>{image(rid, ICON_EMU, ICON_EMU, alt)}</w:r>{gap}')
    for rid, _, key, alt in ICONS)
body.append(para(runs=strip, align='center', after=60, keep_next=True))
body.append(para(runs=linked('website', run('www.littlenap.in', size=SZ_CELL, color=NAVY,
                                            underline=True)), align='center', after=0))

# ------------------------------------------------------- header / footer parts
def band_drawing(rid, w, h, y_emu, name, doc_id):
    """A full-bleed image anchored to the page edge, for use inside a header/footer part."""
    return (
        f'<w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" '
        f'relativeHeight="251658240" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">'
        f'<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset>'
        f'</wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>{y_emu}</wp:posOffset>'
        f'</wp:positionV><wp:extent cx="{w}" cy="{h}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>'
        f'<wp:wrapNone/><wp:docPr id="{doc_id}" name="{name}" descr="{name}"/><wp:cNvGraphicFramePr/>'
        '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
        '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        f'<pic:nvPicPr><pic:cNvPr id="{doc_id}" name="{name}"/><pic:cNvPicPr/></pic:nvPicPr>'
        f'<pic:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
        f'<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{w}" cy="{h}"/></a:xfrm>'
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData>'
        '</a:graphic></wp:anchor></w:drawing>')


def band_paragraph(drawing):
    return ('<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr>'
            f'<w:r><w:rPr><w:noProof/><w:sz w:val="2"/></w:rPr>{drawing}</w:r></w:p>')


zin = zipfile.ZipFile(SRC)
base_hdr = zin.read('word/header1.xml').decode('utf8')
root_open = base_hdr[:base_hdr.index('>', base_hdr.index('<w:hdr')) + 1]
header_xml = root_open + band_paragraph(
    band_drawing('rId1', BAND_W_EMU, HDR_H_EMU, 0, 'Little Nap Recliners header', 2001)) + '</w:hdr>'


def page_field(instr):
    """A live PAGE / NUMPAGES field, so the footer counts pages in Word, Drive and LibreOffice."""
    r = rpr(size=SZ_CELL, color=GREY)
    return (f'<w:r>{r}<w:fldChar w:fldCharType="begin"/></w:r><w:r>{r}<w:instrText xml:space="preserve"> {instr} '
            f'</w:instrText></w:r><w:r>{r}<w:fldChar w:fldCharType="separate"/></w:r><w:r>{r}<w:t>1</w:t></w:r>'
            f'<w:r>{r}<w:fldChar w:fldCharType="end"/></w:r>')


FOOTER_LINE = 'Little Nap Designs Pvt. Ltd.  |  www.littlenap.in  |  Page '
footer_xml = (root_open.replace('<w:hdr', '<w:ftr')
              + '<w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="6" w:space="6" w:color="002060"/></w:pBdr>'
              + '<w:spacing w:before="0" w:after="0"/><w:jc w:val="center"/></w:pPr>'
              + run(FOOTER_LINE, size=SZ_CELL, color=GREY) + page_field('PAGE')
              + run(' of ', size=SZ_CELL, color=GREY) + page_field('NUMPAGES') + '</w:p></w:ftr>')
rels_hdr = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/'
            'package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/'
            '2006/relationships/image" Target="media/band-header.png"/></Relationships>')

# ------------------------------------------------------------ document.xml
xml = zin.read('word/document.xml').decode('utf8')
sectpr = ('<w:sectPr>'
          f'<w:headerReference w:type="default" r:id="{RID_HEADER}"/>'
          f'<w:footerReference w:type="default" r:id="{RID_FOOTER}"/>'
          '<w:pgSz w:w="11906" w:h="16838"/>'
          f'<w:pgMar w:top="2250" w:right="{MARGIN_LR}" w:bottom="1400" w:left="{MARGIN_LR}" '
          'w:header="0" w:footer="600" w:gutter="0"/><w:cols w:space="720"/><w:docGrid w:linePitch="360"/></w:sectPr>')
head = xml[:xml.index('<w:body>') + len('<w:body>')]
new_xml = head + ''.join(body) + sectpr + '</w:body></w:document>'

# ------------------------------------------------------------------- rels
rels = zin.read('word/_rels/document.xml.rels').decode('utf8')
for rid in ('rId7', 'rId8', RID_HEADER):                       # signature, old link, old header
    rels = re.sub(rf'<Relationship Id="{rid}"[^>]*/>', '', rels)
IMG = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image'
add = [f'<Relationship Id="{RID_HEADER}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>',
       f'<Relationship Id="{RID_FOOTER}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>']
add += [f'<Relationship Id="{rid}" Type="{IMG}" Target="media/{f}"/>' for rid, f, _, _ in ICONS]
add += [f'<Relationship Id="{rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" '
        f'Target="{LINK}{key}" TargetMode="External"/>' for key, rid in LINK_RIDS.items()]
rels = rels.replace('</Relationships>', ''.join(add) + '</Relationships>')

ct = zin.read('[Content_Types].xml').decode('utf8')
ct = ct.replace('</Types>', '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-'
                'officedocument.wordprocessingml.footer+xml"/></Types>')

# --------------------------------------------------------------------- write
DROP = {'word/media/image3.jpeg', 'word/media/image1.png'}      # old letterhead + signature
with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED) as zout:
    for item in zin.infolist():
        if item.filename in DROP:
            continue
        data = zin.read(item.filename)
        if item.filename == 'word/document.xml':
            data = new_xml.encode('utf8')
        elif item.filename == 'word/header1.xml':
            data = header_xml.encode('utf8')
        elif item.filename == 'word/_rels/header1.xml.rels':
            data = rels_hdr.encode('utf8')
        elif item.filename == 'word/_rels/document.xml.rels':
            data = rels.encode('utf8')
        elif item.filename == '[Content_Types].xml':
            data = ct.encode('utf8')
        zout.writestr(item, data)
    zout.writestr('word/footer1.xml', footer_xml.encode('utf8'))
    zout.write(os.path.join(ASSETS, 'band-header.png'), 'word/media/band-header.png')
    for _, f, key, _ in ICONS:
        zout.write(os.path.join(ASSETS, f), f'word/media/{f}')

print(f'wrote {OUT}')
print('placeholders:', sorted(set(re.findall(r'\[([^\[\]]{1,60}?)\]', new_xml))))
