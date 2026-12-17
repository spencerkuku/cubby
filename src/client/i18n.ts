// Dashboard translations. `zhTW` must provide every key of `en` (checked by tsc).

export type Lang = "en" | "zh-TW";
export const LANGS: { value: Lang; label: string }[] = [
  { value: "en", label: "English" },
  { value: "zh-TW", label: "繁體中文" },
];

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

const en = {
  // Shell
  navDrops: "Drops",
  navInboxes: "Upload links",
  navLog: "Access log",
  navKeys: "Keys & apps",
  navSettings: "Settings",
  navMain: "Main",
  signOut: "Sign out",
  language: "Language",

  // Login
  signIn: "Sign in",
  signingIn: "Signing in…",
  loginHelp: "Enter the admin token you set with",
  adminToken: "Admin token",

  // Common
  copy: "Copy",
  linkCopied: "Link copied",
  copyFailed: "Copy failed. Select the text and copy it manually.",
  qrFor: (v: string) => `QR code for ${v}`,
  loading: "Loading…",
  never: "Never",
  unlimited: "Unlimited",
  none: "None",
  dismiss: "Dismiss",
  close: "Close",
  cancel: "Cancel",
  remove: "Remove",
  kindLink: "Link",
  kindFile: "File",
  kindBundle: "Files",
  fileCount: (n: number) => (n === 1 ? "1 file" : `${n} files`),
  bundleFiles: "Files",
  errBundleEmpty: "None of the files finished uploading, so no link was created.",
  bundleSettingsNote: "Password, expiry and view limit apply to the whole set. A view is one opening of the link; downloading its files doesn't use more.",
  kindPaste: "Text",

  // Expiry presets
  exNever: "Never",
  ex1h: "1 hour",
  ex1d: "1 day",
  ex7d: "7 days",
  ex30d: "30 days",
  ex1y: "1 year",

  // Composer
  composerLabel: "Paste a link or text, or drop files",
  composerPlaceholder: "Paste a link to shorten, type or paste text to share, or drop files anywhere here.",
  dropToUpload: "Drop to add",
  stagedLabel: "Files to upload",
  stagedHint: "Set options below if needed, then press Upload.",
  clearFiles: "Clear",
  removeFile: (name: string) => `Remove ${name}`,
  uploadFiles: (n: number) => (n === 1 ? "Upload file" : `Upload ${n} files`),
  typeGroup: "Type",
  modeAuto: "Auto",
  modeAutoKind: (k: "link" | "paste") => `Auto: ${k === "link" ? "link" : "text"}`,
  modeLink: "Link",
  modeText: "Text",
  chooseFiles: "Choose files",
  options: "Options",
  optionsOn: "on",
  shortenLink: "Shorten link",
  createPaste: "Create paste",
  create: "Create",
  creating: "Creating…",
  createdCopied: "Created. Link copied.",
  tooLarge: (name: string, limit: string) => `${name} is larger than the ${limit} limit`,
  customSlug: "Custom slug",
  slugPlaceholder: "random (any language works)",
  expires: "Expires",
  viewLimit: "View limit",
  password: "Password",
  title: "Title",
  untitled: "Untitled",
  syntax: "Syntax",
  detectAuto: "Detect automatically",
  noteOwner: "Note (only you see it)",
  burnAfterReading: "Burn after reading",
  private: "Private",
  burnsAfterOne: "burns after one view",

  // Item list
  yourDrops: "Your drops",
  filter: "Filter",
  filterAll: "All",
  filterLinks: "Links",
  filterFiles: "Files",
  filterText: "Text",
  filterReceived: "Received",
  search: "Search",
  items: "Items",
  nothingMatches: "Nothing matches this filter.",
  emptyList: "Nothing here yet. Paste a link or drop a file above to create your first one.",
  ofText: (size: string) => `${size} of text`,
  passwordProtected: "Password protected",
  expiresAt: (when: string) => `Expires ${when}`,
  uploading: "uploading",
  views: "Views",
  loadMore: "Load more",

  // Drawer
  shortLink: "Short link",
  download: "Download",
  docPreview: "Document preview",
  openInNewTab: "Open preview in a new tab",
  goesTo: "Goes to",
  file: "File",
  size: "Size",
  viewsOf: (max: number) => ` of ${max}`,
  created: "Created",
  receivedVia: "Received via",
  uploadLink: "upload link",
  visits: "Visits",
  visitsLast30: "visits in the last 30 days",
  dailyVisits: "Daily visits, last 30 days",
  countries: "Countries",
  referrers: "Referrers",
  devices: "Devices",
  edit: "Edit",
  destination: "Destination",
  note: "Note",
  changePassword: "Change password",
  addPassword: "Add a password",
  removePassword: "Remove password",
  privateLong: "Private (only you can open it)",
  saveChanges: "Save changes",
  saving: "Saving…",
  noChanges: "No changes to save",
  changesSaved: "Changes saved",
  delete: "Delete",
  keepIt: "Keep it",
  deleteForGood: "Delete for good",
  deleted: (slug: string) => `Deleted /${slug}`,
  logTitle: "Access log",
  logLede: "Every visit and download, with the visitor's IP address, newest first. Crawlers that were refused are listed too. Entries are kept for 180 days.",
  logSearch: "IP address or link",
  logEmpty: "No visits yet.",
  logNoMatch: "Nothing matches.",
  logVisit: "Visit",
  logDownload: "Download",
  logBlocked: "Bot blocked",
  logVia: (host: string) => `via ${host}`,
  logFilterIp: "Show only this IP address",
  replaceFile: "Replace file",
  replaceConfirm: (from: string, to: string) => `Replace “${from}” with “${to}”?`,
  replaceHint: "The link, password, view count and other settings stay the same. The current file is removed for good.",
  replaceNow: "Replace",
  replacing: (name: string) => `Replacing with “${name}”`,
  replaced: "File replaced",

  // Upload queue
  sent: "Sent",
  failed: "Failed",

  // Keys
  keysLede:
    "API keys let scripts and apps upload without your admin token. Give each device its own key so you can revoke one without touching the rest.",
  createKey: "Create a key",
  name: "Name",
  keyNamePlaceholder: "e.g. Work laptop ShareX",
  access: "Access",
  scopeUpload: "Upload only",
  scopeFull: "Full",
  scopeFullLong: "Full (also list, edit, delete)",
  createKeyBtn: "Create key",
  copyKeyNow: "Copy this key now. It won't be shown again.",
  copyKey: "Copy key",
  yourKeys: "Your keys",
  noKeys: "No keys yet.",
  key: "Key",
  lastUsed: "Last used",
  revoke: "Revoke",
  confirmRevoke: "Revoke?",
  keyRevoked: "Key revoked",
  toolsTitle: "Use it from your tools",
  toolsLede: "Create an upload key above, then plug it into any of these. Upload keys can add things but can't list or delete them.",
  tool: "Tool",
  terminal: "Terminal",
  iosShortcuts: "iOS Shortcuts",
  copyCommands: "Copy commands",
  curlSaveKey: "Save your key once",
  curlUpload: "Upload a file and print its short URL",
  curlShorten: "Shorten a link",
  curlBurn: "Share command output as text that disappears after one view",
  curlFn: "Handy shell function: drop <file>",
  sharexLede: (host: string) =>
    `Download both configs and double-click them to add ${host} as a custom uploader for screenshots, files, text and URL shortening.`,
  sharexFiles: "File uploader (.sxcu)",
  sharexLinks: "URL shortener (.sxcu)",
  sharexNeedKey: "Create a key first. Configs include the key, so they can only be made right after creating it.",
  sc1a: "In Shortcuts, create a shortcut and turn on",
  sc1b: "Show in Share Sheet",
  sc1c: "(accepting Images, Files, URLs and Text).",
  sc2a: "Add",
  sc2b: "Get Contents of URL",
  sc2c: "with URL",
  sc2d: ", method",
  sc3a: "Add a header",
  sc4a: "Set Request Body to",
  sc4b: "File",
  sc4c: "and choose",
  sc4d: "Shortcut Input",
  sc5a: "Add",
  sc5b: "Get Dictionary Value",
  sc5c: "for key",
  sc5d: ", then",
  sc5e: "Copy to Clipboard",

  // Inboxes
  inboxesLede:
    "Send someone an upload link and they can drop files straight into your storage, no account needed. Files they send stay private to you.",
  createInbox: "Create an upload link",
  inboxTitle: "Title they'll see",
  inboxTitlePlaceholder: "e.g. Photos from the wedding",
  inboxMessage: "Message (optional)",
  inboxMessagePlaceholder: "Anything they should know",
  maxFiles: "Max files",
  maxSizeMb: "Max size per file (MB)",
  noExtraLimit: "No extra limit",
  linkStops: "Link stops working after",
  createInboxBtn: "Create upload link",
  inboxCreated: "Upload link created and copied",
  inboxRemoved: "Upload link removed. Files you received are kept.",
  confirmRemove: "Remove?",
  activeInboxes: "Active upload links",
  seeReceived: "See received files",
  noInboxes: "No upload links yet.",
  received: "Received",
  limits: "Limits",
  each: (size: string) => `${size} each`,

  // Public inbox page
  inboxUnavailable: "Upload link unavailable",
  inboxUnavailableHelp: "Ask the person who sent it for a new one.",
  inboxUpTo: (size: string) => `Up to ${size} per file`,
  inboxLeft: (n: number) => `, ${n} ${plural(n, "file", "files")} left`,
  inboxOpenUntil: (when: string) => `, open until ${when}`,
  inboxFull: "This upload link has received all the files it accepts.",
  dropFilesHere: "Drop files here",
  orClickToChoose: "or click to choose them",
  inboxPrivacy: "Files you send here are only visible to the owner of this link.",
  largerThanLimit: (limit: string) => `Larger than the ${limit} limit`,

  // Settings
  settingsLede: "Back up your links and text, or move them to another deployment.",
  backUp: "Back up",
  backUpHelp: "Downloads every link and text paste, with their settings, as one JSON file. Uploaded files stay in R2 and are listed but not included.",
  downloadBackup: "Download backup",
  restore: "Restore",
  restoreHelp: "Imports a backup file. Existing slugs are never overwritten; anything that clashes is skipped and listed below.",
  chooseBackup: "Choose backup file",
  imported: (n: number, skipped: number) =>
    `Imported ${n} ${plural(n, "item", "items")}${skipped ? `, skipped ${skipped}` : ""}.`,
  thisDeployment: "This deployment",
  shortLinks: "Short links",
  filesServedFrom: "Files served from",
  maxFileSize: "Max file size",
  largeUploads: "Large uploads",
  largeUploadsValue: (over: string, part: string) => `Files over ${over} upload in ${part} parts`,
  changeVarsA: "Change these in the Cloudflare dashboard:",
  changeVarsPath: "Worker → Settings → Variables and Secrets",
  changeVarsC: ". They are kept when you update. To sign out every browser, rotate",
  period: ".",

  // Errors (shown instead of the API's English text where we recognise it)
  errNetwork: "Network error. Check your connection and try again.",
  errUploadNetwork: "Network error during upload.",
  errUploadCancelled: "Upload cancelled.",
  errWrongToken: "Wrong admin token.",
  errTooMany: "Too many attempts. Please wait a minute and try again.",
  errSignedOut: "Your session has ended. Reload the page and sign in again.",
  errSlugTaken: (slug: string) => `The slug "${slug}" is already taken.`,
  errReserved: (slug: string) => `"${slug}" is reserved.`,
  errSlugFormat: "Slug must be 1-64 characters: letters in any language, digits, '-' or '_' (not starting with '-' or '_').",
  errOnlyHttp: "Only http and https URLs can be shortened.",
  errInvalidUrl: "That is not a valid URL.",
  errSelfLink: "Links can't point back to this shortener.",
  errFileTooLarge: "File is too large.",
  errInboxGone: "This upload link doesn't exist or has expired.",
  errInboxFull: "This upload link has reached its file limit.",
  errRequestFailed: (status: number) => `Request failed (${status}).`,
  errItemGone: "This item no longer exists. It may have been deleted, expired, or used up its views.",
};

