const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const api=require('../pdf-fonts.js'),PDFLib=require('../vendor/pdf-lib.min.js'),fontkit=require('../vendor/fontkit.umd.min.js');

test('PDF text removal respects strings, hex strings, names and comments, while retaining graphics',()=>{
  const source='q 1 0 0 1 0 0 cm\n% BT ET comment\n/BT 1 (ET \\( BT) <4254>\nBT /F1 12 Tf (text \\) ET) Tj ET\n1 2 3 4 re S /Image Do Q';
  const result=new TextDecoder().decode(api.stripTextObjects(Buffer.from(source)));
  assert.match(result,/\/BT 1 \(ET/);assert.match(result,/% BT ET comment/);assert.match(result,/<4254>/);assert.match(result,/1 2 3 4 re S \/Image Do Q/);assert.doesNotMatch(result,/\/F1 12 Tf/);
  for(const malformed of ['BT (oops) Tj','ET','BT BT ET ET','BI /W 1 ID pixel EI'])assert.throws(()=>api.stripTextObjects(Buffer.from(malformed)),/停止|無法/);
});

test('font selection only accepts Kai and the correct Times New Roman variants',()=>{
  assert.equal(api.fontKey({familyName:'DFKai-SB'}),'kai');assert.equal(api.fontKey({postscriptName:'DFKaiShu-SB-Estd-BF'}),'kai');
  for(const [name,key]of [['TimesNewRomanPSMT','times'],['TimesNewRomanPS-BoldMT','timesBold'],['TimesNewRomanPS-ItalicMT','timesItalic'],['TimesNewRomanPS-BoldItalicMT','timesBoldItalic']])assert.equal(api.fontKey({postscriptName:name}),key);
  assert.equal(api.fontKey({familyName:'Arial'}),'');assert.ok(api.isCJK('壹'));assert.ok(api.isCJK('，'));assert.equal(api.isCJK('1'),false);assert.equal(api.isCJK('A'),false);
});

test('missing fonts fail before reading or rewriting any PDF',async()=>{
  const service=api.createService({PDFLib,fontkit,getPdfjs(){throw Error('must not be called');}});
  await assert.rejects(service.rewrite(new Uint8Array(),{}),/PDF 指定字型/);
});

test('the server refuses ordinary unembedded or substituted PDF fonts',async()=>{
  const {checkPdfFonts}=await import('../server/pdf-font-policy.mjs');
  const doc=await PDFLib.PDFDocument.create(),page=doc.addPage();page.drawText('ABC 123',{font:await doc.embedFont(PDFLib.StandardFonts.Helvetica)});
  await assert.rejects(checkPdfFonts(new Blob([await doc.save()])),e=>e.code==='PDF_FONT_POLICY');
  await assert.rejects(checkPdfFonts(new Blob(['not a PDF'])),e=>e.code==='PDF_FONT_POLICY');
});

const fontDir=process.platform==='win32'?path.join(process.env.WINDIR||'C:/Windows','Fonts'):'';
test('real installed Kai/Times subsets replace Arial across pages and pass the archive font check',{skip:!fontDir||!fs.existsSync(path.join(fontDir,'kaiu.ttf'))},async()=>{
  const fonts={kai:fs.readFileSync(path.join(fontDir,'kaiu.ttf')),times:fs.readFileSync(path.join(fontDir,'times.ttf'))},service=api.createService({PDFLib,fontkit,getPdfjs:async()=>({getDocument:({data})=>{assert.equal(data.constructor,Uint8Array);return {promise:Promise.resolve({numPages:2,getPage:async()=>({getOperatorList:async()=>{},getTextContent:async()=>({items:[{str:'中文 ABC 123',fontName:'Arial',transform:[12,0,0,12,50,100]}]})}),destroy:async()=>{}})};}})});
  const source=await PDFLib.PDFDocument.create(),arial=await source.embedFont(PDFLib.StandardFonts.Helvetica);for(let i=0;i<2;i++){const page=source.addPage([300,200]);page.drawText('ABC 123',{font:arial,size:12,x:50,y:100});page.drawLine({start:{x:20,y:20},end:{x:280,y:20}});}
  const result=await service.rewrite(Buffer.from(await source.save()),fonts),{checkPdfFonts}=await import('../server/pdf-font-policy.mjs');assert.deepEqual(await checkPdfFonts(result),{policy:api.POLICY,pages:2});
  const verified=await PDFLib.PDFDocument.load(await result.arrayBuffer());
  for(const page of verified.getPages()){
    const dictionary=page.node.Resources().lookup(PDFLib.PDFName.of('Font'));const names=dictionary.entries().map(([,ref])=>verified.context.lookup(ref).get(PDFLib.PDFName.of('BaseFont')).toString());
    assert.ok(names.some(n=>n.includes('DFKai')));assert.ok(names.some(n=>n.includes('TimesNewRoman')));assert.ok(names.every(n=>!n.includes('Helvetica')&&!n.includes('Arial')));
    const contents=page.node.Contents().asArray().map(ref=>verified.context.lookup(ref));assert.ok(contents.some(stream=>new TextDecoder().decode(PDFLib.decodePDFRawStream(stream).decode()).includes('20 20 m')));
  }
});
