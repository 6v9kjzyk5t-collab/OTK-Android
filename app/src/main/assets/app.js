let catalog=[],summary=[],type='Основная';
const $=s=>document.querySelector(s),STORE='otk_summary_v1';
const norm=s=>String(s??'').toUpperCase().replace(/[OО]/g,'0').replace(/[IL|]/g,'1');
const digits=s=>norm(s).replace(/\D/g,'');
const date=s=>{let m=String(s).match(/([0-3]?\d)[.\-/\s]([01]?\d)[.\-/\s](20\d{2})/);return m?`${m[1].padStart(2,'0')}.${m[2].padStart(2,'0')}.${m[3]}`:''};
function section(text,name,next){let raw=String(text||''),i=raw.indexOf(name);if(i<0)return'';let s=i+name.length,e=next?raw.indexOf(next,s):-1;return raw.slice(s,e>=0?e:raw.length)}
function grade(s){let u=String(s??'').toUpperCase().replace(/[^A-Z0-9]+/g,' ');let m=u.match(/H\s*V\s*L\s*P\s*(\d{2,3})/);if(m)return`HVLP-${m[1]}`;m=u.match(/H\s*L\s*P\s*(\d{2,3})/);return m?`HLP-${m[1]}`:''}
function findGrade(text){let focus=section(text,'--- TITLE FOCUS ---','--- BOTTOM FOCUS ---');return grade(focus)||grade(text)}
function tare(s){s=String(s).toLowerCase();if(/уникуб|ibc|куб/.test(s))return'Уникуб';if(/боч|drum/.test(s))return'Бочка';if(/канистр/.test(s))return'Канистра';return''}
function numVal(s){let x=String(s??'').trim().replace(/[ОO]/g,'0').replace(/[Il|]/g,'1').replace(',','.').replace(/[^0-9.]/g,'');if((x.match(/\./g)||[]).length>1)return null;let v=Number(x);return Number.isFinite(v)?v:null}
function findSap(text,expected){const exp=digits(expected);if(!exp)return'';const sapZone=section(text,'--- SAP DIGITS ---','--- OCR SCORE ---');const pools=[sapZone,text];for(const p of pools){if(digits(p).includes(exp))return exp;let flex=exp.split('').join('[^0-9OОIL|]{0,3}');try{if(new RegExp(flex,'i').test(p))return exp}catch{}}return''}
function net(text,expected){
 const expectedNum=Number(expected)||0,raw=String(text||'');
 const focus=section(raw,'--- WEIGHT FOCUS ---','--- WEIGHT LINE ---');
 const line=section(raw,'--- WEIGHT LINE ---','--- SAP DIGITS ---');
 const bottom=section(raw,'--- BOTTOM FOCUS ---','--- WEIGHT FOCUS ---');
 const zones=[focus,line,bottom,raw].filter(Boolean);
 const token='([0-9OОIl|]{2,4}(?:[.,][0-9OОIl|]{1,2})?)';
 const bad=[];
 for(const z of zones){
   for(const m of z.matchAll(new RegExp(token+'\\s*(?:l|л)\\b','ig'))){let v=numVal(m[1]);if(v!=null)bad.push(v)}
   for(const m of z.matchAll(new RegExp('(?:vol(?:ume)?|объ[её]м)[^0-9OОIl|]{0,16}'+token,'ig'))){let v=numVal(m[1]);if(v!=null)bad.push(v)}
 }
 const forbidden=v=>bad.some(x=>Math.abs(x-v)<.15);
 for(const z of zones){let m=z.match(new RegExp('(?:net(?:to)?|нетто|вес\\s*нетто)[^0-9OОIl|]{0,24}'+token+'\\s*(?:kg|кг)','i'));if(m){let v=numVal(m[1]);if(v!=null&&v>=10&&v<=1100&&!forbidden(v))return v}}
 let kg=[];
 for(const z of zones.slice(0,3))for(const m of z.matchAll(new RegExp(token+'\\s*(?:kg|кг)\\b','ig'))){let v=numVal(m[1]);if(v!=null&&v>=10&&v<=1100&&!forbidden(v))kg.push(v)}
 if(expectedNum&&kg.length){kg.sort((a,b)=>Math.abs(a-expectedNum)-Math.abs(b-expectedNum));if(Math.abs(kg[0]-expectedNum)<=Math.max(5,expectedNum*.05))return kg[0]}
 if(expectedNum){for(const z of zones.slice(0,3)){let vals=[...z.matchAll(new RegExp('(?<![0-9OОIl|])'+token+'(?![0-9OОIl|])','ig'))].map(m=>numVal(m[1])).filter(v=>v!=null&&!forbidden(v));vals.sort((a,b)=>Math.abs(a-expectedNum)-Math.abs(b-expectedNum));if(vals.length&&Math.abs(vals[0]-expectedNum)<=Math.max(3,expectedNum*.025))return vals[0]}}
 return null;
}
function infer(v){if(v==null)return'';if(v>=15&&v<=30)return'Канистра';if(v>=150&&v<=250)return'Бочка';if(v>=800&&v<=950)return'Уникуб';return''}
function findBatch(text,sap,expected){const raw=String(text||''),bottom=section(raw,'--- BOTTOM FOCUS ---','--- WEIGHT FOCUS ---'),sources=[bottom,raw],exp=digits(expected);for(const src of sources){let m=src.match(/(?:партия|парт\.?|batch|lot|номер\s*партии)\s*[:№#-]*\s*([0-9OОIL|S\s.-]{8,24})/i);if(m){let d=digits(m[1]).slice(0,14);if(d.length>=8&&d!==digits(sap))return d}let flex=exp.split('').join('[^0-9OОIL|S]{0,2}');try{if(new RegExp(flex,'i').test(src))return exp}catch{}}return''}
function analyze(text,t,p){let sap=findSap(text,t.sap),batch=findBatch(text,t.sap,t.batch),d=date(text);if(!d&&digits(text).includes(digits(t.date)))d=t.date;let g=findGrade(text),eg=grade(p?.name),n=net(text,Number(p?.normKg||0)),tr=infer(n)||tare(text);const base=[['SAP',sap,t.sap,!!sap&&sap===digits(t.sap)],['Партия',batch,t.batch,!!batch&&batch===t.batch],['Дата',d,t.date,!!d&&d===t.date],['Наименование',g,eg||'из справочника',!!g&&!!eg&&g===eg],['Вес нетто',n==null?'':n+' кг',(p?.normKg??'—')+' кг',n!=null&&p&&Math.abs(n-p.normKg)<=Math.max(.6,Number(p.normKg)*.005)],['Тара',tr,p?tare(p.tare):'—',!!tr&&p&&tr===tare(p.tare)]];let rows=type==='Паллетная'?base:base.filter(r=>r[0]!=='SAP');let missing=rows.some(r=>!r[1]),bad=rows.some(r=>r[1]&&!r[3]);return{overall:bad?'НЕСООТВЕТСТВИЕ':missing?'НУЖНА ПОВТОРНАЯ ПРОВЕРКА':'СООТВЕТСТВУЕТ',rows,text}}
function render(a){let c=a.overall==='СООТВЕТСТВУЕТ'?'ok':a.overall==='НЕСООТВЕТСТВИЕ'?'bad':'warn';$('#result').innerHTML=`<div class="overall ${c}">${a.overall}</div>`+a.rows.map(r=>`<div class="row"><b>${r[0]}</b><br>Фото: ${r[1]||'не распознано'}<br><span class="muted">Ожидается: ${r[2]}</span> <b class="${r[3]?'ok':r[1]?'bad':'warn'}">${r[3]?'✓':r[1]?'✕':'?'}</b></div>`).join('')+`<details><summary>OCR текст</summary><pre>${a.text.replace(/[&<>]/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[x]))}</pre></details>`}
function saveSummary(){localStorage.setItem(STORE,JSON.stringify(summary))}
function refresh(){let old=Number($('#target').value)||0;$('#target').innerHTML=summary.map((x,i)=>`<option value="${i}">${x.sap} • партия ${x.batch}</option>`).join('');if(summary.length)$('#target').value=String(Math.min(old,summary.length-1));$('#summary').innerHTML=summary.length?summary.map((x,i)=>{let p=catalog.find(c=>String(c.sap)===String(x.sap));return`<div class="card"><b>SAP ${x.sap}</b><br>${p?.name||'<span class="bad">SAP отсутствует в справочнике</span>'}<br><span class="muted">Партия ${x.batch} • ${x.date} • ${x.qty} шт.</span><br><button class="delete" data-i="${i}">Удалить</button></div>`}).join(''):'<div class="muted">Сводка пустая. Добавьте сегодняшние партии выше.</div>';document.querySelectorAll('.delete').forEach(b=>b.onclick=()=>{summary.splice(Number(b.dataset.i),1);saveSummary();refresh()})}
async function ocr(file){let data=await new Promise((res,rej)=>{let r=new FileReader();r.onload=()=>res(r.result);r.onerror=rej;r.readAsDataURL(file)});return new Promise((res,rej)=>{let id='o'+Date.now();window.__cb={id,res,rej};AndroidOCR.recognize(id,data,type)})}
window.onNativeOcrResult=(id,ok,payload)=>{if(!window.__cb||window.__cb.id!==id)return;let c=window.__cb;window.__cb=null;ok?c.res(payload):c.rej(new Error(payload))};
async function init(){catalog=await fetch('catalog.json').then(r=>r.json());let base=await fetch('summary.json').then(r=>r.json());try{let saved=JSON.parse(localStorage.getItem(STORE)||'null');summary=Array.isArray(saved)?saved:base}catch{summary=base}refresh()}
document.querySelectorAll('.types button').forEach(b=>b.onclick=()=>{document.querySelectorAll('.types button').forEach(x=>x.classList.remove('active'));b.classList.add('active');type=b.dataset.t;$('#result').innerHTML='';$('#status').textContent=''});
$('#addBatch').onclick=()=>{let sap=digits($('#newSap').value),batch=digits($('#newBatch').value),d=date($('#newDate').value),qty=digits($('#newQty').value),msg=$('#entryMsg');if(!sap||!batch||!d||!qty){msg.textContent='Заполните SAP, партию, дату и количество.';return}if(!catalog.some(c=>String(c.sap)===sap)){msg.textContent='Такого SAP нет в справочнике. Сначала нужен полный справочник.';return}if(summary.some(x=>x.sap===sap&&x.batch===batch)){msg.textContent='Эта партия уже есть в сводке.';return}summary.unshift({sap,batch,date:d,qty,inspected:false});saveSummary();['#newSap','#newBatch','#newDate','#newQty'].forEach(s=>$(s).value='');msg.textContent='Партия добавлена.';refresh()};
$('#scan').onclick=()=>{if(!summary.length){$('#status').textContent='Сначала добавьте партию в сводку.';return}$('#photo').click()};
$('#photo').onchange=async e=>{let f=e.target.files?.[0];if(!f)return;$('#status').textContent='Локальное распознавание…';$('#result').innerHTML='';try{let text=await ocr(f),t=summary[Number($('#target').value)],p=catalog.find(c=>String(c.sap)===String(t.sap));render(analyze(text,t,p));$('#status').textContent=`${type}: OCR завершён`}catch(err){$('#status').textContent='Ошибка OCR: '+err.message}};
init();