export type Dict = typeof en;

const zhTW: Dict = {
  navDrops: "我的分享",
  navInboxes: "收件連結",
  navLog: "訪問紀錄",
  navKeys: "金鑰與工具",
  navSettings: "設定",
  navMain: "主選單",
  signOut: "登出",
  language: "語言",

  signIn: "登入",
  signingIn: "登入中…",
  loginHelp: "輸入你用這個指令設定的管理員權杖：",
  adminToken: "管理員權杖",

  copy: "複製",
  linkCopied: "已複製連結",
  copyFailed: "複製失敗，請手動選取文字後複製。",
  qrFor: (v) => `${v} 的 QR Code`,
  loading: "載入中…",
  never: "永不",
  unlimited: "不限",
  none: "無",
  dismiss: "關閉",
  close: "關閉",
  cancel: "取消",
  remove: "移除",
  kindLink: "連結",
  kindFile: "檔案",
  kindBundle: "多個檔案",
  fileCount: (n) => `${n} 個檔案`,
  bundleFiles: "檔案",
  errBundleEmpty: "沒有任何檔案上傳完成，所以沒有建立連結。",
  bundleSettingsNote: "密碼、到期時間與觀看次數限制套用在整組檔案。開啟一次連結算一次觀看，下載裡面的檔案不會另外扣次數。",
  kindPaste: "文字",

  exNever: "永不到期",
  ex1h: "1 小時",
  ex1d: "1 天",
  ex7d: "7 天",
  ex30d: "30 天",
  ex1y: "1 年",

  composerLabel: "貼上連結或文字，或拖放檔案",
  composerPlaceholder: "貼上網址就能縮短，輸入或貼上文字就能分享，也可以把檔案直接拖進來。",
  dropToUpload: "放開即可加入",
  stagedLabel: "待上傳的檔案",
  stagedHint: "需要的話先在下方調整選項，再按「上傳」。",
  clearFiles: "清除",
  removeFile: (name) => `移除 ${name}`,
  uploadFiles: (n) => (n === 1 ? "上傳檔案" : `上傳 ${n} 個檔案`),
  typeGroup: "類型",
  modeAuto: "自動",
  modeAutoKind: (k) => `自動：${k === "link" ? "連結" : "文字"}`,
  modeLink: "連結",
  modeText: "文字",
  chooseFiles: "選擇檔案",
  options: "選項",
  optionsOn: "已設定",
  shortenLink: "縮短網址",
  createPaste: "建立文字分享",
  create: "建立",
  creating: "建立中…",
  createdCopied: "建立完成，已複製連結。",
  tooLarge: (name, limit) => `${name} 超過 ${limit} 的上限`,
  customSlug: "自訂短碼",
  slugPlaceholder: "隨機產生（可用中文）",
  expires: "到期時間",
  viewLimit: "觀看次數上限",
  password: "密碼",
  title: "標題",
  untitled: "未命名",
  syntax: "語法",
  detectAuto: "自動偵測",
  noteOwner: "備註（只有你看得到）",
  burnAfterReading: "閱後即焚",
  private: "私人",
  burnsAfterOne: "看過一次就會刪除",

  yourDrops: "我的分享",
  filter: "篩選",
  filterAll: "全部",
  filterLinks: "連結",
  filterFiles: "檔案",
  filterText: "文字",
  filterReceived: "收到的檔案",
  search: "搜尋",
  items: "項目",
  nothingMatches: "沒有符合條件的項目。",
  emptyList: "目前還沒有任何項目。在上方貼上連結或拖入檔案，建立第一個分享吧。",
  ofText: (size) => `${size} 文字`,
  passwordProtected: "有密碼保護",
  expiresAt: (when) => `到期：${when}`,
  uploading: "上傳中",
  views: "觀看次數",
  loadMore: "載入更多",

  shortLink: "短網址",
  download: "下載",
  docPreview: "文件預覽",
  openInNewTab: "在新分頁開啟預覽",
  goesTo: "目標網址",
  file: "檔案",
  size: "大小",
  viewsOf: (max) => ` / ${max}`,
  created: "建立時間",
  receivedVia: "來源",
  uploadLink: "收件連結",
  visits: "造訪統計",
  visitsLast30: "次造訪（最近 30 天）",
  dailyVisits: "最近 30 天每日造訪次數",
  countries: "國家／地區",
  referrers: "來源網站",
  devices: "裝置",
  edit: "編輯",
  destination: "目標網址",
  note: "備註",
  changePassword: "變更密碼",
  addPassword: "加上密碼",
  removePassword: "移除密碼",
  privateLong: "私人（只有你能開啟）",
  saveChanges: "儲存變更",
  saving: "儲存中…",
  noChanges: "沒有要儲存的變更",
  changesSaved: "已儲存變更",
  delete: "刪除",
  keepIt: "保留",
  deleteForGood: "永久刪除",
  deleted: (slug) => `已刪除 /${slug}`,
  logTitle: "訪問紀錄",
  logLede: "每一次訪問與下載都會記下對方的 IP 位址，最新的在最上面；被擋下的爬蟲也會列出來。紀錄保留 180 天。",
  logSearch: "IP 位址或連結",
  logEmpty: "還沒有任何訪問。",
  logNoMatch: "沒有符合的紀錄。",
  logVisit: "訪問",
  logDownload: "下載",
  logBlocked: "已擋下 bot",
  logVia: (host) => `來自 ${host}`,
  logFilterIp: "只看這個 IP 位址",
  replaceFile: "更換檔案",
  replaceConfirm: (from, to) => `要用「${to}」取代「${from}」嗎？`,
  replaceHint: "連結、密碼、觀看次數與其他設定都維持不變；目前的檔案會被永久移除。",
  replaceNow: "更換",
  replacing: (name) => `正在更換為「${name}」`,
  replaced: "檔案已更換",

  sent: "已送出",
  failed: "失敗",

  keysLede: "API 金鑰讓腳本和 App 不必使用管理員權杖就能上傳。每台裝置各用一把金鑰，需要撤銷時就不會影響其他裝置。",
  createKey: "建立金鑰",
  name: "名稱",
  keyNamePlaceholder: "例如：公司筆電 ShareX",
  access: "權限",
  scopeUpload: "僅能上傳",
  scopeFull: "完整",
  scopeFullLong: "完整（可列出、編輯、刪除）",
  createKeyBtn: "建立金鑰",
  copyKeyNow: "請立即複製這把金鑰，之後不會再顯示。",
  copyKey: "複製金鑰",
  yourKeys: "你的金鑰",
  noKeys: "還沒有任何金鑰。",
  key: "金鑰",
  lastUsed: "最後使用",
  revoke: "撤銷",
  confirmRevoke: "確定撤銷？",
  keyRevoked: "已撤銷金鑰",
  toolsTitle: "搭配你的工具使用",
  toolsLede: "先在上方建立一把「僅能上傳」的金鑰，再套用到下列任一工具。上傳金鑰只能新增，無法列出或刪除項目。",
  tool: "工具",
  terminal: "終端機",
  iosShortcuts: "iOS 捷徑",
  copyCommands: "複製指令",
  curlSaveKey: "先儲存金鑰",
  curlUpload: "上傳檔案並印出短網址",
  curlShorten: "縮短網址",
  curlBurn: "把指令輸出分享成文字，看過一次就刪除",
  curlFn: "好用的 shell 函式：drop <檔案>",
  sharexLede: (host) => `下載這兩個設定檔並雙擊開啟，就能把 ${host} 加成 ShareX 的自訂上傳器，用來上傳截圖、檔案、文字和縮短網址。`,
  sharexFiles: "檔案上傳器（.sxcu）",
  sharexLinks: "短網址工具（.sxcu）",
  sharexNeedKey: "請先建立金鑰。設定檔內含金鑰，所以只能在剛建立金鑰時產生。",
  sc1a: "在「捷徑」App 建立新捷徑，並開啟",
  sc1b: "在分享表單中顯示（Show in Share Sheet）",
  sc1c: "（接受影像、檔案、URL 與文字）。",
  sc2a: "加入",
  sc2b: "取得 URL 內容（Get Contents of URL）",
  sc2c: "動作，URL 設為",
  sc2d: "，方法選",
  sc3a: "加入標頭",
  sc4a: "將「要求本文」設為",
  sc4b: "檔案",
  sc4c: "，並選擇",
  sc4d: "捷徑輸入（Shortcut Input）",
  sc5a: "加入",
  sc5b: "取得辭典值（Get Dictionary Value）",
  sc5c: "，鍵為",
  sc5d: "，接著加入",
  sc5e: "拷貝到剪貼板（Copy to Clipboard）",

  inboxesLede: "把收件連結傳給對方，對方不需要帳號就能直接把檔案上傳到你的空間。收到的檔案只有你看得到。",
  createInbox: "建立收件連結",
  inboxTitle: "對方會看到的標題",
  inboxTitlePlaceholder: "例如：婚禮照片",
  inboxMessage: "給對方的訊息（選填）",
  inboxMessagePlaceholder: "需要對方知道的事",
  maxFiles: "檔案數量上限",
  maxSizeMb: "單檔大小上限（MB）",
  noExtraLimit: "不另外限制",
  linkStops: "連結有效期限",
  createInboxBtn: "建立收件連結",
  inboxCreated: "已建立收件連結並複製",
  inboxRemoved: "已移除收件連結，已收到的檔案會保留。",
  confirmRemove: "確定移除？",
  activeInboxes: "有效的收件連結",
  seeReceived: "查看收到的檔案",
  noInboxes: "還沒有任何收件連結。",
  received: "已收到",
  limits: "限制",
  each: (size) => `每個檔案 ${size}`,

  inboxUnavailable: "收件連結無法使用",
  inboxUnavailableHelp: "請向傳連結給你的人索取新的連結。",
  inboxUpTo: (size) => `每個檔案最大 ${size}`,
  inboxLeft: (n) => `，還可以上傳 ${n} 個檔案`,
  inboxOpenUntil: (when) => `，開放到 ${when}`,
  inboxFull: "這個收件連結已收滿可接受的檔案數量。",
  dropFilesHere: "把檔案拖到這裡",
  orClickToChoose: "或點一下選擇檔案",
  inboxPrivacy: "你在這裡上傳的檔案，只有這個連結的擁有者看得到。",
  largerThanLimit: (limit) => `超過 ${limit} 的上限`,

  settingsLede: "備份你的連結與文字，或搬到另一個部署。",
  backUp: "備份",
  backUpHelp: "把所有連結與文字分享（含設定）下載成一個 JSON 檔。上傳的檔案仍存放在 R2，備份中只會列出，不會包含檔案內容。",
  downloadBackup: "下載備份",
  restore: "還原",
  restoreHelp: "匯入備份檔。已存在的短碼不會被覆寫，衝突的項目會略過並列在下方。",
  chooseBackup: "選擇備份檔",
  imported: (n, skipped) => `已匯入 ${n} 個項目${skipped ? `，略過 ${skipped} 個` : ""}。`,
  thisDeployment: "目前部署",
  shortLinks: "短網址網域",
  filesServedFrom: "檔案提供網域",
  maxFileSize: "單檔大小上限",
  largeUploads: "大型檔案上傳",
  largeUploadsValue: (over, part) => `超過 ${over} 的檔案會以每段 ${part} 分段上傳`,
  changeVarsA: "可在 Cloudflare 後台修改這些設定：",
  changeVarsPath: "Worker → Settings → Variables and Secrets",
  changeVarsC: "，更新版本時會保留。若要讓所有瀏覽器登出，請更換",
  period: "。",

  errNetwork: "網路錯誤，請檢查連線後再試一次。",
  errUploadNetwork: "上傳時發生網路錯誤。",
  errUploadCancelled: "已取消上傳。",
  errWrongToken: "管理員權杖錯誤。",
  errTooMany: "嘗試次數太多，請稍候一分鐘再試。",
  errSignedOut: "登入已失效，請重新整理頁面並再次登入。",
  errSlugTaken: (slug) => `短碼「${slug}」已被使用。`,
  errReserved: (slug) => `「${slug}」是保留字，不能使用。`,
  errSlugFormat: "短碼須為 1–64 個字元，可用中文、英文字母、數字、「-」或「_」（不能以「-」或「_」開頭，也不能有空格或標點）。",
  errOnlyHttp: "只能縮短 http 或 https 網址。",
  errInvalidUrl: "這不是有效的網址。",
  errSelfLink: "連結不能指回這個短網址服務本身。",
  errFileTooLarge: "檔案太大。",
  errInboxGone: "這個收件連結不存在或已過期。",
  errInboxFull: "這個收件連結已達檔案數量上限。",
  errRequestFailed: (status) => `請求失敗（${status}）。`,
  errItemGone: "這個項目已經不存在，可能已被刪除、過期，或觀看次數已用完（例如閱後即焚）。",
};

