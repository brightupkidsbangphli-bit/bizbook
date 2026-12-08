const { app, BrowserWindow, Menu, shell, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

app.setName('BizBook');
const os = require('os');
function verCmp(a, b) { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); } return 0; }
// ---- ที่เก็บข้อมูล: ค่าเริ่มต้นอยู่ในเครื่อง หรือเลือกโฟลเดอร์ OneDrive เพื่อใช้ร่วมกันหลายเครื่อง ----
const localDir = () => app.getPath('userData');
const cfgFile = () => path.join(localDir(), 'bizbook-config.json');
function readCfg() { try { return JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch (e) { return {}; } }
function writeCfg(c) { fs.mkdirSync(localDir(), { recursive: true }); fs.writeFileSync(cfgFile(), JSON.stringify(c, null, 2), 'utf8'); }
let CFG = null;
// ไฟล์ข้อมูล: ค่าเริ่มต้นอยู่ในเครื่อง หรือไฟล์ที่ผู้ใช้เลือก (Save As / Open) เพื่อใช้ร่วมกันหลายเครื่อง
const dataFile = () => { if (!CFG) CFG = readCfg(); return CFG.dataFile || (CFG.dataDir ? path.join(CFG.dataDir, 'bizbook-data.json') : path.join(localDir(), 'bizbook-data.json')); };
const dataDir = () => path.dirname(dataFile());
const isShared = () => { dataFile(); return !!(CFG.dataFile || CFG.dataDir); };
const attDirFor = f => (CFG && CFG.dataFile && f === CFG.dataFile) ? path.join(path.dirname(f), path.basename(f, path.extname(f)) + ' ไฟล์แนบ') : path.join(path.dirname(f), 'attachments');
const backupDir = () => path.join(localDir(), 'backups'); // สำเนารายวันเก็บในเครื่องเสมอ

// อ่านไฟล์ข้อมูล: ไม่มีไฟล์ = null; อ่านไม่ได้ด้วยเหตุอื่น (สิทธิ์ / OneDrive ยังไม่ดาวน์โหลด) = จำไว้ใน loadErr และห้ามเขียนทับ
let loadErr = null;
function readDisk() {
  try { const s = fs.readFileSync(dataFile(), 'utf8'); loadErr = null; return s; }
  catch (e) { if (e.code === 'ENOENT') { loadErr = null; return null; } loadErr = { code: e.code || 'ERR', message: e.message, file: dataFile() }; return null; }
}
const nCo = s => { try { return Object.keys(JSON.parse(s).companies || {}).length; } catch (e) { return -1; } };
function writeData(s, force) {
  JSON.parse(s); // never write invalid JSON
  // ห้ามเขียนข้อมูลว่างทับไฟล์ที่มีกิจการอยู่ (กันข้อมูลหายจาก OneDrive ส่งไฟล์มาไม่ครบ / อ่านพลาด)
  if (!force && nCo(s) === 0) { const cur = (() => { try { return fs.readFileSync(dataFile(), 'utf8'); } catch (e) { return null; } })(); if (cur && nCo(cur) !== 0) throw new Error('ไม่บันทึกข้อมูลว่างทับไฟล์ที่มีข้อมูลอยู่'); }
  try { const j = JSON.parse(s); const pv = (j._meta && j._meta.ver) || '0'; j._meta = { ver: verCmp(pv, app.getVersion()) > 0 ? pv : app.getVersion(), by: app.getVersion(), host: os.hostname(), at: new Date().toISOString() }; s = JSON.stringify(j); } catch (e) {}
  fs.mkdirSync(dataDir(), { recursive: true });
  const tmp = path.join(dataDir(), '.' + path.basename(dataFile()) + '.' + process.pid + '.tmp');
  fs.writeFileSync(tmp, s, 'utf8');
  fs.renameSync(tmp, dataFile());
  try { lastStat = statKey(); } catch (e) {}
  // one automatic copy per day, keep the latest 30
  fs.mkdirSync(backupDir(), { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  if (nCo(s) > 0) { // สำเนารายวัน: ไม่เก็บข้อมูลว่าง และเก็บสำเนารายชั่วโมงของวันนี้ด้วย (24 ไฟล์ล่าสุด)
    fs.writeFileSync(path.join(backupDir(), `bizbook-${day}.json`), s, 'utf8');
    const hr = new Date(); const tag = day + '-' + String(hr.getHours()).padStart(2, '0');
    const hd = path.join(backupDir(), 'hourly'); fs.mkdirSync(hd, { recursive: true });
    fs.writeFileSync(path.join(hd, `bizbook-${tag}.json`), s, 'utf8');
    const hs = fs.readdirSync(hd).filter(f => f.endsWith('.json')).sort(); while (hs.length > 48) fs.unlinkSync(path.join(hd, hs.shift()));
  }
  const files = fs.readdirSync(backupDir()).filter(f => /^bizbook-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  while (files.length > 30) fs.unlinkSync(path.join(backupDir(), files.shift()));
}

// ---- รวมข้อมูลแบบ 3 ทาง: base = ข้อมูลที่ซิงค์ล่าสุด, mine = เครื่องนี้, theirs = ไฟล์ล่าสุดจากเครื่องอื่น ----
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
function merge3(base, mine, theirs) {
  if (same(mine, theirs)) return mine;
  if (same(mine, base)) return theirs;      // เครื่องนี้ไม่ได้แก้ → ใช้ของใหม่
  if (same(theirs, base)) return mine;      // อีกเครื่องไม่ได้แก้ → ใช้ของเครื่องนี้
  if (isObj(mine) && isObj(theirs)) {       // แก้ทั้งสองฝั่ง → รวมทีละรายการ
    const b = isObj(base) ? base : {}, out = {};
    new Set([...Object.keys(mine), ...Object.keys(theirs)]).forEach(k => {
      const v = merge3(b[k], mine[k], theirs[k]);
      if (v !== undefined) out[k] = v;
    });
    return out;
  }
  return mine === undefined ? theirs : mine; // แก้รายการเดียวกันทั้งคู่ → ยึดเครื่องนี้
}
let baseRaw = null;            // เนื้อหาที่ซิงค์ตรงกับไฟล์ล่าสุด
let lastSync = null;
// sync: บันทึกข้อมูลของเครื่องนี้ ถ้าไฟล์ถูกแก้จากเครื่องอื่นจะรวมข้อมูลให้ก่อน
function sync(local) {
  const disk = readDisk();
  if (loadErr) throw new Error('อ่านไฟล์ข้อมูลไม่ได้ (' + loadErr.code + ') จึงยังไม่บันทึก เพื่อไม่ให้เขียนทับข้อมูลเดิม');
  if (disk == null || disk === baseRaw) {
    if (local != null && local !== disk) writeData(local);
    baseRaw = local != null ? local : disk; lastSync = Date.now();
    return { raw: baseRaw, changed: false };
  }
  let theirs; try { theirs = JSON.parse(disk); } catch (e) { // ไฟล์ยังซิงค์ไม่เสร็จ/เสีย → ไม่แตะ ลองใหม่รอบหน้า
    if (local != null) return { raw: local, changed: false, pending: true };
    return { raw: baseRaw, changed: false, pending: true };
  }
  if (local == null) local = baseRaw;
  let out;
  if (local == null) out = disk;
  else {
    const mine = JSON.parse(local), base = baseRaw ? JSON.parse(baseRaw) : {};
    const m = merge3(base, mine, theirs);
    m.current = mine.current && m.companies && m.companies[mine.current] ? mine.current : (theirs.current || mine.current); // บริษัทที่เปิดอยู่ เป็นของแต่ละเครื่อง
    out = JSON.stringify(m);
  }
  if (out !== disk) writeData(out);
  baseRaw = out; lastSync = Date.now();
  return { raw: out, changed: true };
}
ipcMain.handle('data:info', () => { const d0 = readDisk(); if (d0 != null && nCo(d0) < 0) loadErr = { code: 'BADJSON', message: 'ไฟล์ข้อมูลไม่สมบูรณ์', file: dataFile() }; let size = null, mtime = null; try { const st = fs.statSync(dataFile()); size = st.size; mtime = st.mtime.toISOString(); } catch (e) {} return { file: dataFile(), shared: isShared(), err: loadErr, size, mtime, backups: (() => { try { return fs.readdirSync(backupDir()).filter(f => f.endsWith('.json')).sort().reverse(); } catch (e) { return []; } })() }; });
ipcMain.handle('data:openBackups', () => shell.openPath(backupDir()));
ipcMain.handle('data:readBackup', (e, name) => { try { return fs.readFileSync(path.join(backupDir(), path.basename(name)), 'utf8'); } catch (err) { return null; } });
ipcMain.handle('data:load', () => { const d = readDisk(); if (d != null && nCo(d) < 0) loadErr = { code: 'BADJSON', message: 'ไฟล์ข้อมูลไม่สมบูรณ์ (OneDrive อาจยังซิงค์ไม่เสร็จ)', file: dataFile() }; baseRaw = d; lastSync = Date.now(); try { lastStat = statKey(); } catch (e) {} return d; });
ipcMain.handle('data:save', (e, s) => { const r = sync(s); return r.changed ? { merged: r.raw } : true; });
ipcMain.handle('data:check', (e, s) => { const r = sync(s); return r.changed ? { merged: r.raw } : null; });
ipcMain.on('data:saveSync', (e, s) => { try { sync(s); e.returnValue = true; } catch (err) { e.returnValue = false; } });

// ---- เฝ้าดูไฟล์: เมื่อ OneDrive ดึงข้อมูลใหม่จากเครื่องอื่นมา แจ้งหน้าจอให้อัปเดต ----
let lastStat = null, watchT = null;
function statKey() { const st = fs.statSync(dataFile()); return st.mtimeMs + ':' + st.size; }
function startWatch() {
  clearInterval(watchT);
  watchT = setInterval(() => {
    let k; try { k = statKey(); } catch (e) { return; }
    if (k !== lastStat) { lastStat = k; const d = readDisk(); if (d != null && d !== baseRaw && win) win.webContents.send('data:changed'); }
  }, 3000);
}

// ---- ตั้งค่าที่เก็บข้อมูล ----
function findOneDrive() {
  const out = [], add = p => { try { if (p && fs.statSync(p).isDirectory() && !out.includes(p)) out.push(p); } catch (e) {} };
  ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial'].forEach(k => add(process.env[k]));
  const cs = path.join(os.homedir(), 'Library', 'CloudStorage');
  try { fs.readdirSync(cs).filter(n => /^OneDrive/i.test(n)).forEach(n => add(path.join(cs, n))); } catch (e) {}
  try { fs.readdirSync(os.homedir()).filter(n => /^OneDrive/i.test(n)).forEach(n => add(path.join(os.homedir(), n))); } catch (e) {}
  return out;
}
ipcMain.handle('data:location', () => ({ file: dataFile(), local: !isShared(), onedrive: findOneDrive().length > 0, lastSync }));
function defaultSaveDir() { const od = findOneDrive(); return od[0] || app.getPath('documents'); }
const FILT = [{ name: 'ไฟล์ข้อมูล BizBook', extensions: ['json'] }];
ipcMain.handle('data:pickSaveFile', async (e) => {
  const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), { title: 'บันทึกข้อมูลเป็นไฟล์ที่ใช้ร่วมกัน', buttonLabel: 'บันทึก', defaultPath: path.join(defaultSaveDir(), 'BizBook-ข้อมูลบัญชี.json'), filters: FILT, properties: ['createDirectory', 'showOverwriteConfirmation'] });
  return r.canceled || !r.filePath ? null : r.filePath;
});
ipcMain.handle('data:pickOpenFile', async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: 'เปิดไฟล์ข้อมูล BizBook ที่ใช้ร่วมกัน', buttonLabel: 'เปิด', defaultPath: defaultSaveDir(), filters: FILT, properties: ['openFile'] });
  return r.canceled ? null : r.filePaths[0];
});
function copyDir(a, b) {
  let n = 0;
  try { const list = fs.readdirSync(a); fs.mkdirSync(b, { recursive: true }); list.forEach(f => { const t = path.join(b, f); if (!fs.existsSync(t)) { fs.copyFileSync(path.join(a, f), t); n++; } }); } catch (e) {}
  return n;
}
// เปลี่ยนไฟล์ข้อมูล: file = null คือกลับไปเก็บในเครื่อง; how = 'save' (บันทึกเป็น) หรือ 'open' (เปิดไฟล์); local = ข้อมูลปัจจุบันของหน้าจอ
ipcMain.handle('data:setLocation', async (e, file, local, how) => {
  const target = file ? path.resolve(file) : path.join(localDir(), 'bizbook-data.json');
  if (target === dataFile()) return { ok: true, same: true };
  try { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.accessSync(path.dirname(target), fs.constants.W_OK); } catch (err) { return { error: 'บันทึกไฟล์ในตำแหน่งนี้ไม่ได้' }; }
  let there = null; try { there = fs.readFileSync(target, 'utf8'); if (!JSON.parse(there).companies) there = null; } catch (err) { there = null; }
  if (how === 'open' && !there) return { error: 'ไฟล์นี้ไม่ใช่ไฟล์ข้อมูล BizBook' };
  let mode = 'copy';
  if (there) {
    const hasMine = local && Object.keys((JSON.parse(local).companies) || {}).length;
    if (hasMine) {
      const r = await dialog.showMessageBox(BrowserWindow.fromWebContents(e.sender), {
        type: 'question', title: 'ไฟล์นี้มีข้อมูล BizBook อยู่แล้ว',
        message: 'ไฟล์ "' + path.basename(target) + '" มีข้อมูล BizBook อยู่แล้ว จะใช้อย่างไร?',
        detail: 'ใช้ข้อมูลในไฟล์: เปิดข้อมูลชุดที่อยู่ในไฟล์ (ข้อมูลเดิมของเครื่องนี้ยังมีสำเนาเก็บไว้)\nรวมข้อมูล: นำกิจการและเอกสารของเครื่องนี้ไปรวมกับข้อมูลในไฟล์\nเขียนทับ: แทนที่ข้อมูลในไฟล์ด้วยข้อมูลของเครื่องนี้',
        buttons: ['ใช้ข้อมูลในไฟล์ (แนะนำ)', 'รวมข้อมูล', 'เขียนทับด้วยข้อมูลเครื่องนี้', 'ยกเลิก'], defaultId: 0, cancelId: 3
      });
      if (r.response === 3) return { cancel: true };
      mode = ['use', 'merge', 'copy'][r.response];
    } else mode = 'use';
  }
  const fromAtt = attDirFor(dataFile());
  if (local) try { fs.writeFileSync(path.join(localDir(), 'bizbook-data-before-move.json'), local, 'utf8'); } catch (err) {}
  if (file) { CFG.dataFile = target; } else { delete CFG.dataFile; }
  delete CFG.dataDir; writeCfg(CFG);
  copyDir(fromAtt, attDirFor(dataFile()));
  if (mode === 'copy' && local) writeData(local);
  else if (mode === 'merge') { const m = merge3({}, JSON.parse(local), JSON.parse(there)); m.current = JSON.parse(local).current; writeData(JSON.stringify(m)); }
  baseRaw = readDisk(); lastStat = null;
  return { ok: true, mode };
});

