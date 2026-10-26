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
test('already embedded policy fonts preserve the PDF byte for byte without re-typesetting',{skip:!fontDir||!fs.existsSync(path.join(fontDir,'kaiu.ttf'))},async()=>{
 const fonts={kai:fs.readFileSync(path.join(fontDir,'kaiu.ttf')),times:fs.readFileSync(path.join(fontDir,'times.ttf'))},doc=await PDFLib.PDFDocument.create();doc.registerFontkit(fontkit);const page=doc.addPage([300,200]),kai=await doc.embedFont(fonts.kai,{subset:true,customName:'DFKai-SB'}),times=await doc.embedFont(fonts.times,{subset:true,customName:'TimesNewRomanPSMT'});page.drawText('原版欄位',{x:35,y:140,size:12,font:kai});page.drawText('SC-220015',{x:180,y:140,size:12,font:times});const source=await doc.save();
 const service=api.createService({PDFLib,fontkit,getPdfjs(){throw Error('A compliant PDF must not be re-typeset');}}),out=await service.rewrite(source,fonts);assert.deepEqual(Buffer.from(await out.arrayBuffer()),Buffer.from(source));
});

test('replacement text stays within the source run width rather than crossing the next column',{skip:!fontDir||!fs.existsSync(path.join(fontDir,'kaiu.ttf'))},async()=>{
 const fonts={kai:fs.readFileSync(path.join(fontDir,'kaiu.ttf')),times:fs.readFileSync(path.join(fontDir,'times.ttf'))},source=await PDFLib.PDFDocument.create();source.addPage([300,200]).drawText('WWWWWW 123',{size:12,x:50,y:100});
 let page,drawn=[];const wrapped={...PDFLib,PDFDocument:{async load(data,opts){const d=await PDFLib.PDFDocument.load(data,opts);page=d.getPage(0);const draw=page.drawText.bind(page);page.drawText=(s,o)=>{drawn.push({left:o.x,right:o.x+o.font.widthOfTextAtSize(s,o.size)});return draw(s,o);};return d;}}};
 const OPS={save:1,restore:2,setTextMatrix:3,setFont:4,setTextRenderingMode:5,setLineWidth:6,showText:7};
 const service=api.createService({PDFLib:wrapped,fontkit,getPdfjs:async()=>({OPS,getDocument:()=>({promise:Promise.resolve({numPages:1,getPage:async()=>({getOperatorList:async()=>({fnArray:[1,3,4,5,6,7,2],argsArray:[[],[[1,0,0,1,50,100]],['source',12],[2],[.4],[],[]]}),getTextContent:async()=>({items:[{str:'WWWWWW 123',fontName:'source',width:25,transform:[12,0,0,12,50,100]}]})}),destroy:async()=>{}})})})});
 const out=await service.rewrite(await source.save(),fonts),doc=await PDFLib.PDFDocument.load(await out.arrayBuffer()),streams=doc.getPage(0).node.Contents().asArray().map(r=>doc.context.lookup(r));const content=streams.map(s=>new TextDecoder().decode(PDFLib.decodePDFRawStream(s).decode())).join('\n');const match=content.match(/([\d.]+) 0 0 1 50 100 cm/);assert.ok(match,content);const scale=Number(match[1]);assert.ok(scale<1);assert.ok(Math.abs(50+scale*Math.max(...drawn.map(g=>g.right))-75)<1e-6,'The right edge must stay at the original run endpoint');assert.match(content,/2 Tr/,'Source stroked text remains bold');assert.match(content,/0\.4 w/);
});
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
