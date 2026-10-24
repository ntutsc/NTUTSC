import type {Data} from './report-model';
import {publicationMissing} from './report-publication';

export default function PublicationPanel({data,busy,onPublish}:{data:Data,busy:boolean,onPublish:()=>void}){
 const missing=publicationMissing(data);
 return <div className="publication-panel" aria-label="公開前檢查">
  <h3>公開前檢查</h3>
  <p>提交回報會保存至個人雲端；完成下列確認，再按「確認並公開摘要」，資料才會顯示在公開頁。</p>
  {missing.length?<ul>{missing.map(item=><li key={item}>{item}</li>)}</ul>:<p className="publication-ready">公開欄位已齊全，請再次核對摘要與對外連結。</p>}
  <div className="toolactions"><button className="primary" disabled={busy} onClick={onPublish}>{busy?'保存中…':'確認並公開摘要'}</button><a className="outlined" href="/public" target="_blank" rel="noreferrer">查看公開頁 ↗</a></div>
  <p className="hint">公開按鈕會一併提交回報，仍須完成第九項提交人與共同代表確認。私人附件、完整回報與聯絡資料不會公開。</p>
 </div>;
}
