"""Check real browser-generated OOXML against the mature local template engine.

Run native-docx-fixtures.cjs first. Namespace prefix spelling, attribute order,
and empty-element serialization are immaterial; expanded XML names are compared.
"""
from pathlib import Path
from zipfile import ZipFile
import importlib.util
import io
import json
import unittest
from lxml import etree as ET

ROOT = Path(__file__).resolve().parents[1]
WORKSPACE = ROOT.parents[1]
spec = importlib.util.spec_from_file_location('local_export', WORKSPACE / 'meeting-studio' / 'template_export.py')
local = importlib.util.module_from_spec(spec)
spec.loader.exec_module(local)
FIXTURES = WORKSPACE / 'tmp' / 'meeting_online_20261015'
NS = local.NS

def package(raw):
    with ZipFile(io.BytesIO(raw)) as z:
        return {n: z.read(n) for n in z.namelist()}

def signature(node):
    return (node.tag, tuple(sorted(node.attrib.items())), node.text or '', tuple(signature(c) for c in node), node.tail or '')

class BrowserDocxParity(unittest.TestCase):
    def test_generated_packages_keep_legacy_opaque_parts_while_editable_parts_remain_valid(self):
        count = 0
        for fixture in sorted(FIXTURES.rglob('*.json')):
            request = json.loads(fixture.read_text(encoding='utf-8'))
            if request['type'] == 'all':
                continue
            with self.subTest(fixture=fixture.stem):
                browser = package(fixture.with_suffix('.docx').read_bytes())
                expected = package(local.generate_docx(request['type'], request['data']))
                self.assertEqual(set(expected), set(browser))
                for name, b in browser.items():
                    if name == 'word/document.xml' or name.startswith('word/header') and name.endswith('.xml'):
                        self.assertIsNotNone(ET.fromstring(b))
                        continue  # User-requested empty fields and four-level paragraphs intentionally differ.
                    if name.endswith('.xml') or name.endswith('.rels'):
                        self.assertEqual(signature(ET.fromstring(expected[name])), signature(ET.fromstring(b)), name)
                    else:
                        self.assertEqual(expected[name], b, name)
                count += 1
        self.assertGreaterEqual(count, 25)

    def test_original_geometry_watermarks_and_all_opaque_parts_are_preserved(self):
        for kind in local.TYPES:
            with self.subTest(kind=kind):
                original = package((ROOT / 'templates' / (kind + '.docx')).read_bytes())
                browser = package((FIXTURES / 'samples' / (kind + '.docx')).read_bytes())
                self.assertEqual(set(original), set(browser))
                for name, value in original.items():
                    if name == 'word/document.xml' or name.startswith('word/header') and name.endswith('.xml'):
                        continue
                    self.assertEqual(value, browser[name], name)
                before = ET.fromstring(original['word/document.xml'])
                after = ET.fromstring(browser['word/document.xml'])
                self.assertEqual(signature(before.find('w:body/w:sectPr', NS)), signature(after.find('w:body/w:sectPr', NS)))
                for bt, at in zip(before.findall('w:body/w:tbl', NS), after.findall('w:body/w:tbl', NS)):
                    for child in ['tblPr', 'tblGrid']:
                        self.assertEqual(signature(bt.find('w:' + child, NS)), signature(at.find('w:' + child, NS)))
                for name in original:
                    if name.startswith('word/header') and name.endswith('.xml'):
                        bh, ah = ET.fromstring(original[name]), ET.fromstring(browser[name])
                        for selector in ['.//*[local-name()="pict"]', './/wp:anchor']:
                            self.assertEqual([signature(n) for n in bh.xpath(selector, namespaces=NS)], [signature(n) for n in ah.xpath(selector, namespaces=NS)])

    def test_source_notes_examples_and_fake_results_removed(self):
        for kind in local.TYPES:
            with self.subTest(kind=kind):
                after = package((FIXTURES / 'blank' / (kind + '_blank.docx')).read_bytes())
                root = ET.fromstring(after['word/document.xml'])
                value = ''.join(root.xpath('//w:t/text()', namespaces=NS))
                self.assertNotIn('XXX', value)
                self.assertNotIn('111AB0008', value)
                self.assertNotIn('同意X人', value)
                self.assertNotIn('照案通過', value)
                self.assertEqual([], root.xpath('.//*[local-name()="txbxContent"]'))

    def test_bundle_contains_six_genuine_docs(self):
        with ZipFile(FIXTURES / 'samples' / 'all.zip') as z:
            self.assertEqual(6, len(z.namelist()))
            for name in z.namelist():
                self.assertTrue(name.endswith('.docx'))
                self.assertIn('word/document.xml', package(z.read(name)))

    def test_three_cosigner_images_are_valid_and_anchor_positions_distinct(self):
        from PIL import Image
        for kind, row_index in [('establishment', 8), ('proposal', 2)]:
            after = package((FIXTURES / 'samples' / (kind + '_three_seals.docx')).read_bytes())
            root = ET.fromstring(after['word/document.xml'])
            cell = root.find('w:body/w:tbl', NS).findall('w:tr', NS)[row_index].findall('w:tc', NS)[1]
            self.assertIn('林一、王二、陳三', local.p_text(cell))
            self.assertEqual(3, len(cell.xpath('.//wp:anchor', namespaces=NS)))
            self.assertEqual(3, len(set(cell.xpath('.//wp:anchor/wp:positionH/wp:posOffset/text()', namespaces=NS))))
            for name, value in after.items():
                if 'meeting_stamp_' in name:
                    image = Image.open(io.BytesIO(value))
                    image.load()
                    self.assertEqual((40, 40), image.size)

if __name__ == '__main__':
    unittest.main()
