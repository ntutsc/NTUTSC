import {readFile} from 'node:fs/promises';
import {verifyDocument,hash} from '../lib/council/workflow.mjs';
const file=process.argv[2];
if(!file){console.error('請提供匯出的 JSON 檔案路徑。');process.exit(2);}
const raw=JSON.parse(await readFile(file,'utf8'));
if(raw.format!=='council-edoc-evidence-v1'||!raw.document)throw new Error('不是支援的議文簽核紀錄。');
const ok=await verifyDocument(raw.document);
console.log(ok?'文件與歷程雜湊一致。':'校驗失敗：文件或歷程不一致。');
console.log('此校驗不證明憑證身分、外部可信時間或排除整鏈重建。');
if(!ok)process.exitCode=1;
