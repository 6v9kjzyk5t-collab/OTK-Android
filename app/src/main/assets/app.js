let catalog=[],summary=[],type='Основная';
const $=s=>document.querySelector(s),STORE='otk_summary_v1';
const norm=s=>String(s??'').toUpperCase().replace(/[OО]/g,'0').replace(/[IL|]/g,'1');
const digits=s=>norm(s).replace(/\D/g,'');
const date=s=>{let m=String(s).match(/([0-3]?\d)[.\-/\s]([01]?\d)[.\-/\s](20\d{2})/);return m?`${m[1].padStart(2,'0')}.${m[2].padStart(2,'0')}.${m[3]}`:''};
function parseOcr(payload){try{let j=JSON.parse(payload);if(Array.isArray(j.items)){let items=j.items.map(x=>({...x,cx:(x.x0+x.x1)/2,cy:(x.y0+x.y1)/2}));return{items,text:items.map(x=>x.text).join('\n'),engine:j.engine||'',totalMs:j.totalMs||0}}}catch{}return{items:[{text:String(payload),x0:0,y0:0,x1:1,y1:1,cx:.5,cy:.5,confidence:0}],text:String(payload),engine:'legacy',totalMs:0}}
function grade(s){let u=String(s??'').toUpperCase().replace(/[^A-Z0-9]+/g,' ');let m=u.match(/H\s*V\s*L\s*P\s*(\d{2,3})/);if(m)return`HVLP-${m[1]}`;m=u.match(/H\s*L\s*P\s*(\d{2,3})/);return m?`HLP-${m[1]}`:''}
function tare(s){s=String(s).toLowerCase();if(/уникуб|ibc|куб/.test(s))return'Уникуб';if(/боч|drum/.test(s))return'Бочка';if(/канистр/.test(s))return'Канистра';return''}
function numVals(s){return[...String(s).matchAll(/(?<!\d)(\d{2,4}(?:[.,]\d+)?)(?!\d)/g)].map(m=>Number(m[1].replace(',','.'))).filter(Number.isFinite)}
function findSap(o,expected){let exp=digits(expected);if(!exp)return'';for(const i of o.items){if(digits(i.text).includes(exp))return exp}let compact=digits(o.text);return compact.includes(exp)?exp:''}
function findBatch(o,sap,expected){let exp=digits(expected),sapd=digits(sap);for(const i of o.items){let d=digits(i.text);if(d.includes(exp))return exp;let m=i.text.match(/(?:партия|парт\.?|batch|lot|номер\s*партии)[^0-9OОIL|S]{0,12}([0-9OОIL|S -]{8,20})/i);if(m){let x=digits(m[1]);if(x===exp)return exp;if(x.length>=8&&x!==sapd)return x}}
return digits(o.text).includes(exp)?exp:''}
function findDate(o,expected){let d=date(o.text);if(d)return d;return digits(o.text).includes(digits(expected))?expected:''}
function findGrade(o){let top=o.items.filter(i=>i.cy<.55).map(i=>i.text).join(' ');return grade(top)||grade(o.text)}
function findNet(o,expected){let exp=Number(expected)||0,items=o.items;
  const labels=items.filter(i=>/(?:\bnet(?:to)?\b|нетто|вес\s*нетто)/i.test(i.text));
  let candidates=[];
  for(const i of items){
    if(/(?:gross|брутто|\bvol\b|volume|объ[её]м)/i.test(i.text))continue;
    for(const v of numVals(i.text)){
      if(v<10||v>1100)continue;
      let score=0;
      if(/(?:kg|кг)/i.test(i.text))score+=35;
      if(i.cy>.55)score+=15;
      if(exp)score+=Math.max(0,45-Math.abs(v-exp)*1.5);
      for(const l of labels){let dy=Math.abs(i.cy-l.cy),dx=i.cx-l.cx;if(dy<.08&&dx>-0.08&&dx<.35)score+=80-dy*400-Math.abs(dx)*30;if(i===l)score+=100}
      candidates.push({v,score,item:i});
    }
  }
  for(const l of labels){for(const v of numVals(l.text))if(v>=10&&v<=1100)candidates.push({v,score:160+(exp?Math.max(0,50-Math.abs(v-exp)*2):0),item:l})}
  if(!candidates.length)return null;
  candidates.sort((a,b)=>b.score-a.score||Math.abs(a.v-exp)-Math.abs(b.v-exp));
  let best=candidates[0];
  if(best.score>=55)return best.v;
  if(exp&&Math.abs(best.v-exp)<=Math.max(3,exp*.02))return best.v;
  return null;
}
function infer(v){if(v==null)return'';if(v>=15&&v<=30)return'Канистра';if(v>=150&&v<=250)return'Бочка';if(v>=800&&v<=950)return'Уникуб';return''}
function analyze(o,t,p){let sap=findSap(o,t.sap),batch=findBatch(o,t.sap,t.batch),d=findDate(o,t.date),g=findGrade(o),eg=grade(p?.name),n=findNet(o,Number(p?.normKg||0)),tr=infer(n)||tare(o.text);const base=[['SAP',sap,t.sap,!!sap&&sap===digits(t.sap)],['Партия',batch,t.batch,!!batch&&batch===t.batch],['Дата',d,t.date,!!d&&d===t.date],['Наименование',g,eg||'из справочника',!!g&&!!eg&&g===eg],['Вес нетто',n==null?'':n+' кг',(p?.normKg??'—')+' кг',n!=null&&p&&Math.abs(n-p.normKg)<=Math.max(.6,Number(p.normKg)*.005)],['Тара',tr,p?tare(p.tare):'—',!!tr&&p&&tr===tare(p.tare)]];let rows=type==='Паллетная'?base:base.filter(r=>r[0]!=='SAP');let missing=rows.some(r=>!r[1]),bad=rows.some(r=>r[1]&&!r[3]);return{overall:bad?'НЕСООТВЕТСТВИЕ':missing?'НУЖНА ПОВТОРНАЯ ПРОВЕРКА':'СООТВЕТСТВУЕТ',rows,o}}
function esc(s){return String(s).replace(/[&<>]/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[x]))}
function render(a){let c=a.overall==='СООТВЕТСТВУЕТ'?'ok':a.overall==='НЕСООТВЕТСТВИЕ'?'bad':'warn';$('#result').innerHTML=`<div class="overall ${c}">${a.overall}</div>`+a.rows.map(r=>`<div class="row"><b>${r[0]}</b><br>Фото: ${r[1]||'не распознано'}<br><span class="muted">Ожидается: ${r[2]}</span> <b class="${r[3]?'ok':r[1]?'bad':'warn'}">${r[3]?'✓':r[1]?'✕':'?'}</b></div>`).join('')+`<details><summary>OCR текст • ${esc(a.o.engine)} • ${a.o.totalMs} мс</summary><pre>${esc(a.o.items.map(i=>`[${Math.round(i.confidence*100)}% @ ${i.cx.toFixed(2)},${i.cy.toFixed(2)}] ${i.text}`).join('\n'))}</pre></details>`}
function saveSummary(){localStorage.setItem(STORE,JSON.stringify(summary))}
function refresh(){let old=Number($('#target').value)||0;$('#target').innerHTML=summary.map((x,i)=>`<option value="${i}">${x.sap} • партия ${x.batch}</option>`).join('');if(summary.length)$('#target').value=String(Math.min(old,summary.length-1));$('#summary').innerHTML=summary.length?summary.map((x,i)=>{let p=catalog.find(c=>String(c.sap)===String(x.sap));return`<div class="card"><b>SAP ${x.sap}</b><br>${p?.name||'<span class="bad">SAP отсутствует в справочнике</span>'}<br><span class="muted">Партия ${x.batch} • ${x.date} • ${x.qty} шт.</span><br><button class="delete" data-i="${i}">Удалить</button></div>`}).join(''):'<div class="muted">Сводка пустая. Добавьте сегодняшние партии выше.</div>';document.querySelectorAll('.delete').forEach(b=>b.onclick=()=>{summary.splice(Number(b.dataset.i),1);saveSummary();refresh()})}
async function ocr(file){let data=await new Promise((res,rej)=>{let r=new FileReader();r.onload=()=>res(r.result);r.onerror=rej;r.readAsDataURL(file)});return new Promise((res,rej)=>{let id='o'+Date.now();window.__cb={id,res,rej};AndroidOCR.recognize(id,data,type)})}
window.onNativeOcrResult=(id,ok,payload)=>{if(!window.__cb||window.__cb.id!==id)return;let c=window.__cb;window.__cb=null;ok?c.res(payload):c.rej(new Error(payload))};
async function init(){catalog=await fetch('catalog.json').then(r=>r.json());let base=await fetch('summary.json').then(r=>r.json());try{let saved=JSON.parse(localStorage.getItem(STORE)||'null');summary=Array.isArray(saved)?saved:base}catch{summary=base}refresh()}
document.querySelectorAll('.types button').forEach(b=>b.onclick=()=>{document.querySelectorAll('.types button').forEach(x=>x.classList.remove('active'));b.classList.add('active');type=b.dataset.t;$('#result').innerHTML='';$('#status').textContent=''});
$('#addBatch').onclick=()=>{let sap=digits($('#newSap').value),batch=digits($('#newBatch').value),d=date($('#newDate').value),qty=digits($('#newQty').value),msg=$('#entryMsg');if(!sap||!batch||!d||!qty){msg.textContent='Заполните SAP, партию, дату и количество.';return}if(!catalog.some(c=>String(c.sap)===sap)){msg.textContent='Такого SAP нет в справочнике. Сначала нужен полный справочник.';return}if(summary.some(x=>x.sap===sap&&x.batch===batch)){msg.textContent='Эта партия уже есть в сводке.';return}summary.unshift({sap,batch,date:d,qty,inspected:false});saveSummary();['#newSap','#newBatch','#newDate','#newQty'].forEach(s=>$(s).value='');msg.textContent='Партия добавлена.';refresh()};
$('#scan').onclick=()=>{if(!summary.length){$('#status').textContent='Сначала добавьте партию в сводку.';return}$('#photo').click()};
$('#photo').onchange=async e=>{let f=e.target.files?.[0];if(!f)return;$('#status').textContent='PaddleOCR: распознавание…';$('#result').innerHTML='';try{let payload=await ocr(f),o=parseOcr(payload),t=summary[Number($('#target').value)],p=catalog.find(c=>String(c.sap)===String(t.sap));render(analyze(o,t,p));$('#status').textContent=`${type}: OCR завершён`}catch(err){$('#status').textContent='Ошибка OCR: '+err.message}};
init();
