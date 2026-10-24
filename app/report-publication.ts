import type {Data} from './report-model';

// Publication intent comes from the visible state or the explicit publish button,
// never from the previous persisted publish flag. Server validation still applies.
export function reportForSave(data:Data,submit=false,publishNow=false):Data{
 const status=submit?'已提交':data.status;
 const publishState=publishNow?'已公開':data.publishState;
 return {...data,status,publishState,publish:status==='已提交'&&publishState==='已公開'};
}

export function publicationMissing(data:Data):string[]{
 const missing:string[]=[];
 if(!data.summary?.trim())missing.push('填寫公開摘要');
 if(!['可公開','遮蔽後公開'].includes(data.visibility))missing.push('將公開範圍改為可公開或遮蔽後公開');
 if(!data.visibilityConfirmer?.trim())missing.push('填寫公開範圍確認人');
 if(!data.publisher?.trim())missing.push('填寫公告負責人');
 if(!data.visibilityConfirmed)missing.push('勾選已移除個資與保密內容的確認');
 return missing;
}
