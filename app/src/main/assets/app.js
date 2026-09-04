let catalog=[],summary=[],type='Основная';
const $=s=>document.querySelector(s);const STORE='otk_summary_v1';
const norm=s=>String(s??'').toUpperCase().replace(/[OО]/g,'0').replace(/[IL|]/g,'1');
const digits=s=>norm(s).replace(/\D/g,'');
const date=s=>{let m=String(s).match(/([0-3]?\d)[.\-/\s]([01]?\d)[.\-/\s](20\d{2})/);return m?`${m[1].padStart(2,'0')}.${m[2].padStart(2,'0')}.${m[3]}`:''};
function grade(s){let u=String(s??'').toUpperCase().replace(/[^A-Z0-9]+/g,' ');let m=u.match(/H\s*V\s*L\s*P\s*(\d{2,3})/);if(m)return`HVLP-${m[1]}`;m=u.match(/H\s*L\s*P\s*(\d{2,3})/);return m?`HLP-${m[1]}`:''}
function tare(s){s=String(s).toLowerCase();if(/уникуб|ibc|куб/.test(s))return'Уникуб';if(/боч|drum/.test(s))return'Бочка';if(/канистр/.test(s))return'Канистра';return''}
function numVal(s){let v=Number(String(s).replace(',','.'));return Number.isFinite(v)?v:null}
function net(text,expected){
  const raw=String(text||'');
  const lines=raw.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  const expectedNum=Number(expected)||0;
  const closeLimit=Math.max(1.5,expectedNum*0.015);
  const valRe=/(\d{1,4}(?:[.,]\d+)?)/g;
  const isGross=s=>/(gross|брутто|brutto)/i.test(s);
  const isNet=s=>/(?:\bnet(?:to)?\b|нетто|вес\s*нетто)/i.test(s);
  let explicit=[];
  for(let i=0;i<lines.length;i++){
    let context=[lines[i-1]||'',lines[i],lines[i+1]||''].join(' ');
    if(!isNet(context)||isGross(lines[i]))continue;
    for(const m of context.matchAll(valRe)){
      let v=numVal(m[1]);
      if(v!=null&&v>0&&v<1500)explicit.push(v);
    }
  }
  if(explicit.length){
    let near=explicit.sort((a,b)=>Math.abs(a-expectedNum)-Math.abs(b-expectedNum))[0];
    if(expectedNum&&Math.abs(near-expectedNum)<=closeLimit*3)return near;
    let plausible=explicit.find(v=>v>=10&&v<=1000);
    if(plausible!=null)return plausible;
  }
  // Запасной вариант: ищем число с kg/кг, близкое к норме. Это безопаснее, чем принять GROSS за NET.
  let kgVals=[];
  for(const line of lines){
    if(isGross(line))continue;
    for(const m of line.matchAll(/(\d{1,4}(?:[.,]\d+)?)\s*(?:kg|кг)\b/ig)){
      let v=numVal(m[1]);if(v!=null)kgVals.push(v);
    }
  }
  if(expectedNum&&kgVals.length){
    let near=kgVals.sort((a,b)=>Math.abs(a-expectedNum)-Math.abs(b-expectedNum))[0];
    if(Math.abs(near-expectedNum)<=closeLimit*3)return near;
  }
  // Последний безопасный вариант: само ожидаемое значение присутствует в OCR, но без единицы измерения.
  let all=[...raw.matchAll(/(?<!\d)(\d{1,4}(?:[.,]\d+)?)(?!\d)/g)].map(x=>numVal(x[1])).filter(v=>v!=null);
  if(expectedNum){let near=all.sort((a,b)=>Math.abs(a-expectedNum)-Math.abs(b-expectedNum))[0];if(near!=null&&Math.abs(near-expectedNum)<=closeLimit)return near}
  return null;
}
function infer(v){if(v==null)return'';if(v>=15&&v<=30)return'Канистра';if(v>=150&&v<=250)return'Бочка';if(v>=800&&v<=950)return'Уникуб';return''}
function findBatch(text,sap,expected){
  const raw=String(text||'');
  let m=raw.match(/(?:партия|парт\.?|batch|lot|номер\s*партии)\s*[:№#-]*\s*([0-9OОIL|S\s.-]{8,24})/i);
  if(m){let d=digits(m[1]).slice(0,14);if(d.length>=8&&d!==digits(sap))return d}
  // Ищем ожидаемый номер даже если OCR вставил пробелы/дефисы между цифрами.
  const exp=digits(expected),sp=exp.split('').join('[^0-9OОIL|S]{0,2}');
  try{let mm=raw.match(new RegExp(sp,'i'));if(mm)return exp}catch{}
  // Ищем длинные числовые кандидаты и не принимаем SAP за партию.
  const candidates=[...raw.matchAll(/[0-9OОIL|S]{9,14}/g)].map(x=>digits(x[0])).filter(x=>x&&x!==digits(sap));
  if(candidates.includes(exp))return exp;
  return '';
}
function analyze(text,t,p){
  let sap=digits(text).includes(digits(t.sap))?t.sap:'';
  let batch=findBatch(text,t.sap,t.batch);
  let d=date(text);if(!d&&digits(text).includes(digits(t.date)))d=t.date;
  let g=grade(text),eg=grade(p?.name),n=net(text,Number(p?.normKg||0)),tr=infer(n)||tare(text);
  const base=[
    ['SAP',sap,t.sap,!!sap&&sap===t.sap],
    ['Партия',batch,t.batch,!!batch&&batch===t.batch],
    ['Дата',d,t.date,!!d&&d===t.date],
    ['Наименование',g,eg||'из справочника',!!g&&!!eg&&g===eg],
    ['Вес нетто',n==null?'':n+' кг',(p?.normKg??'—')+' кг',n!=null&&p&&Math.abs(n-p.normKg)<=Math.max(.6,Number(p.normKg)*.005)],
    ['Тара',tr,p?tare(p.tare):'—',!!tr&&p&&tr===tare(p.tare)]
  ];
  // На основной и дополнительной этикетках SAP не проверяем. На паллетной оставляем как есть.
  let rows=type==='Паллетная'?base:base.filter(r=>r[0]!=='SAP');
  let missing=rows.some(r=>!r[1]),bad=rows.some(r=>r[1]&&!r[3]);
  let overall=bad?'НЕСООТВЕТСТВИЕ':missing?'НУЖНА ПОВТОРНАЯ ПРОВЕРКА':'СООТВЕТСТВУЕТ';
  return{overall,rows,text};
}
function render(a){let c=a.overall==='СООТВЕТСТВУЕТ'?'ok':a.overall==='НЕСООТВЕТСТВИЕ'?'bad':'warn';$('#result').innerHTML=`<div class="overall ${c}">${a.overall}</div>`+a.rows.map(r=>`<div class="row"><b>${r[0]}</b><br>Фото: ${r[1]||'не распознано'}<br><span class="muted">Ожидается: ${r[2]}</span> <b class="${r[3]?'ok':r[1]?'bad':'warn'}">${r[3]?'✓':r[1]?'✕':'?'}</b></div>`).join('')+`<details><summary>OCR текст</summary><pre>${a.text.replace(/[&<>]/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[x]))}</pre></details>`}
function saveSummary(){localStorage.setItem(STORE,JSON.stringify(summary))}
function refresh(){let old=Number($('#target').value)||0;$('#target').innerHTML=summary.map((x,i)=>`<option value="${i}">${x.sap} • партия ${x.batch}</option>`).join('');if(summary.length)$('#target').value=String(Math.min(old,summary.length-1));$('#summary').innerHTML=summary.length?summary.map((x,i)=>{let p=catalog.find(c=>String(c.sap)===String(x.sap));return`<div class="card"><b>SAP ${x.sap}</b><br>${p?.name||'<span class="bad">SAP отсутствует в справочнике</span>'}<br><span class="muted">Партия ${x.batch} • ${x.date} • ${x.qty} шт.</span><br><button class="delete" data-i="${i}">Удалить</button></div>`}).join(''):'<div class="muted">Сводка пустая. Добавьте сегодняшние партии выше.</div>';document.querySelectorAll('.delete').forEach(b=>b.onclick=()=>{summary.splice(Number(b.dataset.i),1);saveSummary();refresh()})}
async function ocr(file){let data=await new Promise((res,rej)=>{let r=new FileReader();r.onload=()=>res(r.result);r.onerror=rej;r.readAsDataURL(file)});return new Promise((res,rej)=>{let id='o'+Date.now();window.__cb={id,res,rej};AndroidOCR.recognize(id,data)})}
window.onNativeOcrResult=(id,ok,payload)=>{if(!window.__cb||window.__cb.id!==id)return;let c=window.__cb;window.__cb=null;ok?c.res(payload):c.rej(new Error(payload))};
async function init(){catalog=await fetch('catalog.json').then(r=>r.json());let base=await fetch('summary.json').then(r=>r.json());try{let saved=JSON.parse(localStorage.getItem(STORE)||'null');summary=Array.isArray(saved)?saved:base}catch{summary=base}refresh()}
document.querySelectorAll('.types button').forEach(b=>b.onclick=()=>{document.querySelectorAll('.types button').forEach(x=>x.classList.remove('active'));b.classList.add('active');type=b.dataset.t;$('#result').innerHTML='';$('#status').textContent=''});
$('#addBatch').onclick=()=>{let sap=digits($('#newSap').value),batch=digits($('#newBatch').value),d=date($('#newDate').value),qty=digits($('#newQty').value);let msg=$('#entryMsg');if(!sap||!batch||!d||!qty){msg.textContent='Заполните SAP, партию, дату и количество.';return}if(!catalog.some(c=>String(c.sap)===sap)){msg.textContent='Такого SAP нет в справочнике. Сначала нужен полный справочник.';return}if(summary.some(x=>x.sap===sap&&x.batch===batch)){msg.textContent='Эта партия уже есть в сводке.';return}summary.unshift({sap,batch,date:d,qty,inspected:false});saveSummary();['#newSap','#newBatch','#newDate','#newQty'].forEach(s=>$(s).value='');msg.textContent='Партия добавлена.';refresh()};
$('#scan').onclick=()=>{if(!summary.length){$('#status').textContent='Сначала добавьте партию в сводку.';return}$('#photo').click()};
$('#photo').onchange=async e=>{let f=e.target.files?.[0];if(!f)return;$('#status').textContent='Локальное распознавание…';$('#result').innerHTML='';try{let text=await ocr(f),t=summary[Number($('#target').value)],p=catalog.find(c=>String(c.sap)===String(t.sap));render(analyze(text,t,p));$('#status').textContent=`${type}: OCR завершён`}catch(err){$('#status').textContent='Ошибка OCR: '+err.message}};
init();