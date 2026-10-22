export const rosterVersion='115 學年度名單（使用者提供，2026-10-22 核對）';
export const representativeNames=['蔡宗玳','曾子軒','蘇楷洋','黃于軒','蔡炅曄','林原一','李承哲','廖志賢'];
export const meetings:{name:string,names:string[],note?:string}[]=[
{name:'校務會議',names:['蔡宗玳','曾子軒','蘇楷洋','黃于軒','蔡炅曄','林原一','李承哲']},
{name:'行政會議',names:['蔡炅曄','曾子軒','蘇楷洋']},
{name:'教務會議',names:['蔡宗玳','蔡炅曄','黃于軒','曾子軒']},
{name:'學生事務會議',names:['曾子軒','蘇楷洋','黃于軒','蔡宗玳','林原一']},
{name:'總務會議',names:['曾子軒','林原一','蔡炅曄']},
{name:'國際事務會議',names:['黃于軒','蔡炅曄']},
{name:'研究發展會議',names:['蔡炅曄']},
{name:'產學合作會議',names:['蔡宗玳']},
{name:'校務發展委員會',names:['黃于軒']},
{name:'課程委員會',names:['蔡宗玳','蔡炅曄','黃于軒'],note:'原表提醒：需至少一位研究生，實際出席及資格請另行確認。'},
{name:'學生獎懲委員會',names:['蔡宗玳','廖志賢','林原一']},
{name:'學生申訴評議委員會',names:['蔡炅曄','李承哲','曾子軒','蘇楷洋']},
{name:'性別平等教育委員會',names:['廖志賢','蔡宗玳'],note:'原表註記：1 男 1 女，若無女生則 1 位代表即可；廖志賢優先。實際適用資格請核對會議規定。'},
{name:'學校衛生委員會',names:['蔡炅曄','曾子軒']},
{name:'通識教育委員會',names:['曾子軒','黃于軒']},
{name:'品德教育推動委員會',names:['廖志賢','蔡宗玳']},
{name:'圖書資訊處發展諮詢委員會',names:['蔡宗玳','廖志賢']},
{name:'計算機與網路發展指導委員會',names:['蔡炅曄','林原一','蘇楷洋']},
{name:'委外經營管理委員會',names:['蔡炅曄','曾子軒','林原一','蘇楷洋','黃于軒']},
{name:'車輛委員會',names:['林原一']},
{name:'校務基金管理委員會',names:['曾子軒']},
{name:'膳食督導小組',names:['林原一'],note:'原表註記：衛保組。'},
{name:'研究學院監督委員會',names:['蔡炅曄','黃于軒'],note:'原表提醒：其中一位需為研究生，實際出席及資格請另行確認。'},
{name:'反霸凌防制委員會',names:['林原一'],note:'原表註記：114 年新設立。'}];
export const archiveRoot='1J10roh8c0WT6GW3sOlQCdV0bXZQT9nJb';
export const archiveRootURL='https://drive.google.com/drive/folders/'+archiveRoot;
export function meetingMatch(title:string){return [...meetings].sort((a,b)=>b.name.length-a.name.length).find(m=>title.includes(m.name))}
