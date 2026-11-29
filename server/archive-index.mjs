export function archiveSpreadsheetId(url) {
  return /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)(?:\/|$)/.exec(url||'')?.[1]||'';
}

// Caller holds the R2 batch lease. A lost append response is reconciled by folder ID.
export async function indexArchive(call,spreadsheet,state,manifestLink) {
  const tab=encodeURIComponent("'全站歸檔批次'!A:A");
  const base='https://sheets.googleapis.com/v4/spreadsheets/'+spreadsheet+'/values/';
  const existing=await (await call(base+tab)).json();
  if(existing.values?.some(row=>row[0]===state.folder))return;
  await call(base+encodeURIComponent("'全站歸檔批次'!A:E")+':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({values:[[state.folder,state.at,state.entries.length,'https://drive.google.com/drive/folders/'+state.folder,manifestLink]]})
  });
}