// ---- ค้นหาข้อมูลผู้เสียภาษีจากกรมสรรพากร (บริการ VAT Service สาธารณะ) ----
const https = require('https');
// ใช้ระบบเน็ตของ Chromium (net.fetch): ใช้ใบรับรองและ proxy ของระบบปฏิบัติการ ทำงานได้ทั้ง Windows และ Mac
async function httpText(url, opt) {
  const { net } = require('electron');
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const res = await net.fetch(url, { ...opt, signal: ctl.signal });
    const body = await res.text();
    return { status: res.status, body };
  } catch (e) { throw new Error(e.name === 'AbortError' ? 'หมดเวลาเชื่อมต่อ' : (e.message || String(e))); }
  finally { clearTimeout(t); }
}
async function rdLookup(tin) {
  const body = `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><Service xmlns="https://rdws.rd.go.th/serviceRD3/vatserviceRD3"><username>anonymous</username><password>anonymous</password><TIN>${tin}</TIN><ProvinceCode>0</ProvinceCode><BranchNumber>0</BranchNumber><AmphurCode>0</AmphurCode></Service></soap:Body></soap:Envelope>`;
  const r = await httpText('https://rdws.rd.go.th/serviceRD3/vatserviceRD3.asmx', { method: 'POST', body, headers: { 'Content-Type': 'text/xml; charset=utf-8', 'SOAPAction': '"https://rdws.rd.go.th/serviceRD3/vatserviceRD3/Service"' } });
  if (r.status >= 400) throw new Error('HTTP ' + r.status);
  return r.body;
}
function parseRd(xml) {
  const out = {}; const re = /<(v[A-Za-z]+)>([\s\S]*?)<\/\1>/g; let m;
  const dec = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
  while ((m = re.exec(xml))) {
    const vals = []; const r2 = /<(?:anyType|string)[^>]*>([\s\S]*?)<\/(?:anyType|string)>/g; let k;
    while ((k = r2.exec(m[2]))) vals.push(dec(k[1]));
    out[m[1].toLowerCase()] = vals.length ? vals : [dec(m[2])];
  }
  return out;
}
// ---- ค้นหาจากกรมพัฒนาธุรกิจการค้า (DBD Open API) — มีนิติบุคคลทุกแห่ง รวมที่ไม่ได้จด VAT ----
async function dbdLookup(tin) {
  const r = await httpText('https://openapi.dbd.go.th/api/v1/juristic_person/' + tin, { headers: { Accept: 'application/json' } });
  if (r.status === 403 || r.status === 429) throw new Error('ระบบกรมพัฒนาธุรกิจฯ จำกัดการค้นหา ลองใหม่อีกครั้ง');
  if (r.status >= 400) throw new Error('HTTP ' + r.status);
  try { return JSON.parse(r.body); } catch (e) { throw new Error('ข้อมูลตอบกลับไม่ถูกต้อง'); }
}
function dbdToRd(j) {
  if (!j || !j.status || j.status.code !== '1000' || !Array.isArray(j.data) || !j.data.length) return null;
  const p = j.data[0]['cd:OrganizationJuristicPerson'] || {};
  const a = ((p['cd:OrganizationJuristicAddress'] || {})['cr:AddressType']) || {};
  const t = v => (typeof v === 'string' && v.trim() && v.trim() !== '-') ? v.trim() : '';
  const sub = (o, k) => t((o || {})[k]);
  const strip = (s, re) => s.replace(re, '').trim();
  const name = t(p['cd:OrganizationJuristicNameTH']);
  if (!name) return null;
  const br = t(p['cd:OrganizationJuristicBranchName']);
  return {
    vname: [name], vtitlename: [''], vsurname: [''],
    vbranchnumber: ['0'], vbranchname: [br && br !== 'สำนักงานใหญ่' ? br : ''],
    vbuildingname: [t(a['cd:Building'])], vroomnumber: [t(a['cd:RoomNo'])], vfloornumber: [t(a['cd:Floor'])],
    vvillagename: [t(a['cd:Village'])], vhousenumber: [t(a['cd:AddressNo'])], vmoonumber: [t(a['cd:Moo'])],
    vsoiname: [strip([t(a['cd:Soi']), t(a['cd:Trok']) ? 'ตรอก' + t(a['cd:Trok']) : '', t(a['cd:Yaek']) ? 'แยก' + t(a['cd:Yaek']) : ''].filter(Boolean).join(' '), /^ซอย\s*/)],
    vstreetname: [strip(t(a['cd:Road']), /^ถนน\s*/)],
    vthambol: [strip(sub(a['cd:CitySubDivision'], 'cr:CitySubDivisionTextTH'), /^(แขวง|ตำบล)\s*/)],
    vamphur: [strip(sub(a['cd:City'], 'cr:CityTextTH'), /^(เขต|อำเภอ)\s*/)],
    vprovince: [strip(sub(a['cd:CountrySubDivision'], 'cr:CountrySubDivisionTextTH'), /^จังหวัด\s*/)],
    vpostcode: [''],
    _type: t(p['cd:OrganizationJuristicType']), _status: t(p['cd:OrganizationJuristicStatus'])
  };
}
ipcMain.handle('lookup:tax', async (e, tin) => {
  if (!/^\d{13}$/.test(String(tin))) return { error: 'เลขประจำตัวผู้เสียภาษีต้องมี 13 หลัก' };
  let rdErr = null;
  try { const x = parseRd(await rdLookup(tin)); if ((x.vname || []).some(v => v && v.trim() && v.trim() !== '-')) return { data: x, source: 'rd' }; }
  catch (err) { rdErr = err; }
  // ไม่พบในระบบ VAT ของกรมสรรพากร → ค้นต่อที่กรมพัฒนาธุรกิจการค้า
  try { const d = dbdToRd(await dbdLookup(tin)); if (d) return { data: d, source: 'dbd' }; }
  catch (err) { return { error: 'เชื่อมต่อระบบค้นหาไม่ได้ — กรมพัฒนาธุรกิจฯ: ' + err.message + (rdErr ? ' · กรมสรรพากร: ' + rdErr.message : '') + ' (ตรวจสอบอินเทอร์เน็ต / ไฟร์วอลล์)' }; }
  if (rdErr) return { error: 'เชื่อมต่อกรมสรรพากรไม่ได้ (' + rdErr.message + ')' };
  return { data: {}, source: 'none' };
});

