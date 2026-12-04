/* BizBook มือถือ — เก็บข้อมูลในไฟล์เดียวกับโปรแกรมบนคอม ผ่าน Google Drive
   ข้อมูลบนเครื่องเก็บสำเนาไว้ใน IndexedDB เสมอ (ปิดแอป/หมดเวลาเข้าสู่ระบบ ข้อมูลไม่หาย) */
(function(){
const SCOPE='https://www.googleapis.com/auth/drive';
const LS={get:k=>{try{return localStorage.getItem('bbm_'+k)}catch(e){return null}},set:(k,v)=>{try{v==null?localStorage.removeItem('bbm_'+k):localStorage.setItem('bbm_'+k,v)}catch(e){}}};
/* ---- IndexedDB ---- */
let dbp;function idb(){return dbp||(dbp=new Promise((ok,no)=>{const r=indexedDB.open('bizbook-m',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)}))}
async function iget(k){const d=await idb();return new Promise(ok=>{const q=d.transaction('kv').objectStore('kv').get(k);q.onsuccess=()=>ok(q.result==null?null:q.result);q.onerror=()=>ok(null)})}
async function iset(k,v){const d=await idb();return new Promise(ok=>{const t=d.transaction('kv','readwrite');v==null?t.objectStore('kv').delete(k):t.objectStore('kv').put(v,k);t.oncomplete=()=>ok();t.onerror=()=>ok()})}
/* ---- merge 3 ทาง (เหมือนโปรแกรมบนคอม) ---- */
const same=(a,b)=>a===b||JSON.stringify(a)===JSON.stringify(b),isObj=v=>v&&typeof v==='object'&&!Array.isArray(v);
function merge3(base,mine,theirs){if(same(mine,theirs))return mine;if(same(mine,base))return theirs;if(same(theirs,base))return mine;
  if(isObj(mine)&&isObj(theirs)){const b=isObj(base)?base:{},out={};new Set([...Object.keys(mine),...Object.keys(theirs)]).forEach(k=>{const v=merge3(b[k],mine[k],theirs[k]);if(v!==undefined)out[k]=v});return out}
  return mine===undefined?theirs:mine}
const nCo=s=>{try{return Object.keys(JSON.parse(s).companies||{}).length}catch(e){return -1}};
/* ---- เข้าสู่ระบบ Google แบบแอป Android (เลือกบัญชีจากเครื่อง) ---- */
const WEB_CID='850611294724-7nd6b50dd85tuut6f6g1et6krl27126m.apps.googleusercontent.com';
const Cap=window.Capacitor;const SL=Cap&&Cap.registerPlugin?Cap.registerPlugin('SocialLogin'):null;
let slInit=null,signing=null,authErr=null;
async function signIn(){if(signing)return signing;signing=(async()=>{
  if(!SL)throw new Error('ใช้ได้เฉพาะในแอป Android');
  if(!slInit)slInit=SL.initialize({google:{webClientId:WEB_CID,mode:'online'}});await slInit;
  const r=await SL.login({provider:'google',options:{scopes:[SCOPE]}});const res=r&&r.result||{};
  const t=res.accessToken&&res.accessToken.token;if(!t)throw new Error('Google ไม่ได้ให้สิทธิ์เข้าถึง Google Drive');
  LS.set('tok',t);LS.set('exp',String(Date.now()+50*60*1000));const em=res.profile&&res.profile.email;if(em)LS.set('hint',em);authErr=null;return true})();
  try{return await signing}finally{signing=null}}
const tokOk=()=>LS.get('tok')&&+LS.get('exp')>Date.now();
class AuthNeeded extends Error{}
async function api(url,opt={}){if(!tokOk())throw new AuthNeeded('หมดเวลาเข้าสู่ระบบ');
  const r=await fetch(url,{...opt,headers:{...(opt.headers||{}),Authorization:'Bearer '+LS.get('tok')}});
  if(r.status===401){LS.set('tok',null);throw new AuthNeeded('หมดเวลาเข้าสู่ระบบ')}
  if(!r.ok){let m='';try{m=(await r.json()).error.message}catch(e){}throw new Error('Google Drive ตอบกลับผิดพลาด ('+r.status+') '+m)}
  return r}
const DRV='https://www.googleapis.com/drive/v3/files';
const meta=fid=>api(`${DRV}/${fid}?fields=id,name,version,modifiedTime&supportsAllDrives=true`).then(r=>r.json());
const getText=fid=>api(`${DRV}/${fid}?alt=media&supportsAllDrives=true`,{cache:'no-store'}).then(r=>r.text());
async function upload(fid,s){const r=await api(`https://www.googleapis.com/upload/drive/v3/files/${fid}?uploadType=media&fields=version&supportsAllDrives=true`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:s});return (await r.json()).version}
/* ---- สถานะซิงค์ ---- */
let baseRaw=null,baseVer=null,remoteRaw=null,busy=Promise.resolve(),lastErr=null;
function stamp(s){try{const j=JSON.parse(s);const pv=(j._meta&&j._meta.ver)||'0';j._meta={ver:pv,by:'mobile',host:(navigator.userAgent.match(/iPhone|iPad|Android/)||['มือถือ'])[0],at:new Date().toISOString()};return JSON.stringify(j)}catch(e){return s}}
function setDot(st){const d=document.getElementById('gdot');if(d){d.dataset.st=st;d.title={ok:'ซิงค์กับ Google Drive แล้ว',busy:'กำลังซิงค์…',off:'ยังไม่ได้ซิงค์ — ข้อมูลเก็บไว้ในเครื่องก่อน'}[st]||''}}
async function syncCore(local){const fid=LS.get('fid');setDot('busy');
  try{const m=await meta(fid);let out=local!=null?local:baseRaw,changed=false,needUp;
    if(m.version===baseVer&&baseRaw!=null){needUp=out!==baseRaw}
    else{const remote=await getText(fid);
      if(remoteRaw!=null&&remote===remoteRaw){needUp=out!==baseRaw}
      else{let theirs;try{theirs=JSON.parse(remote)}catch(e){setDot('off');return null}/* ไฟล์ยังซิงค์ไม่ครบ ลองใหม่รอบหน้า */
        if(local==null){out=remote;changed=true}
        else{const mine=JSON.parse(local),base=JSON.parse(baseRaw||'{}');const mg=merge3(base,mine,theirs);
          mg.current=mine.current&&mg.companies&&mg.companies[mine.current]?mine.current:(theirs.current||mine.current);out=JSON.stringify(mg);changed=out!==local}
        remoteRaw=remote;baseVer=m.version;needUp=out!==remote&&!same(JSON.parse(out),theirs)}}
    if(needUp){if(nCo(out)===0&&nCo(remoteRaw||baseRaw)>0)throw new Error('ไม่บันทึกข้อมูลว่างทับไฟล์ที่มีข้อมูลอยู่');const st=stamp(out);baseVer=await upload(fid,st);remoteRaw=st}
    baseRaw=out;await iset('base',out);await iset('local',out);lastErr=null;setDot('ok');return {raw:out,changed}}
  catch(e){setDot('off');if(e instanceof AuthNeeded){reauth();return null}lastErr=e;throw e}}
function sync(local){const p=busy.then(()=>syncCore(local));busy=p.catch(()=>{});return p}
let reauthT=null;function reauth(){if(reauthT)return;reauthT=setTimeout(async()=>{reauthT=null;if(document.visibilityState!=='visible'||!LS.get('fid'))return;try{await signIn();window.__bbOffline=false;window.syncNow&&syncNow()}catch(e){setDot('off')}},400)}
/* ---- หน้าตั้งค่าครั้งแรก ---- */
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function gate(html){let g=document.getElementById('gsetup');if(!g){g=document.createElement('div');g.id='gsetup';document.body.appendChild(g)}g.innerHTML=`<div class="gbox"><div class="glogo">B</div><h2>BizBook มือถือ</h2>${html}</div>`;g.style.display='flex';return g}
const gateClose=()=>{const g=document.getElementById('gsetup');if(g)g.style.display='none'};
function askLogin(msg){gate(`<p>เข้าสู่ระบบบัญชี Google ที่เก็บไฟล์ข้อมูล BizBook</p>${msg?`<p class="gerr">${esc(msg)}</p>`:''}<button class="btn pri" id="g_go">เข้าสู่ระบบ Google</button>`);
  document.getElementById('g_go').onclick=async()=>{const b=document.getElementById('g_go');b.disabled=true;b.textContent='กำลังเข้าสู่ระบบ…';try{await signIn();__go()}catch(e){askLogin('เข้าสู่ระบบไม่สำเร็จ: '+(e&&e.message||e))}}}
async function pickFile(done){gate(`<p>กำลังค้นหาไฟล์ข้อมูลใน Google Drive…</p>`);let fs=[];
  try{const q=encodeURIComponent("trashed=false and (mimeType='application/json' or name contains '.json')");
    const r=await api(`${DRV}?q=${q}&orderBy=modifiedTime desc&pageSize=50&fields=files(id,name,modifiedTime,size)&includeItemsFromAllDrives=true&supportsAllDrives=true`).then(r=>r.json());
    fs=(r.files||[]).filter(f=>!/backup|hourly|bizbook-\d{4}-/i.test(f.name)||/BizBook-/i.test(f.name))}
  catch(e){if(e instanceof AuthNeeded)return askLogin();return gate(`<p class="gerr">${esc(e.message)}</p><button class="btn pri" onclick="location.reload()">ลองใหม่</button>`)}
  const fmt=t=>new Date(t).toLocaleString('th-TH',{dateStyle:'medium',timeStyle:'short'});
  gate(`<p>เลือกไฟล์ข้อมูลที่ใช้ร่วมกับโปรแกรมบนคอม</p><div class="glist">${fs.length?fs.map(f=>`<button class="gfile" data-id="${esc(f.id)}" data-n="${esc(f.name)}"><b>${esc(f.name)}</b><small>แก้ไขล่าสุด ${fmt(f.modifiedTime)} · ${Math.max(1,Math.round((+f.size||0)/1024))} KB</small></button>`).join(''):'<p class="gerr">ไม่พบไฟล์ .json ใน Google Drive<br>ให้ย้ายไฟล์ข้อมูลไป Google Drive จากโปรแกรมบนคอมก่อน</p>'}</div>
    <button class="btn" onclick="location.reload()">ค้นหาใหม่</button>`);
  document.querySelectorAll('.gfile').forEach(b=>b.onclick=()=>{LS.set('fid',b.dataset.id);LS.set('fname',b.dataset.n);baseRaw=null;baseVer=null;iset('base',null).then(()=>iset('local',null)).then(done)})}
async function hint(){try{const r=await api('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)').then(r=>r.json());const e=r.user&&r.user.emailAddress;if(e)LS.set('hint',e)}catch(e){}}
/* ---- โหลดครั้งแรก ---- */
let __go=()=>{};
function load(){return new Promise(resolve=>{
  const go=__go=async()=>{
    if(!tokOk()){const local=await iget('local');
      if(LS.get('hint')){try{await signIn()}catch(e){authErr=e&&e.message||String(e)}}
      if(!tokOk()){if(local&&LS.get('fid')){window.__bbOffline=true;setTimeout(()=>setDot('off'),500);return resolve(local)}return askLogin(authErr)}}
    if(!LS.get('fid'))return pickFile(go);
    gate(`<p>กำลังเปิดข้อมูลจาก Google Drive…</p>`);
    const local=await iget('local'),base=await iget('base');
    baseRaw=base;baseVer=null;
    try{const r=await sync(local&&local!==base?local:null);gateClose();resolve(r?r.raw:local)}
    catch(e){gateClose();if(local){window.__bbOffline=true;resolve(local);setTimeout(()=>window.toast&&toast('ซิงค์ไม่สำเร็จ ใช้ข้อมูลในเครื่องไปก่อน: '+e.message),800)}
      else{gate(`<p class="gerr">${esc(e.message)}</p><button class="btn pri" onclick="location.reload()">ลองใหม่</button><button class="btn" id="g_pick" style="margin-top:8px">เลือกไฟล์อื่น</button>`);document.getElementById('g_pick').onclick=()=>{LS.set('fid',null);location.reload()}}}};
  go()})}
/* ---- ส่งไฟล์ออก (Excel / สำรองข้อมูล) — ใช้เมนูแชร์ของมือถือ ---- */
const FS=Cap&&Cap.registerPlugin?Cap.registerPlugin('Filesystem'):null,SH=Cap&&Cap.registerPlugin?Cap.registerPlugin('Share'):null;
const b64=buf=>{let s='';const u=new Uint8Array(buf);for(let i=0;i<u.length;i+=0x8000)s+=String.fromCharCode.apply(null,u.subarray(i,i+0x8000));return btoa(s)};
async function shareOrDownload(name,blob){name=name.replace(/[\\/:*?"<>|]+/g,' ');
  if(FS&&SH){const w=await FS.writeFile({path:name,data:b64(await blob.arrayBuffer()),directory:'CACHE'});try{await SH.share({title:name,files:[w.uri],dialogTitle:'ส่ง/บันทึกไฟล์'})}catch(e){if(!/cancel/i.test(e&&e.message||''))throw e}return true}
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();a.remove();return true}
async function saveXlsx(name,sheets){const wb=new ExcelJS.Workbook();wb.creator='BizBook';wb.created=new Date();
  for(const s of sheets){const ws=wb.addWorksheet(String(s.name).replace(/[\\/*?:\[\]]/g,' ').slice(0,31));
    (s.title||[]).forEach((t,i)=>{const r=ws.addRow([t]);r.font={bold:true,size:i===0?13:11}});if((s.title||[]).length)ws.addRow([]);
    const hr=ws.addRow(s.cols.map(c=>c.h));hr.eachCell(c=>{c.font={bold:true,color:{argb:'FFFFFFFF'}};c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF2563EB'}};c.alignment={vertical:'middle',wrapText:true}});
    ws.views=[{state:'frozen',ySplit:hr.number}];
    for(const row of s.rows){const bold=!Array.isArray(row),v=bold?row.v:row;
      const r=ws.addRow(s.cols.map((c,i)=>{const x=v[i];if(x===''||x==null)return null;if(c.t==='d'&&/^\d{4}-\d{2}-\d{2}$/.test(x)){const [y,mo,d]=x.split('-').map(Number);return new Date(Date.UTC(y,mo-1,d))}return x}));
      if(bold){r.font={bold:true};r.eachCell({includeEmpty:true},c=>{c.border={top:{style:'thin'}}})}}
    s.cols.forEach((c,i)=>{const col=ws.getColumn(i+1);col.width=c.w||14;if(c.t==='n'){col.numFmt='#,##0.00;[Red]-#,##0.00';col.alignment={horizontal:'right'}}if(c.t==='d')col.numFmt='dd/mm/yyyy'})}
  const buf=await wb.xlsx.writeBuffer();return shareOrDownload(name.replace(/[\\/:*?"<>|]+/g,' '),new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}))}
/* ---- bridge ที่โปรแกรมหลักใช้ ---- */
window.bridge={
  load,
  save:async s=>{await iset('local',s);if(window.__bbOffline&&!tokOk()){setDot('off');reauth();return true}const r=await sync(s);return r&&r.changed?{merged:r.raw}:true},
  saveSync:s=>{iset('local',s)},
  check:async s=>{if(s)await iset('local',s);if(!tokOk()){setDot('off');return null}const r=await sync(s);return r&&r.changed?{merged:r.raw}:null},
  onChanged:fn=>{setInterval(()=>{if(document.visibilityState==='visible'&&tokOk())fn()},25000);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){if(!tokOk()&&LS.get('fid'))reauth();else fn()}})},
  saveFile:(name,data)=>shareOrDownload(name,new Blob([data],{type:'application/json'})),
  saveXlsx,
  version:async()=>window.BB_MOBILE_VER||'มือถือ'
};
window.gdrive={signIn,pickFile:()=>{LS.set('fid',null);location.reload()},signOut:async()=>{LS.set('tok',null);LS.set('hint',null);try{SL&&await SL.logout({provider:'google'})}catch(e){}location.reload()},file:()=>LS.get('fname'),status:()=>lastErr?lastErr.message:null,syncNow:()=>window.syncNow&&syncNow()};
})();

