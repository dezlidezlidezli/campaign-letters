"""Makes the two Word files from plain text. Run from demo-material/: python3 _sources/make_docx.py"""
import zipfile, html

def docx(src, out):
    body = ""
    for i, l in enumerate(open(src, encoding="utf8").read().split("\n")):
        bold = i == 0 or l.isupper() or (l[:2].strip().rstrip(".").isdigit() and len(l) < 40)
        body += (f'<w:p><w:r>{"<w:rPr><w:b/></w:rPr>" if bold else ""}<w:t xml:space="preserve">{html.escape(l)}</w:t></w:r></w:p>' if l.strip() else "<w:p/>")
    doc = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}<w:sectPr/></w:body></w:document>'
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        z.writestr("_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        z.writestr("word/document.xml", doc)
    print("wrote", out)

docx("_sources/union-bulletin.txt", "2-nurse-staffing/nurses-bulletin.docx")
docx("_sources/policy.txt", "5-messy-inbox/library-services-plan.docx")
