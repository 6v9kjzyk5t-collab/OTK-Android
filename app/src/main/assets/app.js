let catalog=[],summary=[],type='Основная';
const $=s=>document.querySelector(s);const STORE='otk_summary_v1';
const norm=s=>String(s??'').toUpperCase().replace(/[OО]/g,'0').replace(/[IL|]/g,'1');
const digits=s=>norm(s).replace(/\D/g,'');
const date=s=>{let m=String(s).match(/([0-3]?\d)[.\-/\s]([01]?\d)[.\-/\s](20\d{2})/);return m?`${m[1].padStart(2,'0')}.${m[2].padStart(2,'0')}.${m[3]}`:''};
function grade(s){let u=String(s??'').toUpperCase().replace(/[^A-Z0-9]+/g,' ');let m=u.match(/H\s*V\s*L\s*P\s*(\d{2,3})/);if(m)return`HVLP-${m[1]}`;m=u.match(/H\s*L\s*P\s*(\d{2,3})/);return m?`HLP-${m[1]}`:''}
function tare(s){s=String(s).toLowerCase();if(/уникуб|ibc|куб/.test(s))return'Уникуб';if(/боч|drum/.test(s))return'Бочка';if(/канистр/.test(s))return'Канистра';return''}
function numVal(s){
  let x=String(s??'').trim().replace(/[ОO]/g,'0').replace(/[Il|]/g,'1').replace(',','.').replace(/[^0-9.]/g,'');
  if((x.match(/\./g)||[]).length>1)return null;
  let v=Number(x);return Number.isFinite(v)?v:null;
}
function section(text,name,next){
  let raw=String(text||''),i=raw.indexOf(name);if(i<0)return'';let start=i+name.length,end=next?raw.indexOf(next,start):-1;return raw.slice(start,end>=0?end:raw.length);
}
function net(text,expected){
  const raw=String(text||'');
  const expectedNum=Number(expected)||0;
  const closeLimit=Math.max(1.5,expectedNum*0.02);
  const right=section(raw,'--- BOTTOM RIGHT WEIGHT ---','--- OCR SCORE ---');
  const bottomBlock=section(raw,'--- BOTTOM BLOCK ---','--- BOTTOM RIGHT WEIGHT ---');
  const bottomAuto=section(raw,'--- BOTTOM AUTO ---','--- BOTTOM BLOCK ---');
  const zones=[right,bottomBlock,bottomAuto,raw].filter(Boolean);
  const netWord=/(?:\bnet(?:to)?\b|нетто|вес\s*нетто)/i;
  const grossWord=/(?:gross|брутто|brutto)/i;
  const volWord=/(?:\bvol\b|volume|объ[её]м)/i;
  const token='([0-9OОIl|]{2,4}(?:[.,][0-9OОIl|]{1,2})?)';

  // 1. Самый надёжный вариант: число непосредственно после Net/Нетто и единица kg/кг.
  for(const z of zones){
    let re=new RegExp('(?:net(?:to)?|нетто|вес\\s*нетто)[^0-9OОIl|]{0,20}'+token+'\\s*(?:kg|кг)','i');
    let m=z.match(re);if(m){let v=numVal(m[1]);if(v!=null&&v>=10&&v<=1100)return v}
  }

  // 2. Если OCR развалил подписи и цифры по строкам, берём все значения с kg/кг из нижней зоны.
  // Ожидаемая норма из справочника здесь используется только для выбора кандидата, а не подставляется вместо OCR.
  let kg=[];
  for(const z of zones.slice(0,3)){
    const lines=z.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    for(let i=0;i<lines.length;i++){
      let line=lines[i];
      for(const m of line.matchAll(new RegExp(token+'\\s*(?:kg|кг)\\b','ig'))){
        let v=numVal(m[1]);if(v==null||v<10||v>1100)continue;
        let before=line.slice(0,m.index||0),after=line.slice((m.index||0)+m[0].length);
        let score=0;
        if(netWord.test(before)||netWord.test(lines[i-1]||''))score+=80;
        if(grossWord.test(before)||grossWord.test(lines[i-1]||''))score-=60;
        if(volWord.test(before)||volWord.test(after))score-=80;
        if(expectedNum)score+=Math.max(0,60-Math.abs(v-expectedNum));
        kg.push({v,score});
      }
    }
  }
  if(kg.length){kg.sort((a,b)=>b.score-a.score||Math.abs(a.v-expectedNum)-Math.abs(b.v-expectedNum));let best=kg[0];if(best.score>0||!expectedNum)return best.v}

  // 3. Net распознан, но kg потерялся. Берём первое правдоподобное число после Net, но не после Gross/Vol.
  for(const z of zones){
    let m=z.match(netWord);if(!m)continue;
    let tail=z.slice((m.index||0)+m[0].length, (m.index||0)+m[0].length+35);
    let stop=tail.search(/(?:gross|брутто|\bvol\b|volume|объ[её]м)/i);if(stop>=0)tail=tail.slice(0,stop);
    let tm=tail.match(new RegExp(token,'i'));if(tm){let v=numVal(tm[1]);if(v!=null&&v>=10&&v<=1100)return v}
  }

  // 4. Последний безопасный вариант: в нижней зоне есть число, очень близкое к норме.
  if(expectedNum){
    let vals=[];
    for(const z of zones.slice(0,3))for(const m of z.matchAll(new RegExp('(?<![0-9OОIl|])'+token+'(?![0-9OОIl|])','ig'))){let v=numVal(m[1]);if(v!=null&&v>=10&&v<=1100)vals.push(v)}
    vals.sort((a,b)=>Math.abs(a-expectedNum)-Math.abs(b-expectedNum));
    if(vals.length&&Math.abs(vals[0]-expectedNum)<=closeLimit)return vals[0];
  }
  return null;
}
function infer(v){if(v==null)return'';if(v>=15&&v<=30)return'Канистра';if(v>=150&&v<=250)return'Бочка';if(v>=800&&v<=950)return'Уникуб';return''}
function findBatch(text,sap,expected){
  const raw=String(text||'');
  const bottom=section(raw,'--- BOTTOM AUTO ---','--- BOTTOM BLOCK ---')+'\n'+section(raw,'--- BOTTOM BLOCK ---','--- BOTTOM RIGHT WEIGHT ---');
  const sources=[bottom,raw];
  for(const src of sources){
    let m=src.match(/(?:партия|парт\.?|batch|lot|номер\s*партии)\s*[:№#-]*\s*([0-9OОIL|S\s.-]{8,24})/i);
    if(m){let d=digits(m[1]).slice(0,14);if(d.length>=8&&d!==digits(sap))return d}
  }
  const exp=digits(expected),sp=exp.split('').join('[^0-9OОIL|S]{0,2}');
  for(const src of sources){try{let mm=src.match(new RegExp(sp,'i'));if(mm)return exp}catch{}}
  const candidates=[...bottom.matchAll(/[0-9OОIL|S]{9,14}/g)].map(x=>digits(x[0])).filter(x=>x&&x!==digits(sap));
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