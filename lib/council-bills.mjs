export const BILL_STAGES=['待審議','審議中','通過','未通過','撤回','其他'];
export function cleanBills(value=[]){
  if(!Array.isArray(value)||value.length>100)throw Error('每場會議最多可登記 100 個議案。');
  return value.map(b=>{
    function field(key,max){
      const v=b?.[key]??'';
      if(typeof v!=='string'||v.length>max)throw Error('議案欄位格式或長度不正確。');
      return v.trim();
    }
    const title=field('title',500),stage=field('stage',20)||'待審議';
    if(!title||!BILL_STAGES.includes(stage))throw Error('請填寫案由並選擇審議狀態。');
    return {title,number:field('number',100),stage,decision:field('decision',5000),publish:b.publish===true};
  });
}
export function publishedBills(bills){
  return cleanBills(bills).filter(b=>b.publish).map(({title,number,stage,decision})=>({title,number,stage,decision}));
}
