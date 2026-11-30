export type ReportMeeting={name:string;names:string[];note:string};
export type ReportRoster={year:string;meetings:ReportMeeting[];names:string[]};
export const archiveRoot='1J10roh8c0WT6GW3sOlQCdV0bXZQT9nJb';
export const archiveRootURL='https://drive.google.com/drive/folders/'+archiveRoot;
export function meetingMatch(title:string,meetings:ReportMeeting[]){return [...meetings].sort((a,b)=>b.name.length-a.name.length).find(m=>title.includes(m.name))}
