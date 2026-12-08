/* อ่านข้อความจากบิล/ใบกำกับภาษี (PDF หรือรูป) — ทำงานในเครื่อง ไม่ส่งไฟล์ออกไปไหน
   PDF ที่มีตัวอักษร → อ่านด้วย pdf.js · รูปภาพ → OCR ไทย+อังกฤษด้วย tesseract.js
   e-Tax Invoice (PDF/A-3 ที่ฝัง XML) → อ่าน XML ตรง ๆ */
const path = require('path');
const fs = require('fs');
const os = require('os');

const unpacked = p => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
const modDir = name => unpacked(path.dirname(require.resolve(name + '/package.json')));

let pdfjsP = null;
async function pdfjs() {
  if (!pdfjsP) pdfjsP = (async () => {
    const dir = modDir('pdfjs-dist');
    const lib = await import(require('url').pathToFileURL(path.join(dir, 'legacy/build/pdf.mjs')).href);
    lib.GlobalWorkerOptions.workerSrc = require('url').pathToFileURL(path.join(dir, 'legacy/build/pdf.worker.mjs')).href;
    return lib;
  })();
  return pdfjsP;
}

async function readPdf(buf) {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(buf), useSystemFonts: false, isEvalSupported: false, disableFontFace: true }).promise;
  let xml = null;
  try {
    const att = await doc.getAttachments();
    if (att) for (const k of Object.keys(att)) { const a = att[k]; if (/\.xml$/i.test(a.filename || k)) { xml = Buffer.from(a.content).toString('utf8'); break; } }
  } catch (e) {}
  const pages = [];
  for (let i = 1; i <= Math.min(doc.numPages, 5); i++) {
    const pg = await doc.getPage(i); const tc = await pg.getTextContent();
    // จัดเป็นบรรทัดตามตำแหน่ง y
    const rows = new Map();
    tc.items.forEach(it => { if (!it.str) return; const y = Math.round(it.transform[5] / 3) * 3; const r = rows.get(y) || []; r.push({ x: it.transform[4], w: it.width || 0, h: Math.abs(it.transform[0]) || it.height || 10, s: it.str }); rows.set(y, r); });
    // ต่อชิ้นข้อความ: ช่องว่างจริงเฉพาะเมื่อระยะห่างกว้างพอ (pdf ภาษาไทยมักตัดเป็นชิ้นเล็ก ๆ)
    pages.push([...rows.entries()].sort((a, b) => b[0] - a[0]).map(([, r]) => { r.sort((a, b) => a.x - b.x); let out = '', end = null; r.forEach(o => { if (end !== null) { const gap = o.x - end; if (gap > o.h * 0.18 && !/\s$/.test(out) && !/^\s/.test(o.s)) out += ' '; } out += o.s; end = o.x + o.w; }); return out.replace(/\s+/g, ' ').trim(); }).filter(Boolean).join('\n'));
  }
  return { text: pages.join('\n\f\n'), xml, pages: doc.numPages };
}

let workerP = null;
async function ocrWorker() {
  if (!workerP) workerP = (async () => {
    const T = require('tesseract.js');
    const langDir = path.join(os.tmpdir(), 'bizbook-ocr-lang');
    fs.mkdirSync(langDir, { recursive: true });
    for (const l of ['tha', 'eng']) { const src = path.join(modDir('@tesseract.js-data/' + l), '4.0.0_best_int', l + '.traineddata.gz'); const dst = path.join(langDir, l + '.traineddata.gz'); if (!fs.existsSync(dst)) fs.copyFileSync(src, dst); }
    return T.createWorker(['tha', 'eng'], 1, {
      langPath: langDir, cachePath: path.join(os.tmpdir(), 'bizbook-ocr-cache'), gzip: true,
      workerPath: unpacked(require.resolve('tesseract.js/src/worker-script/node/index.js')),
      corePath: modDir('tesseract.js-core'), logger: () => {}
    });
  })();
  return workerP;
}
async function readImage(buf) {
  const w = await ocrWorker();
  const r = await w.recognize(Buffer.from(buf));
  return { text: (r.data.text || '').replace(/[ \t]+/g, ' '), ocr: true, conf: r.data.confidence };
}

async function readBill(b64, name, type) {
  const buf = Buffer.from(b64, 'base64');
  const isPdf = /pdf/i.test(type || '') || /\.pdf$/i.test(name || '') || buf.slice(0, 4).toString() === '%PDF';
  if (isPdf) {
    const r = await readPdf(buf);
    if (r.xml || (r.text && r.text.replace(/\s/g, '').length > 40)) return { ...r, kind: 'pdf' };
    return { ...r, kind: 'pdf-scan' }; // PDF ที่เป็นภาพสแกน — ให้ฝั่งหน้าจอแปลงเป็นรูปแล้วส่ง OCR
  }
  return { ...(await readImage(buf)), kind: 'image' };
}
module.exports = { readBill, readImage };
