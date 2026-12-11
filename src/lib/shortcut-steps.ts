// Steps to build the iPhone "Send to Listflow" shortcut (browser-safe; shown in Settings → Photos).
export const SHORTCUT_STEPS = [
  "Open the Shortcuts app on your iPhone and tap + to make a new shortcut. Name it \"Send to Listflow\".",
  "Add \"Select Photos\" and turn on \"Select Multiple\".",
  "Add \"Repeat with Each\" (item in Photos).",
  "Inside the repeat, add \"Resize Image\" to width 1600, then \"Convert Image\" to JPEG.",
  "Still inside, add \"Get Contents of URL\": URL = the upload link below, Method = POST, Header Authorization = \"Bearer \" + your key, Request Body = File, File = the converted image.",
  "After the repeat, add one more \"Get Contents of URL\": the finish link below, Method = POST, same Authorization header.",
  "Run it after a shoot: pick the photos in shooting order. Drafts show up in Listflow in a few minutes; nothing gets listed until you say so.",
];
