const test=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');const path=require('node:path');
test('large file metadata and long decoded duration are accepted without former product caps',async()=>{
  // Decoder/worker are deterministic fixtures; this verifies acceptance and
  // cleanup, not transcription quality or real device memory capacity.
  class MediaBlob {constructor(){this.name='long-meeting.mp3';this.type='audio/mpeg';this.size=2*1024*1024*1024;}}
  class Reader{readAsArrayBuffer(){queueMicrotask(()=>{this.result=new ArrayBuffer(8);this.onload();});}abort(){this.onabort?.();}}
  let closed=0,terminated=0,request;
  class Audio{constructor(){this.state='running';}async decodeAudioData(){return{duration:7201,length:8,numberOfChannels:1,sampleRate:16000,getChannelData:()=>new Float32Array(8)};}async close(){this.state='closed';closed++;}}
  class Worker{postMessage(value){request=value;queueMicrotask(()=>this.onmessage({data:{type:'complete',text:'長會議轉錄測試',chunks:[]}}));}terminate(){terminated++;}}
  const URLMock=class extends URL{};URLMock.createObjectURL=()=> 'blob:local-test';URLMock.revokeObjectURL=()=>{};
  const window={Worker,WebAssembly:{},AudioContext:Audio};
  const document={currentScript:{src:'https://meeting.test/speech.js'},baseURI:'https://meeting.test/',createElement(){return{duration:7201,removeAttribute(){},load(){},set src(_){queueMicrotask(()=>this.onloadedmetadata?.());}};}};
  const context=vm.createContext({window,document,location:{protocol:'https:'},URL:URLMock,Blob:MediaBlob,FileReader:Reader,Worker,Float32Array,ArrayBuffer,AbortController,setTimeout,clearTimeout,queueMicrotask});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../speech.js'),'utf8'),context);
  const result=await window.MeetingSpeech.transcribe(new MediaBlob());
  assert.equal(result.text,'長會議轉錄測試');assert.equal(result.duration,7201);assert.equal(request.type,'transcribe');assert.equal(closed,1);assert.equal(terminated,1);assert.equal(window.MeetingSpeech.limits.maxBytes,null);assert.equal(window.MeetingSpeech.limits.maxDuration,null);
});