// ---- attachments ----
const attDir = () => attDirFor(dataFile());
const safeName = n => String(n || 'file').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 120);
ipcMain.handle('bill:read', async (e, b64, name, type) => require('./billreader').readBill(b64, name, type));
ipcMain.handle('att:save', (e, name, b64) => { fs.mkdirSync(attDir(), { recursive: true }); const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + '_' + safeName(name); fs.writeFileSync(path.join(attDir(), id), Buffer.from(b64, 'base64')); return id; });
ipcMain.handle('att:open', (e, id) => shell.openPath(path.join(attDir(), path.basename(id))));
ipcMain.handle('att:saveAs', async (e, id, name) => { const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), { defaultPath: path.join(app.getPath('downloads'), safeName(name)) }); if (r.canceled || !r.filePath) return false; fs.copyFileSync(path.join(attDir(), path.basename(id)), r.filePath); return true; });
ipcMain.handle('att:export', (e, ids) => { const o = {}; (ids || []).forEach(id => { try { o[id] = fs.readFileSync(path.join(attDir(), path.basename(id))).toString('base64'); } catch (err) {} }); return o; });
ipcMain.handle('att:import', (e, map) => { fs.mkdirSync(attDir(), { recursive: true }); let n = 0; Object.entries(map || {}).forEach(([id, b64]) => { const f = path.join(attDir(), path.basename(id)); if (!fs.existsSync(f)) { fs.writeFileSync(f, Buffer.from(b64, 'base64')); n++; } }); return n; });
ipcMain.handle('app:version', () => app.getVersion());
// ---- ตรวจหาเวอร์ชันใหม่ในโฟลเดอร์ "BizBook ตัวติดตั้ง" ใน OneDrive ----
function updateDirs() {
  const out = [];
  findOneDrive().forEach(r => { try { fs.readdirSync(r).filter(n => /^BizBook\s*ตัวติดตั้ง$/.test(n.normalize('NFC'))).forEach(n => out.push(path.join(r, n))); } catch (e) {} });
  return out;
}
ipcMain.handle('app:checkUpdate', () => {
  const cur = app.getVersion(); let best = null;
  const want = process.platform === 'win32' ? /^BizBook-Setup-(\d+\.\d+\.\d+)\.exe$/ : (process.arch === 'arm64' ? /^BizBook-(\d+\.\d+\.\d+)-mac-AppleSilicon\.zip$/ : /^BizBook-(\d+\.\d+\.\d+)-mac-Intel\.zip$/);
  for (const d of updateDirs()) { let names = []; try { names = fs.readdirSync(d); } catch (e) {}
    for (const n of names) { const mm = n.match(want); if (mm && verCmp(mm[1], cur) > 0 && (!best || verCmp(mm[1], best.ver) > 0)) best = { ver: mm[1], file: path.join(d, n) }; } }
  return { cur, latest: best };
});
ipcMain.handle('app:installUpdate', (e, file) => {
  if (!file || !fs.existsSync(file)) return false;
  if (process.platform === 'win32') { shell.openPath(file); setTimeout(() => app.quit(), 1500); }
  else shell.showItemInFolder(file);
  return true;
});
ipcMain.handle('data:openFolder', () => { if (isShared()) shell.showItemInFolder(dataFile()); else shell.openPath(dataDir()); });
// ---- ส่งออกรายงานเป็น Excel (.xlsx) ----
// sheets: [{name, title:[บรรทัดหัวรายงาน], cols:[{h, w, t:'n'|'d'|'s'}], rows:[[..] | {b:true, v:[..]}]}]
async function buildXlsx(sheets, file) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook(); wb.creator = 'BizBook'; wb.created = new Date();
  for (const s of sheets) {
    const ws = wb.addWorksheet(String(s.name).replace(/[\\/*?:\[\]]/g, ' ').slice(0, 31));
    (s.title || []).forEach((t, i) => { const r = ws.addRow([t]); r.font = { bold: true, size: i === 0 ? 13 : 11 }; });
    if ((s.title || []).length) ws.addRow([]);
    const hr = ws.addRow(s.cols.map(c => c.h));
    hr.eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } }; c.alignment = { vertical: 'middle', wrapText: true }; });
    ws.views = [{ state: 'frozen', ySplit: hr.number }];
    for (const row of s.rows) {
      const bold = !Array.isArray(row); const v = bold ? row.v : row;
      const r = ws.addRow(s.cols.map((c, i) => {
        const x = v[i];
        if (x === '' || x == null) return null;
        if (c.t === 'd' && /^\d{4}-\d{2}-\d{2}$/.test(x)) { const [y, mo, d] = x.split('-').map(Number); return new Date(Date.UTC(y, mo - 1, d)); }
        return x;
      }));
      if (bold) { r.font = { bold: true }; r.eachCell({ includeEmpty: true }, c => { c.border = { top: { style: 'thin' } }; }); }
    }
    s.cols.forEach((c, i) => { const col = ws.getColumn(i + 1); col.width = c.w || 14; if (c.t === 'n') { col.numFmt = '#,##0.00;[Red]-#,##0.00'; col.alignment = { horizontal: 'right' }; } if (c.t === 'd') col.numFmt = 'dd/mm/yyyy'; });
    hr.eachCell(c => { c.alignment = { vertical: 'middle', wrapText: true }; });
  }
  await wb.xlsx.writeFile(file);
}
// ---- บันทึกเอกสารเป็น PDF (A4) ----
ipcMain.handle('pdf:save', async (e, name) => {
  const w = BrowserWindow.fromWebContents(e.sender); if (!CFG) CFG = readCfg();
  let dir = CFG.pdfDir; try { if (!dir || !fs.statSync(dir).isDirectory()) dir = app.getPath('documents'); } catch (err) { dir = app.getPath('documents'); }
  const r = await dialog.showSaveDialog(w, { title: 'บันทึกเป็น PDF', defaultPath: path.join(dir, safeName(name)), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (r.canceled || !r.filePath) return false;
  try {
    const buf = await e.sender.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true, margins: { marginType: 'none' } });
    fs.writeFileSync(r.filePath, buf);
  } catch (err) { return { error: err.message }; }
  CFG.pdfDir = path.dirname(r.filePath); try { writeCfg(CFG); } catch (err) {}
  shell.showItemInFolder(r.filePath);
  return { file: r.filePath };
});
ipcMain.handle('xlsx:save', async (e, name, sheets) => {
  const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), { defaultPath: path.join(app.getPath('documents'), safeName(name)), filters: [{ name: 'Excel', extensions: ['xlsx'] }] });
  if (r.canceled || !r.filePath) return false;
  try { await buildXlsx(sheets, r.filePath); } catch (err) { return { error: err.message }; }
  shell.showItemInFolder(r.filePath);
  return true;
});
ipcMain.handle('file:save', async (e, name, data) => {
  const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), { defaultPath: path.join(app.getPath('documents'), name) });
  if (r.canceled || !r.filePath) return false;
  fs.writeFileSync(r.filePath, data, 'utf8');
  return true;
});

if (!app.requestSingleInstanceLock()) app.quit();

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 840, minWidth: 900, minHeight: 600,
    title: 'BizBook บัญชีกิจการ',
    backgroundColor: '#F7F8FB',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  startWatch();
  win.on('focus', () => { try { const k = statKey(); if (k !== lastStat) { lastStat = k; const d = readDisk(); if (d != null && d !== baseRaw) win.webContents.send('data:changed'); } } catch (e) {} });
  // open external links in the default browser
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

const isMac = process.platform === 'darwin';
const template = [
  ...(isMac ? [{ label: app.name, submenu: [{ role: 'about', label: 'เกี่ยวกับโปรแกรม' }, { type: 'separator' }, { role: 'hide', label: 'ซ่อน' }, { role: 'quit', label: 'ออกจากโปรแกรม' }] }] : []),
  { label: 'แก้ไข', submenu: [{ role: 'undo', label: 'เลิกทำ' }, { role: 'redo', label: 'ทำซ้ำ' }, { type: 'separator' }, { role: 'cut', label: 'ตัด' }, { role: 'copy', label: 'คัดลอก' }, { role: 'paste', label: 'วาง' }, { role: 'selectAll', label: 'เลือกทั้งหมด' }] },
  { label: 'มุมมอง', submenu: [{ role: 'reload', label: 'โหลดใหม่' }, { type: 'separator' }, { role: 'zoomIn', label: 'ขยาย' }, { role: 'zoomOut', label: 'ย่อ' }, { role: 'resetZoom', label: 'ขนาดปกติ' }, { type: 'separator' }, { role: 'togglefullscreen', label: 'เต็มจอ' }] },
  ...(isMac ? [] : [{ label: 'ไฟล์', submenu: [{ role: 'quit', label: 'ออกจากโปรแกรม' }] }])
];

app.whenReady().then(() => {
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (!isMac) app.quit(); });