const DICTS: Record<Lang, Dict> = { en, "zh-TW": zhTW };
const STORAGE_KEY = "lang";

function detect(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "en" || saved === "zh-TW") return saved;
  } catch {
    /* storage unavailable */
  }
  for (const l of navigator.languages ?? [navigator.language]) {
    const low = l.toLowerCase();
    if (low.startsWith("zh")) return "zh-TW";
    if (low.startsWith("en")) return "en";
  }
  return "en";
}

let current: Lang = detect();
export let t: Dict = DICTS[current];
const listeners = new Set<() => void>();

function apply() {
  document.documentElement.lang = current;
  // Lets server-rendered pages (password prompt, paste viewer) follow the dashboard's choice.
  document.cookie = `cubby_lang=${current}; path=/; max-age=31536000; samesite=lax; secure`;
}
apply();

export const getLang = () => current;

export function setLang(lang: Lang) {
  current = lang;
  t = DICTS[lang];
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* storage unavailable */
  }
  apply();
  listeners.forEach((fn) => fn());
}

export function onLangChange(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Turn an API error into a message in the current language. The JSON API stays in English
 * (scripts depend on it); known messages are translated here and anything else is shown as-is.
 */
export function localizeError(status: number, message: string): string {
  if (status === 0 && /network/i.test(message)) return message.includes("upload") ? t.errUploadNetwork : t.errNetwork;
  if (status === 0 && /cancel/i.test(message)) return t.errUploadCancelled;
  if (status === 429) return t.errTooMany;
  let m: RegExpMatchArray | null;
  if (/^Wrong admin token/.test(message)) return t.errWrongToken;
  if (status === 401) return t.errSignedOut;
  if ((m = message.match(/^The slug "(.+)" is already taken/))) return t.errSlugTaken(m[1]!);
  if ((m = message.match(/^"(.+)" is reserved/))) return t.errReserved(m[1]!);
  if (/^Slug must be/.test(message)) return t.errSlugFormat;
  if (/^Only http and https/.test(message)) return t.errOnlyHttp;
  if (/is not a valid URL/.test(message)) return t.errInvalidUrl;
  if (/can't point back/.test(message)) return t.errSelfLink;
  if (status === 413) return t.errFileTooLarge;
  if (/upload link doesn't exist/.test(message)) return t.errInboxGone;
  if (status === 404 && /^Item not found/.test(message)) return t.errItemGone;
  if (/reached its file limit/.test(message)) return t.errInboxFull;
  if (/^No files were uploaded to this bundle/.test(message)) return t.errBundleEmpty;
  if ((m = message.match(/^(?:Request|Upload) failed \((\d+)\)/))) return t.errRequestFailed(Number(m[1]));
  return message;
}
