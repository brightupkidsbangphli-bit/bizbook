/* BizBook มือถือ — เมนูแบบลิ้นชัก, สถานะ Google Drive, ย่อเอกสารให้พอดีจอ */
(function(){
const mob=()=>matchMedia('(max-width:820px)').matches;
const top=document.querySelector('.top');
const b=document.createElement('button');b.id='mnav';b.type='button';b.setAttribute('aria-label','เมนู');b.textContent='☰';top.insertBefore(b,top.firstChild);
const mask=document.createElement('div');mask.id='navmask';document.body.appendChild(mask);
const close=()=>document.body.classList.remove('navopen');
b.onclick=()=>document.body.classList.toggle('navopen');mask.onclick=close;
document.getElementById('side').addEventListener('click',e=>{if(e.target.closest('a'))setTimeout(close,60)});
/* สถานะไฟล์ Google Drive ท้ายเมนู */
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const dn=window.drawNav;window.drawNav=function(){dn.apply(this,arguments);const s=document.getElementById('side');if(!s||s.querySelector('.gdrv'))return;
  const d=document.createElement('div');d.className='gdrv';
  d.innerHTML=`<div class="gf"><span id="gdot" data-st="${window.__bbOffline?'off':'ok'}"></span><span>☁ ${esc(gdrive.file()||'Google Drive')}</span></div><div class="gb"><button class="btn sm" onclick="gdrive.syncNow();toast('กำลังซิงค์…')">⟳ ซิงค์</button><button class="btn sm" onclick="askConfirm('เปลี่ยนไฟล์ข้อมูล','จะกลับไปหน้าเลือกไฟล์ใน Google Drive','เลือกไฟล์',()=>gdrive.pickFile())">เปลี่ยนไฟล์</button><button class="btn sm" onclick="askConfirm('ออกจากระบบ Google','ข้อมูลที่ยังไม่ซิงค์จะถูกเก็บไว้ในเครื่อง และซิงค์เมื่อเข้าสู่ระบบอีกครั้ง','ออกจากระบบ',()=>gdrive.signOut())">ออก</button></div><div style="font-size:11px">BizBook Android ${esc(window.BB_MOBILE_VER||'')}</div>`;
  s.appendChild(d)};
if(window.C&&C())try{drawNav()}catch(e){}
/* ไม่เปิดคีย์บอร์ดเองทุกครั้งที่เปิดหน้าต่าง */
const om=window.openModal;window.openModal=function(){const r=om.apply(this,arguments);if(mob())setTimeout(()=>{const a=document.activeElement;if(a&&a!==document.body&&/INPUT|SELECT|TEXTAREA/.test(a.tagName))a.blur()},60);fit();return r};
/* ย่อเอกสาร A4 ให้พอดีความกว้างจอ */
function fit(){requestAnimationFrame(()=>{document.querySelectorAll('#modal table.items').forEach(t=>{if(t.parentElement.classList.contains('itemsx'))return;const w=document.createElement('div');w.className='itemsx';t.parentElement.insertBefore(w,t);w.appendChild(t)});document.querySelectorAll('.pd').forEach(p=>{if(!mob()||document.body.classList.contains('printing')){p.style.zoom='';return}const w=(p.parentElement||p).clientWidth-4;p.style.zoom=Math.min(1,w/794).toFixed(3)})})}
new MutationObserver(fit).observe(document.getElementById('modal'),{childList:true,subtree:true});
addEventListener('resize',fit);
const PR=window.Capacitor&&Capacitor.registerPlugin?Capacitor.registerPlugin('Printer'):null;
const dp=window.doPrint;window.doPrint=function(){document.querySelectorAll('.pd').forEach(p=>p.style.zoom='');
  if(PR){document.body.classList.add('printing');const nm=(window.pdfName&&PD?pdfName():'BizBook').replace(/\.pdf$/i,'');
    PR.printWebView({name:nm}).catch(e=>toast('พิมพ์ไม่สำเร็จ: '+(e&&e.message||e))).finally(()=>{setTimeout(()=>{document.body.classList.remove('printing');fit()},500)});return}
  dp.apply(this,arguments);setTimeout(fit,1500)};

})();

