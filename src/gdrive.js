/* BizBook มือถือ — เก็บข้อมูลในไฟล์เดียวกับโปรแกรมบนคอม ผ่าน Google Drive
   ข้อมูลบนเครื่องเก็บสำเนาไว้ใน IndexedDB เสมอ (ปิดแอป/หมดเวลาเข้าสู่ระบบ ข้อมูลไม่หาย) */
(function(){
const SCOPE='https://www.googleapis.com/auth/drive';
const LS={get:k=>{try{return localStorage.getItem('bbm_'+k)}catch(e){return null}},set:(k,v)=>{try{v==null?localStorage.removeItem('bbm_'+k):localStorage.setItem('bbm_'+k,v)}catch(e){}}};
if(!LS.get('cid'))LS.set('cid','850611294724-7nd6b50dd85tuut6f6g1et6krl27126m.apps.googleusercontent.com');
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
/* ---- เข้าสู่ระบบ Google (redirect เหมาะกับแอปบนหน้าจอโฮมของมือถือ) ---- */
const here=()=>location.origin+location.pathname;
function authUrl(silent){const st=Math.random().toString(36).slice(2);LS.set('state',st);
  const p=new URLSearchParams({client_id:LS.get('cid'),redirect_uri:here(),response_type:'token',scope:SCOPE,include_granted_scopes:'true',state:st,prompt:silent?'none':'select_account'});
  const h=LS.get('hint');if(h)p.set('login_hint',h);return 'https://accounts.google.com/o/oauth2/v2/auth?'+p}
function signIn(silent){location.href=authUrl(silent)}
let authErr=null;
(function readHash(){if(!/access_token=|error=/.test(location.hash))return;const p=new URLSearchParams(location.hash.slice(1));history.replaceState(null,'',here());
  if(p.get('state')!==LS.get('state')){authErr='การเข้าสู่ระบบไม่ถูกต้อง ลองใหม่อีกครั้ง';return}
  if(p.get('error')){authErr=p.get('error')==='interaction_required'||p.get('error')==='login_required'?null:'เข้าสู่ระบบไม่สำเร็จ ('+p.get('error')+')';LS.set('tok',null);return}
  LS.set('tok',p.get('access_token'));LS.set('exp',String(Date.now()+(+p.get('expires_in')||3600)*1000-60000))})();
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
let reauthT=null;function reauth(){if(reauthT)return;reauthT=setTimeout(()=>{if(document.visibilityState==='visible'&&LS.get('cid')&&LS.get('fid'))signIn(true)},400)}
/* ---- หน้าตั้งค่าครั้งแรก ---- */
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function gate(html){let g=document.getElementById('gsetup');if(!g){g=document.createElement('div');g.id='gsetup';document.body.appendChild(g)}g.innerHTML=`<div class="gbox"><div class="glogo">B</div><h2>BizBook มือถือ</h2>${html}</div>`;g.style.display='flex';return g}
const gateClose=()=>{const g=document.getElementById('gsetup');if(g)g.style.display='none'};
function askCid(msg){gate(`<p>ใส่ <b>Client ID</b> ที่ได้จาก Google Cloud Console (ลงท้ายด้วย .apps.googleusercontent.com)</p>${msg?`<p class="gerr">${esc(msg)}</p>`:''}
  <input id="g_cid" placeholder="xxxx.apps.googleusercontent.com" value="${esc(LS.get('cid')||'')}" autocapitalize="off" autocorrect="off" spellcheck="false">
  <button class="btn pri" id="g_go">เข้าสู่ระบบ Google</button>
  <p class="gnote">ที่อยู่ของแอปนี้ (ใส่ในช่อง Authorized JavaScript origins และ Authorized redirect URIs):<br><code>${esc(location.origin)}</code><br><code>${esc(here())}</code></p>`);
  document.getElementById('g_go').onclick=()=>{const v=document.getElementById('g_cid').value.trim();if(!/\.apps\.googleusercontent\.com$/.test(v))return askCid('Client ID ไม่ถูกต้อง');LS.set('cid',v);signIn(false)}}
function askLogin(msg){gate(`<p>เข้าสู่ระบบบัญชี Google ที่เก็บไฟล์ข้อมูล BizBook</p>${msg?`<p class="gerr">${esc(msg)}</p>`:''}<button class="btn pri" id="g_go">เข้าสู่ระบบ Google</button><button class="btn" id="g_cid2" style="margin-top:8px">เปลี่ยน Client ID</button>`);
  document.getElementById('g_go').onclick=()=>signIn(false);document.getElementById('g_cid2').onclick=()=>askCid()}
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
function load(){return new Promise(resolve=>{
  const go=async()=>{
    if(!LS.get('cid'))return askCid();
    if(!tokOk()){const local=await iget('local');if(local&&LS.get('fid')&&!authErr&&!LS.get('silentTried')){LS.set('silentTried','1');return signIn(true)}
      LS.set('silentTried',null);
      if(local&&LS.get('fid')){/* ใช้ข้อมูลในเครื่องไปก่อน แล้วค่อยเข้าสู่ระบบ */window.__bbOffline=true;setTimeout(()=>setDot('off'),500);return resolve(local)}
      return askLogin(authErr)}
    LS.set('silentTried',null);if(!LS.get('hint'))hint();
    if(!LS.get('fid'))return pickFile(go);
    gate(`<p>กำลังเปิดข้อมูลจาก Google Drive…</p>`);
    const local=await iget('local'),base=await iget('base');
    baseRaw=base;baseVer=null;
    try{const r=await sync(local&&local!==base?local:null);gateClose();resolve(r?r.raw:local)}
    catch(e){gateClose();if(local){window.__bbOffline=true;resolve(local);setTimeout(()=>window.toast&&toast('ซิงค์ไม่สำเร็จ ใช้ข้อมูลในเครื่องไปก่อน: '+e.message),800)}
      else gate(`<p class="gerr">${esc(e.message)}</p><button class="btn pri" onclick="location.reload()">ลองใหม่</button><button class="btn" id="g_pick" style="margin-top:8px">เลือกไฟล์อื่น</button>`),document.getElementById('g_pick').onclick=()=>{LS.set('fid',null);location.reload()}}};
  go()})}
/* ---- ส่งไฟล์ออก (Excel / สำรองข้อมูล) — ใช้เมนูแชร์ของมือถือ ---- */
async function shareOrDownload(name,blob){const f=new File([blob],name,{type:blob.type});
  if(navigator.canShare&&navigator.canShare({files:[f]})){try{await navigator.share({files:[f],title:name});return true}catch(e){if(e.name==='AbortError')return false}}
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000);return true}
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
window.gdrive={signIn,pickFile:()=>{LS.set('fid',null);location.reload()},signOut:()=>{LS.set('tok',null);LS.set('hint',null);location.reload()},file:()=>LS.get('fname'),status:()=>lastErr?lastErr.message:null,syncNow:()=>window.syncNow&&syncNow()};
})();

