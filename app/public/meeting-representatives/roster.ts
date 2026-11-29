export type MeetingRoster={year:string;meetings:{title:string;note:string;members:[string,string][]}[]};

export function readRoster(raw?:string):MeetingRoster|null {
  if(!raw)return null;
  const data=JSON.parse(raw);
  if(!/^\d{2,3}$/.test(data.year)||!Array.isArray(data.meetings))throw Error('會議代表名冊格式錯誤');
  const meetings=data.meetings.map((row:{title:string;note?:string;members:[string,string][]})=>{
    if(typeof row.title!=='string'||!row.title.trim()||!Array.isArray(row.members)||typeof (row.note??'')!=='string')throw Error('會議資料格式錯誤');
    const members=row.members.map(pair=>{
      if(!Array.isArray(pair)||pair.length!==2||!pair.every(v=>typeof v==='string')||!pair[0].trim())throw Error('代表名單格式錯誤');
      return [pair[0],pair[1]] as [string,string];
    });
    return {title:row.title,note:row.note||'',members};
  });
  return {year:String(data.year),meetings};
}
