const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const api=require('../pdf-fonts.js'),PDFLib=require('../vendor/pdf-lib.min.js'),fontkit=require('../vendor/fontkit.umd.min.js');

test('PDF text removal respects strings, hex strings, names and comments, while retaining graphics',()=>{
  const source='q 1 0 0 1 0 0 cm\n% BT ET comment\n/BT 1 (ET \\( BT) <4254>\nBT /F1 12 Tf (text \\) ET) Tj ET\n1 2 3 4 re S /Image Do Q';
  const result=new TextDecoder().decode(api.stripTextObjects(Buffer.from(source)));
  assert.match(result,/\/BT 1 \(ET/);assert.match(result,/% BT ET comment/);assert.match(result,/<4254>/);assert.match(result,/1 2 3 4 re S \/Image Do Q/);assert.doesNotMatch(result,/\/F1 12 Tf/);
  for(const malformed of ['BT (oops) Tj','ET','BT BT ET ET','BI /W 1 ID pixel EI'])assert.throws(()=>api.stripTextObjects(Buffer.from(malformed)),/停止|無法/);
});

test('Chinese and full-width punctuation use Kai, English and digits use Times',()=>{
 for(const c of '壹，。')assert.ok(api.isCJK(c));
 for(const c of 'ABC123')assert.equal(api.isCJK(c),false);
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
 const service=api.createService({PDFLib,fontkit,getPdfjs(){throw Error('A compliant PDF must not be re-typeset');}}),out=await service.rewrite(source);assert.deepEqual(Buffer.from(await out.arrayBuffer()),Buffer.from(source));
});

test('self-contained searchable glyphs span banks, respect source widths and survive dispatch validation',async()=>{
  const fixture=await PDFLib.PDFDocument.create();
  const page=fixture.addPage([300,200]);page.drawText('original');
  page.drawLine({start:{x:20,y:20},end:{x:280,y:20}});
  const chinese=Array.from({length:260},(_,i)=>String.fromCharCode(0x4e00+i)).join('');
  const items=[{str:chinese+' A123',fontName:'source',width:180,transform:[12,0,0,12,50,100]}];
  const painted=[];
  const service=api.createService({PDFLib,paintGlyph(char,family){
    painted.push([char,family]);return {advance:256,left:0,bottom:0,w:8,h:8,mask:new Uint8Array(8).fill(0x81)};
  },getPdfjs:async()=>({getDocument:()=>({promise:Promise.resolve({numPages:1,getPage:async()=>({getOperatorList:async()=>null,getTextContent:async()=>({items})}),destroy:async()=>{}})})})});
  const result=await service.rewrite(await fixture.save());
  assert.ok(painted.some(([c,f])=>c==='一'&&f==='kai'));
  assert.ok(painted.some(([c,f])=>c==='1'&&f==='times'));
  const {checkPdfFonts}=await import('../server/pdf-font-policy.mjs');
  assert.equal((await checkPdfFonts(result)).pages,1);
  const raw=await result.arrayBuffer(),d=await PDFLib.PDFDocument.load(raw),p=d.getPage(0);
  const fonts=p.node.Resources().lookup(PDFLib.PDFName.of('Font'));
  assert.equal(fonts.keys().length,3);
  const text=s=>new TextDecoder().decode(PDFLib.decodePDFRawStream(s).decode());
  const cmaps=fonts.entries().map(([,ref])=>text(d.context.lookup(ref).lookup(PDFLib.PDFName.of('ToUnicode')))).join('');
  assert.match(cmaps,/<4e00>/);assert.match(cmaps,/<0031>/);
  const ops=p.node.Contents().asArray().map(ref=>text(d.context.lookup(ref))).join('\n');
  assert.match(ops,/20 20 m/);
  const scale=Number(ops.match(/([\d.]+) 0 0 1 50 100 cm/)[1]);
  assert.ok(Math.abs(scale*12*(chinese.length+5)-180)<0.0001);
  assert.deepEqual(Buffer.from(await (await service.rewrite(raw)).arrayBuffer()),Buffer.from(raw));
});
