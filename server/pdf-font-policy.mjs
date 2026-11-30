import PDFLib from '../vendor/pdf-lib.min.js';
import { AppError } from './google-auth.mjs';
export const PDF_FONT_POLICY = 'DFKai-SB+TimesNewRoman-v1';
export async function checkPdfFonts(blob) {
  const reject=()=>{throw new AppError('PDF_FONT_POLICY','PDF 尚未完整嵌入標楷體與 Times New Roman，請重新產生 PDF。',400);};
  let doc;try{doc=await PDFLib.PDFDocument.load(await blob.arrayBuffer(),{updateMetadata:false});}catch{reject();}
  let kai=false,times=false;const seen=new Set();
  function resources(value){if(!(value instanceof PDFLib.PDFDict)||seen.has(value))return;seen.add(value);
    const fonts=doc.context.lookup(value.get(PDFLib.PDFName.of('Font')));
    if(fonts instanceof PDFLib.PDFDict)for(const [,ref]of fonts.entries()){
      const font=doc.context.lookup(ref);if(!(font instanceof PDFLib.PDFDict))reject();
      const name=String(font.get(PDFLib.PDFName.of('BaseFont'))||'').slice(1).replace(/^[A-Z]{6}\+/,'');
      const isKai=/^(?:DFKaiShu-SB-Estd-BF|DFKai-SB)$/.test(name),isTimes=/^TimesNewRomanPS(?:MT|-BoldMT|-ItalicMT|-BoldItalicMT)$/.test(name);if(!isKai&&!isTimes)reject();
      if(font.get(PDFLib.PDFName.of('Subtype'))?.toString()==='/Type3'){
        const procs=font.lookupMaybe(PDFLib.PDFName.of('CharProcs'),PDFLib.PDFDict);
        if(!procs?.keys().length || !font.lookupMaybe(PDFLib.PDFName.of('ToUnicode'),PDFLib.PDFRawStream) ||
           procs.entries().some(([,r])=>!(doc.context.lookup(r) instanceof PDFLib.PDFRawStream)))reject();
        kai||=isKai;times||=isTimes;continue;
      }
      const descendants=doc.context.lookup(font.get(PDFLib.PDFName.of('DescendantFonts'))),leaf=descendants instanceof PDFLib.PDFArray?doc.context.lookup(descendants.get(0)):font;
      const descriptor=leaf instanceof PDFLib.PDFDict?doc.context.lookup(leaf.get(PDFLib.PDFName.of('FontDescriptor'))):null;
      if(!(descriptor instanceof PDFLib.PDFDict)||!['FontFile2','FontFile3'].some(key=>descriptor.has(PDFLib.PDFName.of(key))))reject();kai||=isKai;times||=isTimes;
    }
    const xobjects=doc.context.lookup(value.get(PDFLib.PDFName.of('XObject')));if(xobjects instanceof PDFLib.PDFDict)for(const [,ref]of xobjects.entries()){const stream=doc.context.lookup(ref);if(stream instanceof PDFLib.PDFRawStream&&stream.dict.get(PDFLib.PDFName.of('Subtype'))?.toString()==='/Form')resources(doc.context.lookup(stream.dict.get(PDFLib.PDFName.of('Resources'))));}
  }
  for(const page of doc.getPages())resources(page.node.Resources());if(!kai&&!times)reject();return {policy:PDF_FONT_POLICY,pages:doc.getPageCount()};
}
