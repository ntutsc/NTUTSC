import {PDFDocument,degrees} from './pdf-lib.mjs';
import {ensure} from './workflow.mjs';

// Fractions refer to the rotated, cropped page seen by the signer.
export function placement(page,seal){
 const b=page.getCropBox(),r=((page.getRotation().angle%360)+360)%360;
 ensure([0,90,180,270].includes(r),'此 PDF 頁面旋轉方式不支援，請先另存為 PDF。');
 const {x,y,width:w,height:h}=seal;
 if(r===90)return {x:b.x+(y+h)*b.width,y:b.y+x*b.height,width:w*b.height,height:h*b.width,rotate:degrees(90)};
 if(r===180)return {x:b.x+(1-x)*b.width,y:b.y+(y+h)*b.height,width:w*b.width,height:h*b.height,rotate:degrees(180)};
 if(r===270)return {x:b.x+(1-y-h)*b.width,y:b.y+(1-x)*b.height,width:w*b.height,height:h*b.width,rotate:degrees(270)};
 return {x:b.x+x*b.width,y:b.y+(1-y-h)*b.height,width:w*b.width,height:h*b.height,rotate:degrees(0)};
}
export async function validatePdfSeal(bytes,seal){
 let pdf;try{pdf=await PDFDocument.load(bytes);}catch{ensure(false,'PDF 無法開啟，可能已加密或檔案損壞；請先另存未加密 PDF。');}
 ensure(seal.page<=pdf.getPageCount(),'選擇的蓋章頁碼不存在，請重新選取。');
 placement(pdf.getPage(seal.page-1),seal);
 try{await pdf.embedPng(seal.png);}catch{ensure(false,'電子印章圖片無法讀取，請重新上傳。');}
}
export async function stampPdf(bytes,doc,key){
 const signatures=doc.approvals.filter(a=>a.version===doc.version&&a.payloadHash===doc.payloadHash&&a.seal?.attachmentKey===key);
 ensure(signatures.length,'此 PDF 尚無電子印章。',404);
 const pdf=await PDFDocument.load(bytes);
 for(const a of signatures){const seal=a.seal;ensure(seal.page<=pdf.getPageCount(),'核章頁碼與文件不符。',409);const img=await pdf.embedPng(seal.png);pdf.getPage(seal.page-1).drawImage(img,placement(pdf.getPage(seal.page-1),seal));}
 // Source text, fonts and graphics stay intact. The original remains available.
 const evidence={documentId:doc.id,title:doc.payload.title,version:doc.version,payloadHash:doc.payloadHash,files:doc.payload.attachments.map(f=>({name:f.name,sha256:f.hash})),approvals:signatures.map(({seal,...a})=>({...a,seal:{...seal,png:undefined}}))};
 await pdf.attach(new TextEncoder().encode(JSON.stringify(evidence,null,2)),'approval-record.json',{mimeType:'application/json',description:'Account approval record and original document fingerprints'});
 pdf.setModificationDate(new Date(signatures.at(-1).time));
 return pdf.save();
}
