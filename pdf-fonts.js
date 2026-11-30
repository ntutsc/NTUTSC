(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.MeetingPDFFonts=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
  'use strict';
  const POLICY='DFKai-SB+TimesNewRoman-v1', FIXED=new Date('2020-01-01T00:00:00Z');
  const bytes=value=>value instanceof Uint8Array?new Uint8Array(value.buffer,value.byteOffset,value.byteLength):new Uint8Array(value);
  const fail=message=>{throw Error(message);};
  const isCJK=char=>/[\u2e80-\u9fff\uf900-\ufaff\ufe30-\ufe4f\uff01-\uffef]|[\u{20000}-\u{323af}]/u.test(char);
  // Remove complete PDF text objects, respecting strings, comments and names.
  // Lines, tables, image XObjects, clipping and page geometry remain untouched.
  function stripTextObjects(input){
    const data=bytes(input),out=[];let i=0,start=0,textStart=-1;
    const white=c=>c===0||c===9||c===10||c===12||c===13||c===32;
    const delimiter=c=>white(c)||[40,41,60,62,91,93,123,125,47,37].includes(c);
    while(i<data.length){const c=data[i];
      if(c===37){while(i<data.length&&data[i]!==10&&data[i]!==13)i++;continue;}
      if(c===40){let depth=1;i++;while(i<data.length&&depth){if(data[i]===92){i+=2;continue;}if(data[i]===40)depth++;else if(data[i]===41)depth--;i++;}if(depth)fail('PDF 文字結構不完整，已停止轉檔。');continue;}
      if(c===60&&data[i+1]!==60){i++;while(i<data.length&&data[i]!==62)i++;i++;continue;}
      if(c===47){i++;while(i<data.length&&!delimiter(data[i]))i++;continue;}
      if(delimiter(c)){i++;continue;}
      const at=i;while(i<data.length&&!delimiter(data[i]))i++;const op=String.fromCharCode(...data.subarray(at,i));
      if(op==='BI')fail('這份 PDF 含特殊內嵌影像，無法安全保留指定字型；請使用 Word 匯出 PDF。');
      if(op==='BT'){if(textStart>=0)fail('PDF 文字結構不完整，已停止轉檔。');textStart=at;}
      if(op==='ET'){if(textStart<0)fail('PDF 文字結構不完整，已停止轉檔。');out.push(data.subarray(start,textStart));out.push(new Uint8Array([10]));start=i;textStart=-1;}
    }
    if(textStart>=0)fail('PDF 文字結構不完整，已停止轉檔。');out.push(data.subarray(start));const total=out.reduce((n,p)=>n+p.length,0),result=new Uint8Array(total);let offset=0;for(const part of out){result.set(part,offset);offset+=part.length;}return result;
  }
  // Type 3 fonts store only the glyphs painted in this document. Canvas uses
  // normal CSS typesetting, without enumerating fonts or opening any font file.
  const EM = 256;
  function createGlyphPainter() {
    const ctx = root.document.createElement('canvas').getContext('2d', {willReadFrequently:true});
    const checked = new Set();
    return (char, family, bold, italic) => {
      const names = family === 'kai' ? '"DFKai-SB","標楷體"' : '"Times New Roman"';
      if (!checked.has(family)) {
        const width = fallback => {
          ctx.font = '64px ' + names + ',' + fallback;
          return ctx.measureText('Wiml0123學權').width;
        };
        if (Math.abs(width('monospace') - width('sans-serif')) > 0.01)
          fail('此裝置缺少' + (family === 'kai' ? '標楷體' : 'Times New Roman') + '，請使用已安裝該字型的電腦產生 PDF。');
        checked.add(family);
      }
      const css = (italic?'italic ':'')+(bold?'bold ':'')+EM+'px '+names;
      ctx.font = css;
      const m = ctx.measureText(char);
      const left = Math.ceil(m.actualBoundingBoxLeft)+1, top = Math.ceil(m.actualBoundingBoxAscent)+1;
      const w = Math.max(1,left+Math.ceil(m.actualBoundingBoxRight)+1);
      const h = Math.max(1,top+Math.ceil(m.actualBoundingBoxDescent)+1);
      ctx.canvas.width=w;ctx.canvas.height=h;ctx.font=css;
      ctx.fillText(char,left,top);
      const pixels=ctx.getImageData(0,0,w,h).data, stride=Math.ceil(w/8), mask=new Uint8Array(stride*h);
      for(let y=0;y<h;y++)for(let x=0;x<w;x++)
        if(pixels[(y*w+x)*4+3]>=128)mask[y*stride+(x>>3)] |= 128>>(x%8);
      return {advance:m.width,left:-left,bottom:top-h,w,h,mask};
    };
  }
  function documentGlyphs(doc,P,paint) {
    const ctx=doc.context, cache=new Map(), groups=new Map();
    const reg=x=>ctx.register(x), hex=n=>n.toString(16).padStart(2,'0');
    const num=n=>+n.toFixed(4);
    function glyph(char,family,bold,italic) {
      const style=[family,bold,italic].join(':'), key=style+':'+char;
      if(cache.has(key))return cache.get(key);
      const banks=groups.get(style)||[];groups.set(style,banks);
      let bank=banks[banks.length-1];
      if(!bank||bank.entries.length>=255){
        const name=family==='kai'?'DFKai-SB':('TimesNewRomanPS'+(bold||italic?'-':'')+(bold?'Bold':'')+(italic?'Italic':'')+'MT');
        bank={name,ref:ctx.nextRef(),entries:[],box:[0,0,0,0]};banks.push(bank);
      }
      const checkbox=/^[☐☑□✓]$/u.test(char);
      const g=checkbox?{advance:EM,left:0,bottom:-13,w:205,h:205,mask:[]}:paint(char,family,bold,italic), code=bank.entries.length+1;
      const bbox=[g.left,g.bottom,g.left+g.w,g.bottom+g.h];
      bank.box=bank.box.map((v,i)=>i<2?Math.min(v,bbox[i]):Math.max(v,bbox[i]));
      const maskHex=Array.from(g.mask,hex).join('');
      const header=num(g.advance)+' 0 '+bbox.join(' ')+' d1\n';
      const content=checkbox?header+'q 9 w 5 -8 195 195 re S '+('☑✓'.includes(char)?'25 90 m 82 37 l 181 160 l S ':'')+'Q':header+'q '+[g.w,0,0,g.h,g.left,g.bottom].join(' ')+' cm\nBI /W '+g.w+' /H '+g.h+' /IM true /BPC 1 /D [1 0] /F /AHx ID\n'+maskHex+'>\nEI\nQ';
      bank.entries.push({char,code,advance:num(g.advance),stream:reg(ctx.flateStream(content))});
      const result={ref:bank.ref,code,advance:g.advance/EM};
      cache.set(key,result);return result;
    }
    function finish(){
      for(const banks of groups.values())for(const bank of banks){
        const procs={},differences=[1],widths=[],maps=[];
        for(const e of bank.entries){
          const key='g'+e.code;procs[key]=e.stream;differences.push(key);widths.push(e.advance);
          const utf16=e.char.split('').map(c=>c.charCodeAt(0).toString(16).padStart(4,'0')).join('');
          maps.push('<'+hex(e.code)+'> <'+utf16+'>');
        }
        const cmap=['/CIDInit /ProcSet findresource begin','12 dict begin begincmap','/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def','/CMapName /MeetingUnicode def /CMapType 2 def','1 begincodespacerange <00> <FF> endcodespacerange'];
        for(let i=0;i<maps.length;i+=100){const block=maps.slice(i,i+100);cmap.push(block.length+' beginbfchar',...block,'endbfchar');}
        cmap.push('endcmap CMapName currentdict /CMap defineresource pop end end');
        ctx.assign(bank.ref,ctx.obj({Type:'Font',Subtype:'Type3',Name:bank.name,BaseFont:bank.name,FontBBox:bank.box,FontMatrix:[1/EM,0,0,1/EM,0,0],Resources:{},CharProcs:procs,Encoding:{Type:'Encoding',Differences:differences},FirstChar:1,LastChar:widths.length,Widths:widths,ToUnicode:reg(ctx.flateStream(cmap.join('\n')))}));
      }
    }
    return {glyph,finish};
  }


  function createService(deps={}){
    const lib=()=>deps.PDFLib||root.PDFLib;
    let pdfjsPromise;
    async function pdfjs(){if(deps.getPdfjs)return deps.getPdfjs();const url='/vendor/pdf.min.mjs';if(!pdfjsPromise)pdfjsPromise=import(/* @vite-ignore */ url).then(module=>{module.GlobalWorkerOptions.workerSrc='/vendor/pdf.worker.min.mjs';return module;});return pdfjsPromise;}
    function strokeRuns(operators,ops){
      if(!operators?.fnArray||!ops)return [];
      const mul=(a,b)=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
      let state={ctm:[1,0,0,1,0,0],mode:0,width:1,font:'',rise:0},matrix=[1,0,0,1,0,0];const stack=[],runs=[];
      for(let i=0;i<operators.fnArray.length;i++){const op=operators.fnArray[i],a=operators.argsArray[i];
        if(op===ops.save||op===ops.paintFormXObjectBegin){stack.push({...state,ctm:state.ctm.slice()});if(op===ops.paintFormXObjectBegin&&a[0])state.ctm=mul(state.ctm,a[0]);}
        else if(op===ops.restore||op===ops.paintFormXObjectEnd)state=stack.pop()||state;
        else if(op===ops.transform)state.ctm=mul(state.ctm,a.length===1?a[0]:a);
        else if(op===ops.beginText)matrix=[1,0,0,1,0,0];
        else if(op===ops.setTextMatrix)matrix=Array.from(a.length===1?a[0]:a);
        else if(op===ops.setTextRenderingMode)state.mode=a[0];
        else if(op===ops.setLineWidth)state.width=a[0];
        else if(op===ops.setTextRise)state.rise=a[0];
        else if(op===ops.setFont)state.font=a[0];
        else if(op===ops.moveText||op===ops.setLeadingMoveText)matrix=mul(matrix,[1,0,0,1,a[0],a[1]]);
        else if(op===ops.showText&&[1,2].includes(state.mode&3)){const pos=mul(state.ctm,mul(matrix,[1,0,0,1,0,state.rise]));runs.push({font:state.font,x:pos[4],y:pos[5],width:state.width*Math.hypot(state.ctm[0],state.ctm[1])});}
      }return runs;
    }
    function embeddedPolicy(doc,P){
      let kai=false,times=false;const seen=new Set();
      function visit(resources){if(!(resources instanceof P.PDFDict)||seen.has(resources))return;seen.add(resources);const fonts=doc.context.lookup(resources.get(P.PDFName.of('Font')));
        if(fonts instanceof P.PDFDict)for(const [,ref]of fonts.entries()){const font=doc.context.lookup(ref);if(!(font instanceof P.PDFDict))throw Error();const name=String(font.get(P.PDFName.of('BaseFont'))||'').slice(1).replace(/^[A-Z]{6}\+/,'');const k=/^(?:DFKaiShu-SB-Estd-BF|DFKai-SB)$/.test(name),t=/^TimesNewRomanPS(?:MT|-BoldMT|-ItalicMT|-BoldItalicMT)$/.test(name);if(!k&&!t)throw Error();if(font.get(P.PDFName.of('Subtype'))?.toString()==='/Type3' && font.lookupMaybe(P.PDFName.of('CharProcs'),P.PDFDict)?.keys().length>0 && font.has(P.PDFName.of('ToUnicode'))){kai||=k;times||=t;continue;}const descendants=doc.context.lookup(font.get(P.PDFName.of('DescendantFonts'))),leaf=descendants instanceof P.PDFArray?doc.context.lookup(descendants.get(0)):font,descriptor=leaf instanceof P.PDFDict?doc.context.lookup(leaf.get(P.PDFName.of('FontDescriptor'))):null;if(!(descriptor instanceof P.PDFDict)||!['FontFile2','FontFile3'].some(key=>descriptor.has(P.PDFName.of(key))))throw Error();kai||=k;times||=t;}
        const objects=doc.context.lookup(resources.get(P.PDFName.of('XObject')));if(objects instanceof P.PDFDict)for(const [,ref]of objects.entries()){const stream=doc.context.lookup(ref);if(stream instanceof P.PDFRawStream&&stream.dict.get(P.PDFName.of('Subtype'))?.toString()==='/Form')visit(doc.context.lookup(stream.dict.get(P.PDFName.of('Resources'))));}
      }
      try{for(const page of doc.getPages())visit(page.node.Resources());return kai||times;}catch{return false;}
    }
    async function rewrite(source,onProgress){
      const P=lib();if(!P)fail('PDF 工具尚未載入，請重新整理。');
      const sourceBytes=bytes(source),doc=await P.PDFDocument.load(sourceBytes,{updateMetadata:false});
      // A compliant PDF already has its original glyph positions and text weight.
      // Returning its exact bytes avoids an unnecessary second typesetting pass.
      if(embeddedPolicy(doc,P))return new Blob([sourceBytes],{type:'application/pdf'});
      const renderer=await pdfjs(),task=renderer.getDocument({data:sourceBytes.slice(),useSystemFonts:false,isEvalSupported:false,stopAtErrors:true}),reading=await task.promise;
      let sourcePages=[];
      try{for(let n=1;n<=reading.numPages;n++){const page=await reading.getPage(n),strokes=strokeRuns(await page.getOperatorList(),renderer.OPS),content=await page.getTextContent({disableNormalization:false});sourcePages.push(content.items.filter(item=>typeof item.str==='string').map(item=>{let name='';try{if(page.commonObjs?.has(item.fontName))name=page.commonObjs.get(item.fontName).name||'';}catch{}const stroke=strokes.find(s=>s.font===item.fontName&&Math.abs(s.x-item.transform[4])<.5&&Math.abs(s.y-item.transform[5])<.5);return {...item,sourceFont:name,sourceStroke:stroke?.width||0};}));}}finally{await reading.destroy();}
      if(doc.getPageCount()!==sourcePages.length)fail('PDF 頁數不一致，已停止轉檔。');
      const fontName=P.PDFName.of('Font'),resourcesName=P.PDFName.of('Resources');
      function clearFonts(dict){const resources=typeof dict.Resources==='function'?dict.Resources():doc.context.lookup(dict.get(resourcesName));if(resources instanceof P.PDFDict)resources.set(fontName,doc.context.obj({}));}
      // Page content arrays form one logical stream; BT/ET can cross a boundary.
      for(const page of doc.getPages()){
        const contents=page.node.Contents(),streams=contents instanceof P.PDFArray?contents.asArray().map(ref=>doc.context.lookup(ref)):contents?[contents]:[];
        const parts=streams.map(stream=>{if(!(stream instanceof P.PDFRawStream))fail('PDF 頁面內容格式不支援。');return P.decodePDFRawStream(stream).decode();});
        const length=parts.reduce((n,p)=>n+p.length+1,0),joined=new Uint8Array(length);let at=0;for(const part of parts){joined.set(part,at);at+=part.length;joined[at++]=10;}
        page.node.set(P.PDFName.of('Contents'),doc.context.register(doc.context.flateStream(stripTextObjects(joined))));clearFonts(page.node);
      }
      for(const [ref,object]of doc.context.enumerateIndirectObjects())if(object instanceof P.PDFRawStream&&object.dict.get(P.PDFName.of('Subtype'))?.toString()==='/Form'){
        const decoded=P.decodePDFRawStream(object).decode(),cleaned=stripTextObjects(decoded),dict={};for(const [key,value]of object.dict.entries())if(!['/Length','/Filter','/DecodeParms'].includes(key.toString()))dict[key.decodeText()]=value;
        const replacement=doc.context.flateStream(cleaned,dict);clearFonts(replacement.dict);doc.context.assign(ref,replacement);
      }
      const shapes=documentGlyphs(doc,P,deps.paintGlyph||createGlyphPainter());
      for(let index=0;index<sourcePages.length;index++){
        const page=doc.getPage(index),pageFonts=new Map();onProgress?.({message:'正在嵌入指定字型：第 '+(index+1)+'／'+sourcePages.length+' 頁'});
        for(const item of sourcePages[index]){
          if(!item.str.trim())continue;const size=Math.hypot(item.transform[0],item.transform[1]);if(!Number.isFinite(size)||size<=0)fail('PDF 字級資料不完整。');
          const angle=Math.atan2(item.transform[1],item.transform[0]),cos=Math.cos(angle),sin=Math.sin(angle),glyphs=[];
          for(const char of item.str){
            if(/[\r\n]/.test(char))continue;
            const shape=shapes.glyph(char,isCJK(char)?'kai':'times',!!item.sourceStroke||/Bold/i.test(item.sourceFont),/Italic|Oblique/i.test(item.sourceFont));
            if(!pageFonts.has(shape.ref))pageFonts.set(shape.ref,page.node.newFontDictionary('Meeting',shape.ref));
            glyphs.push({char,shape,font:pageFonts.get(shape.ref),width:shape.advance*size});
          }
          const natural=glyphs.reduce((sum,g)=>sum+g.width,0),scale=Number.isFinite(item.width)&&item.width>0&&natural>0?item.width/natural:1;
          // Fit the replacement into the original run, including spaces, rather
          // than letting new font metrics spill into the next table column.
          page.pushOperators(P.pushGraphicsState(),P.concatTransformationMatrix(cos*scale,sin*scale,-sin,cos,item.transform[4],item.transform[5]));let x=0;
          page.pushOperators(P.setFillingColor(P.rgb(0,0,0)));
          // Emit each consecutive stretch as one text string so selection and
          // search preserve words, document numbers and Chinese phrases.
          for(let at=0;at<glyphs.length;){
            const font=glyphs[at].font, start=x, codes=[];
            while(at<glyphs.length&&glyphs[at].font===font){
              const g=glyphs[at++];codes.push(g.shape.code.toString(16).padStart(2,'0'));x+=g.width;
            }
            page.pushOperators(P.beginText(),P.setFontAndSize(font,size),P.setTextMatrix(1,0,0,1,start,0),P.showText(P.PDFHexString.of(codes.join(''))),P.endText());
          }
          page.pushOperators(P.popGraphicsState());
        }
      }
      shapes.finish();
      doc.setProducer('Meeting Studio / embedded DFKai-SB + Times New Roman');doc.setCreator('Meeting Studio');doc.setCreationDate(FIXED);doc.setModificationDate(FIXED);doc.setSubject(POLICY);
      return new Blob([await doc.save({useObjectStreams:false})],{type:'application/pdf'});
    }
    return {rewrite};
  }
  const service=createService();
  async function convert(blob,name,options={}){const form=new FormData();form.append('file',blob,name);form.append('name',name);const response=await root.fetch('/api/google/pdf',{method:'POST',credentials:'same-origin',headers:{Accept:'application/pdf'},body:form});if(!response.ok){let value={};try{value=await response.json();}catch{}fail(value.message||'PDF 版面轉換未完成，請稍後再試。');}return service.rewrite(await response.arrayBuffer(),options.onProgress);}
  async function prepareDispatch(packaged,options={}){const pdfFiles=[],descriptors=[];for(let index=0;index<6;index++){const source=packaged.files[index];options.onProgress?.({message:'正在生成指定字型 PDF：'+source.name});const blob=await convert(source.blob,source.name,options),name=source.name.replace(/\.docx$/i,'.pdf'),sha256=await root.MeetingDelivery.fingerprint(blob);pdfFiles.push({name,blob});descriptors.push({name,type:'application/pdf',size:blob.size,sha256,sourceSha256:packaged.dispatchPayload.documents[index].sha256});}return {...packaged,pdfFiles,dispatchPayload:{...packaged.dispatchPayload,pdfFontPolicy:POLICY,preparedPdfs:descriptors}};}
  return {POLICY,isCJK,stripTextObjects,createService,convert,prepareDispatch};
});
