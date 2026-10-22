(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.MeetingPDFFonts=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
  'use strict';
  const POLICY='DFKai-SB+TimesNewRoman-v1', FIXED=new Date('2020-01-01T00:00:00Z');
  const bytes=value=>value instanceof Uint8Array?new Uint8Array(value.buffer,value.byteOffset,value.byteLength):new Uint8Array(value);
  const fail=message=>{throw Error(message);};
  const isCJK=char=>/[\u2e80-\u9fff\uf900-\ufaff\ufe30-\ufe4f\uff01-\uffef]|[\u{20000}-\u{323af}]/u.test(char);
  function fontKey(font){const name=String(font.familyName||''),ps=String(font.postscriptName||'');if(name==='DFKai-SB'||name==='標楷體'||/^DFKaiShu-SB/.test(ps))return 'kai';if(name==='Times New Roman'||/^TimesNewRomanPS/.test(ps))return /BoldItalic/i.test(ps)?'timesBoldItalic':/Bold/i.test(ps)?'timesBold':/Italic/i.test(ps)?'timesItalic':'times';return '';}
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
  function createService(deps={}){
    const lib=()=>deps.PDFLib||root.PDFLib, kit=()=>deps.fontkit||root.fontkit;
    let pdfjsPromise;
    async function pdfjs(){if(deps.getPdfjs)return deps.getPdfjs();if(!pdfjsPromise)pdfjsPromise=import('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.mjs').then(module=>{module.GlobalWorkerOptions.workerSrc='https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.worker.mjs';return module;});return pdfjsPromise;}
    function inspectFont(value){if(!kit())fail('PDF 字型工具尚未載入，請重新整理。');const data=bytes(value),font=kit().create(data),key=fontKey(font);if(!key)fail('請選取標楷體（kaiu.ttf）或 Times New Roman（times.ttf）字型。');return {key,data,family:font.familyName,postscript:font.postscriptName,font};}
    async function rewrite(source,fontData,onProgress){
      const P=lib();if(!P||!kit())fail('PDF 工具尚未載入，請重新整理。');
      const inspected={};for(const [key,value]of Object.entries(fontData||{})){const font=inspectFont(value);if(font.key!==key)fail('PDF 字型設定不符，請重新選取正確字型。');inspected[key]=font;}
      if(!inspected.kai||!inspected.times)fail('請先在「PDF 指定字型」讀取或上傳標楷體與 Times New Roman。');
      const sourceBytes=bytes(source),renderer=await pdfjs(),task=renderer.getDocument({data:sourceBytes.slice(),useSystemFonts:false,isEvalSupported:false,stopAtErrors:true,standardFontDataUrl:'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/standard_fonts/'}),reading=await task.promise;
      let sourcePages=[];
      try{for(let n=1;n<=reading.numPages;n++){const page=await reading.getPage(n);await page.getOperatorList();const content=await page.getTextContent({disableNormalization:false});sourcePages.push(content.items.filter(item=>typeof item.str==='string').map(item=>{let name='';try{if(page.commonObjs?.has(item.fontName))name=page.commonObjs.get(item.fontName).name||'';}catch{}return {...item,sourceFont:name};}));}}finally{await reading.destroy();}
      const doc=await P.PDFDocument.load(sourceBytes,{updateMetadata:false});if(doc.getPageCount()!==sourcePages.length)fail('PDF 頁數不一致，已停止轉檔。');doc.registerFontkit(kit());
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
      const embedded={};for(const [key,value]of Object.entries(inspected))embedded[key]=await doc.embedFont(value.data,{subset:true,customName:value.postscript});
      for(let index=0;index<sourcePages.length;index++){
        const page=doc.getPage(index);onProgress?.({message:'正在嵌入指定字型：第 '+(index+1)+'／'+sourcePages.length+' 頁'});
        for(const item of sourcePages[index]){
          if(!item.str.trim())continue;const size=Math.hypot(item.transform[0],item.transform[1]);if(!Number.isFinite(size)||size<=0)fail('PDF 字級資料不完整。');
          let x=item.transform[4],y=item.transform[5];const angle=Math.atan2(item.transform[1],item.transform[0]),cos=Math.cos(angle),sin=Math.sin(angle);
          for(const char of item.str){
            if(/[\r\n]/.test(char))continue;
            if(/[☐☑□✓]/u.test(char)){const w=size*.8;page.drawRectangle({x,y:y-size*.05,width:w,height:w,borderWidth:.5,borderColor:P.rgb(0,0,0)});if(char==='☑'||char==='✓'){page.drawLine({start:{x:x+w*.15,y:y+w*.45},end:{x:x+w*.4,y:y+w*.15},thickness:.8});page.drawLine({start:{x:x+w*.4,y:y+w*.15},end:{x:x+w*.9,y:y+w*.85},thickness:.8});}x+=size*cos;y+=size*sin;continue;}
            let key=isCJK(char)?'kai':/Bold.*Italic|Italic.*Bold/i.test(item.sourceFont)&&embedded.timesBoldItalic?'timesBoldItalic':/Bold/i.test(item.sourceFont)&&embedded.timesBold?'timesBold':/Italic|Oblique/i.test(item.sourceFont)&&embedded.timesItalic?'timesItalic':'times';
            if(!inspected[key].font.hasGlyphForCodePoint(char.codePointAt(0))){if(!isCJK(char)&&inspected.kai.font.hasGlyphForCodePoint(char.codePointAt(0)))key='kai';else fail('指定字型不包含字元 U+'+char.codePointAt(0).toString(16).toUpperCase()+'，已停止輸出，未替換字型。');}
            const font=embedded[key];page.drawText(char,{x,y,size,font,rotate:P.degrees(angle*180/Math.PI),color:P.rgb(0,0,0)});const advance=font.widthOfTextAtSize(char,size);x+=advance*cos;y+=advance*sin;
          }
        }
      }
      doc.setProducer('Meeting Studio / embedded DFKai-SB + Times New Roman');doc.setCreator('Meeting Studio');doc.setCreationDate(FIXED);doc.setModificationDate(FIXED);doc.setSubject(POLICY);
      return new Blob([await doc.save({useObjectStreams:false})],{type:'application/pdf'});
    }
    return {inspectFont,rewrite};
  }
  const service=createService();let fonts={},mounted=null,loaded=null;
  function store(mode,action){return new Promise((resolve,reject)=>{if(!root.indexedDB){reject(Error('此瀏覽器無法保存 PDF 字型。'));return;}const open=root.indexedDB.open('meeting-pdf-fonts-v1',1);open.onupgradeneeded=()=>open.result.createObjectStore('fonts');open.onerror=()=>reject(Error('無法開啟 PDF 字型儲存區。'));open.onsuccess=()=>{const db=open.result,tx=db.transaction('fonts',mode),request=action(tx.objectStore('fonts'));tx.oncomplete=()=>{db.close();resolve(request?.result);};tx.onerror=()=>{db.close();reject(Error('PDF 字型保存失敗。'));};};});}
  async function load(){if(!loaded)loaded=store('readonly',s=>s.get('selected')).then(value=>{fonts=value||{};}).catch(()=>{});await loaded;return fonts;}
  async function save(){await store('readwrite',s=>s.put(fonts,'selected'));status();}
  function status(message){if(!mounted)return;mounted.querySelector('[data-pdf-font-status]').textContent=message||(fonts.kai&&fonts.times?'已設定：中文標楷體；英文及數字 Times New Roman。PDF 會嵌入這些字型。':'尚未設定 PDF 字型。第一次請讀取本機字型，或上傳 kaiu.ttf 與 times.ttf。');}
  async function ready(){await load();if(!fonts.kai||!fonts.times)fail('請先在「PDF 指定字型」讀取或上傳標楷體與 Times New Roman，再下載或寄送 PDF。');return fonts;}
  let printFaces=[];
  async function preparePrint(){const selected=await ready();if(!root.FontFace||!root.document?.fonts)fail('此瀏覽器無法載入列印字型，請使用「PDF 六寶」下載。');
    const faces=await Promise.all(Object.entries(selected).map(async([key,data])=>{const face=new root.FontFace(key==='kai'?'DFKai-SB':'Times New Roman',bytes(data),{weight:/Bold/.test(key)?'700':'400',style:/Italic/.test(key)?'italic':'normal'});await face.load();return face;}));
    for(const face of printFaces)root.document.fonts.delete(face);for(const face of faces)root.document.fonts.add(face);printFaces=faces;
  }
  function mount(bridge){if(mounted)return;const card=document.createElement('section');card.className='card';card.id='pdfFontSettings';card.innerHTML='<div class="card-heading"><span class="section-icon">Aa</span><div><h2>PDF 指定字型</h2><p>中文標楷體，英文與數字 Times New Roman；字型嵌入最終 PDF。</p></div></div><div class="inline-actions"><button class="button outline small" data-pdf-read-fonts>讀取本機指定字型</button><label class="button outline small">上傳指定字型檔<input type="file" accept=".ttf,.otf" multiple hidden data-pdf-font-files></label><button class="text-button" data-pdf-clear-fonts>清除字型設定</button></div><p data-pdf-font-status role="status"></p><p class="field-hint">首次設定後只保存在此瀏覽器，不會加入專案備份或公開到網站。Windows 可選取 C:\\Windows\\Fonts 中的 kaiu.ttf、times.ttf，另可加入 timesbd.ttf、timesi.ttf、timesbi.ttf 保留粗體與斜體。未設定指定字型時，不會用其他字型寄出 PDF。原始會議附件保留原名與內容。</p>';
    document.getElementById('deliveryCard').before(card);mounted=card;load().then(()=>status());
    card.querySelector('[data-pdf-read-fonts]').addEventListener('click',async()=>{try{if(!root.queryLocalFonts)fail('此瀏覽器不支援直接讀取字型，請使用旁邊的「上傳指定字型檔」。');const available=await root.queryLocalFonts(),selected={};for(const font of available){if(!/DFKai|標楷體|TimesNewRoman|Times New Roman/i.test([font.family,font.postscriptName,font.fullName].join(' ')))continue;const inspected=service.inspectFont(await (await font.blob()).arrayBuffer());selected[inspected.key]=inspected.data;}if(!selected.kai||!selected.times)fail('電腦未提供完整的指定字型，請上傳 kaiu.ttf 與 times.ttf。');fonts=selected;await save();}catch(error){status(error.message||'字型讀取未完成，請改用上傳。');}});
    card.querySelector('[data-pdf-font-files]').addEventListener('change',async event=>{try{const selected={...fonts};for(const file of event.target.files){const inspected=service.inspectFont(await file.arrayBuffer());selected[inspected.key]=inspected.data;}fonts=selected;await save();}catch(error){status(error.message);}finally{event.target.value='';}});
    card.querySelector('[data-pdf-clear-fonts]').addEventListener('click',async()=>{fonts={};try{await save();}catch(error){status(error.message);}});
  }
  async function convert(blob,name,options={}){const selected=await ready(),form=new FormData();form.append('file',blob,name);form.append('name',name);const response=await root.fetch('/api/google/pdf',{method:'POST',credentials:'same-origin',headers:{Accept:'application/pdf'},body:form});if(!response.ok){let value={};try{value=await response.json();}catch{}fail(value.message||'PDF 版面轉換未完成，請稍後再試。');}return service.rewrite(await response.arrayBuffer(),selected,options.onProgress);}
  async function prepareDispatch(packaged,options={}){await ready();const pdfFiles=[],descriptors=[];for(let index=0;index<6;index++){const source=packaged.files[index];options.onProgress?.({message:'正在生成指定字型 PDF：'+source.name});const blob=await convert(source.blob,source.name,options),name=source.name.replace(/\.docx$/i,'.pdf'),sha256=await root.MeetingDelivery.fingerprint(blob);pdfFiles.push({name,blob});descriptors.push({name,type:'application/pdf',size:blob.size,sha256,sourceSha256:packaged.dispatchPayload.documents[index].sha256});}return {...packaged,pdfFiles,dispatchPayload:{...packaged.dispatchPayload,pdfFontPolicy:POLICY,preparedPdfs:descriptors}};}
  return {POLICY,isCJK,fontKey,stripTextObjects,createService,mount,ready,preparePrint,convert,prepareDispatch};
});
