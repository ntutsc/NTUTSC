/* Read-only reference summaries from the user's Drive folder; checked 2026-10-15.
 * Revision dates below come from the PDFs' revision histories, not Drive metadata.
 * These references do not determine meeting validity or voting outcomes.
 */
(function (root, factory) {
  const data = factory();
  if (typeof module === 'object' && module.exports) module.exports = data;
  else root.MeetingRegulations = data;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const references = [
    {
      id: 'constitution',
      title: '國立臺北科技大學學生自治會組織章程',
      url: 'https://drive.google.com/file/d/1jlvwJ7nhAJ1J9kpmT36dH2iff7PQj3P3',
      summary: '章程界定學生議會、行政執行會及評議會的組織與權限，並規定議會秘書處辦理議事及行政事務。各單位會議規則未規定的事項，依學生議會議事規則處理；其他法規與章程的關係亦須一併確認。',
      context: '來源PDF修訂紀錄末筆為2026-07-23，非本網站認定的公布或生效日。第79至81條涉及委員會、秘書處及議長職權；第113至117條涉及法規位階、解釋與議事準則。第117條要求各機關或所屬單位自行訂定會議規則，未規定者依學生議會議事規則。此為2026-10-15讀取的參考摘要，非即時同步；最新版本及適用效力仍待確認。'
    },
    {
      id: 'sc1',
      title: '學生議會組織規章',
      url: 'https://drive.google.com/file/d/1I8KqRQw85HSwFAmwoLMmQOLM3axFBRzp/view?usp=drivesdk',
      summary: '規章列明學生權益、法制、財務三個常設委員會，以及程序、紀律兩個特設委員會，並容許依需求設任務委員會。會議分為大會、常會、例會、委員會議及臨時會；主席代理方式應依會議類型確認。',
      context: '來源PDF修訂紀錄末筆為2026-07-23，非本網站認定的公布或生效日。第11條確認學生權益委員會、法制委員會、財務委員會、程序委員會及紀律委員會；任務委員會屬得按需求設置的類別。第12條區分五類會議，第13條規定大會由議長主持、委員會議由召集委員主持，並有代理規定。此為2026-10-15讀取的參考摘要，非即時同步；最新版本及適用效力仍待確認。'
    },
    {
      id: 'sc4',
      title: '學生議會議事規則',
      url: 'https://drive.google.com/file/d/1DOzpTsmQpeNTAkglnsoEl0aPqV6WtGfF/view?usp=drivesdk',
      summary: '議程應列日期、時間、地點及各類議事事項；書面提案需具案由、說明、辦法，法規案須附條文。議事錄應保留出缺席、主席、記錄者、議案決議及表決事實，供潤飾時檢查內容是否齊備，缺漏應留待確認。',
      context: '來源PDF修訂紀錄末筆為2024-12-26，非本網站認定的公布或生效日。第8條列議事日程內容；第21條列書面提案的案由、說明、辦法及法規條文附件。第76條列會次時間地點、出缺席及請假者姓名人數、列席姓名職別、主席、秘書記錄者、報告事項、議案決議、表決方式及可否數；第77條有議事錄認可更正程序。潤飾僅依已提供的事實，不補造人名、票數、決議或認可結果。此為2026-10-15讀取的參考摘要，非即時同步；最新版本及適用效力仍待確認。'
    },
    {
      id: 'sc5',
      title: '學生議會秘書處組織條例',
      url: 'https://drive.google.com/file/d/1W0FzmnBHM76O0k3wzmRiR-YzSfolqNot/view?usp=drivesdk',
      summary: '議事處負責議案文件準備、登記、分類與保管，文書處負責文書收發、檔案管理及會議紀錄。秘書處會議由秘書長召集主持，另訂通知與議程時點；可據此檢查會議資料、附件分送及歸檔清單。',
      context: '來源PDF修訂紀錄末筆為2024-12-26，非本網站認定的公布或生效日。第6條規定議事文件撰擬、分發、準備登記分類及保管；第7條規定文書撰擬審核、收發分配、檔案與會議紀錄。第10至12條係秘書處本身會議規定，不將其通知及議程期限套用到所有會議。此為2026-10-15讀取的參考摘要，非即時同步；最新版本及適用效力仍待確認。'
    },
    {
      id: 'sc7',
      title: '學生議會程序委員會組織條例',
      url: 'https://drive.google.com/file/d/12qe3Mf6Isx1QuA-cmyDW639zbA7sN9vk/view?usp=drivesdk',
      summary: '程序委員會協助安排會議、編列議程，審查提案手續、議案分派及討論時間。條例另分列各類會議的召開程序與出席規定；整理議程或寄送通知時須先確認適用的會議類型，不直接推定已合法成會。',
      context: '來源PDF修訂紀錄末筆為2024-12-26，非本網站認定的公布或生效日。第2條宗旨為會議流暢；第5及6條規定本會主委發通知與編列議程；第7及8條依會議類型規範召開及法定出席；第11條涉及提案手續、職權審定、合併分派及討論質詢時間。潤飾不代算成會門檻，不把通知、提案或出席紀錄推論成已通過。此為2026-10-15讀取的參考摘要，非即時同步；最新版本及適用效力仍待確認。'
    },
    {
      id: 'sc10',
      title: '學生議會法制委員會組織條例',
      url: 'https://drive.google.com/file/d/18WXhF_xep6Rl-PhabWj93ndbBFLSiBsg/view?usp=drivesdk',
      summary: '法制委員會檢視學生手冊與學生自治會法規是否需要修正或存在抵觸，設行政法規組及議事法規組。必要時可召開聽證或座談，並邀行政負責部門列席；法規提案可保留原條文、修正文字與理由以供審查。',
      context: '來源PDF修訂紀錄末筆為2024-12-26，非本網站認定的公布或生效日。第2條規定主任委員由委員互選；第3條列行政法規組、議事法規組；第5至7條規範法規檢視及相關會議。原條文、修正文字與理由為本工具建議的整理方式，不稱為本條例明定的提案格式。此為2026-10-15讀取的參考摘要，非即時同步；最新版本及適用效力仍待確認。'
    },
    {
      id: 'sc11',
      title: '學生議會財務委員會組織條例',
      url: 'https://drive.google.com/file/d/1QZpFY01gx7ZbKKSb8_nGozm-u5s5s03E/view?usp=drivesdk',
      summary: '財務委員會辦理行政經費及社團經費的稽核，並依相關預決算規定審查。條例要求主任委員成立社團經費審核委員會，必要時可邀相關人員列席或調閱資料；整理財務提案應保留金額、期間與附件依據。',
      context: '來源PDF修訂紀錄末筆為2024-12-26，非本網站認定的公布或生效日。第3條確認社團經費審核委員會；第4至8條涉及經費稽核、相關人員列席、資料調閱及預算執行情形；第11及13條另引用程序委員會與秘書處條例的會議規定。潤飾保留原有金額、期間及附件名稱，不推定預決算已經核准。此為2026-10-15讀取的參考摘要，非即時同步；最新版本及適用效力仍待確認。'
    }
  ].map(reference => Object.freeze(reference));

  return Object.freeze({
    folderUrl: 'https://drive.google.com/drive/folders/1UjRxqWKm89T77YL52RSvGHfjN4TlzKyo?usp=drive_link',
    checkedAt: '2026-10-15',
    committees: Object.freeze(['學生權益委員會', '法制委員會', '財務委員會', '程序委員會', '紀律委員會', '社團經費審核委員會']),
    references: Object.freeze(references)
  });
});
