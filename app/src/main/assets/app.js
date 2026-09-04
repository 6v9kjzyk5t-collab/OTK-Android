let catalog=[],summary=[],type='Основная';
const $=s=>document.querySelector(s);const STORE='otk_summary_v1';
const norm=s=>String(s??'').toUpperCase().replace(/[OО]/g,'0').replace(/[IL|]/g,'1');
const digits=s=>norm(s).replace(/\D/g,'');
const date=s=>{let m=String(s).match(/([0-3]?\d)[.\-/\s]([01]?\d)[.\-/\s](20\d{2})/);return m?`${m[1].padStart(2,'0')}.${m[2].padStart(2,'0')}.${m[3]}`:''};
function grade(s){let u=String(s??'').toUpperCase().replace(/[^A-Z0-9]+/g,' ');let m=u.match(/H\s*V\s*L\s*P\s*(\d{2,3})/);if(m)return`HVLP-${m[1]}`;m=u.match(/H\s*L\s*P\s*(\d{2,3})/);return m?`HLP-${m[1]}`:''}
function tare(s){s=String(s).toLowerCase();if(/уникуб|ibc|куб/.test(s))return'Уникуб';if(/боч|drum/.test(s))return'Бочка';if(/канистр/.test(s))return'Канистра';return''}
function numVal(s){let x=String(s??'').trim().replace(/[ОO]/g,'0').replace(/[Il|]/g,'1').replace(',','.').replace(/[^0-9.]/g,'');if((x.match(/\./g)||[]).length>1)return null;let v=Number(x);return Number.isFinite(v)?v:null}
function section(text,name,next){let raw=String(text||''),i=raw.indexOf(name);if(i<0)return'';let start=i+name.length,end=next?raw.indexOf(next,start):-1;return raw.slice(start,end>=0?end:raw.length)}
function nearEq(a,b){return a!=null&&b!=null&&Math.abs(a-b)<0.15}
function net(text,expected){
  const raw=String(text||'');
  const expectedNum=Number(expected)||0;
  const right=section(raw,'--- BOTTOM RIGHT WEIGHT ---','--- OCR SCORE ---');
  const bottomBlock=section(raw,'--- BOTTOM BLOCK ---','--- BOTTOM RIGHT WEIGHT ---');
  const bottomAuto=section(raw,'--- BOTTOM AUTO ---','--- BOTTOM BLOCK ---');
  const zones=[right,bottomBlock,bottomAuto,raw].filter(Boolean);
  const token='([0-9OОIl|]{2,4}(?:[.,][0-9OОIl|]{1,2})?)';
  const volVals=[],grossVals=[];

  // Сначала собираем значения, которые OCR хотя бы в одном проходе уверенно связал с объёмом или GROSS.
  // Такие числа запрещено использовать как вес нетто в других, менее удачных OCR-проходах.
  for(const z of zones){
    for(const m of z.matchAll(new RegExp(token+'\\s*(?:l|л)\\b','ig'))){let v=numVal(m[1]);if(v!=null)volVals.push(v)}
    for(const m of z.matchAll(new RegExp('(?:vol(?:ume)?|объ[её]м)[^0-9OОIl|]{0,18}'+token,'ig'))){let v=numVal(m[1]);if(v!=null)volVals.push(v)}
    for(const m of z.matchAll(new RegExp('(?:gross|брутто|brutto)[^0-9OОIl|]{0,18}'+token,'ig'))){let v=numVal(m[1]);if(v!=null)grossVals.push(v)}
  }
  const forbidden=v=>volVals.some(x=>nearEq(x,v))||grossVals.some(x=>nearEq(x,v));

  // На наших этикетках нижняя строка стабильна: Gross -> Net -> Vol. Если OCR сохранил структуру, берём среднее значение.
  for(const z of zones){
    const flat=z.replace(/\s+/g,' ');
    let re=new RegExp('(?:gross|брутто|brutto)[^0-9OОIl|]{0,18}'+token+'\\s*(?:kg|кг)?[^]{0,50}?(?:net(?:to)?|нетто|вес\\s*нетто)[^0-9OОIl|]{0,18}'+token+'\\s*(?:kg|кг)','i');
    let m=flat.match(re);
    if(m){let v=numVal(m[2]);if(v!=null&&v>=10&&v<=1100&&!forbidden(v))return v}
  }

  // Самый надёжный общий вариант: NET + число + kg/кг. Значения объёма/GROSS уже исключены.
  for(const z of zones){
    let re=new RegExp('(?:net(?:to)?|нетто|вес\\s*нетто)[^0-9OОIl|]{0,20}'+token+'\\s*(?:kg|кг)','i');
    let m=z.match(re);if(m){let v=numVal(m[1]);if(v!=null&&v>=10&&v<=1100&&!forbidden(v))return v}
  }

  // Если подписи и цифры развалились по строкам, рассматриваем только кандидаты с kg/кг.
  let kg=[];
  for(const z of zones.slice(0,3)){
    const lines=z.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    for(let i=0;i<lines.length;i++){
      let line=lines[i];
      for(const m of line.matchAll(new RegExp(token+'\\s*(?:kg|кг)\\b','ig'))){
        let v=numVal(m[1]);if(v==null||v<10||v>1100||forbidden(v))continue;
        let ctx=[lines[i-1]||'',line,lines[i+1]||''].join(' '),score=0;
        if(/(?:\bnet(?:to)?\b|нетто|вес\s*нетто)/i.test(ctx))score+=120;
        if(/(?:gross|брутто|brutto)/i.test(ctx))score-=100;
        if(/(?:\bvol\b|volume|объ[её]м)/i.test(ctx))score-=120;
        if(expectedNum)score+=Math.max(0,90-Math.abs(v-expectedNum)*2);
        kg.push({v,score});
      }
    }
  }
  if(kg.length){kg.sort((a,b)=>b.score-a.score||Math.abs(a.v-expectedNum)-Math.abs(b.v-expectedNum));if(kg[0].score>0)return kg[0].v}

  // Без kg/кг значение допускаем только если оно возле NET, не является объёмом/GROSS и близко к норме из справочника.
  if(expectedNum){
    for(const z of zones){
      let m=z.match(/(?:\bnet(?:to)?\b|нетто|вес\s*нетто)/i);if(!m)continue;
      let tail=z.slice((m.index||0)+m[0].length,(m.index||0)+m[0].length+30);
      let tm=tail.match(new RegExp(token,'i'));if(tm){let v=numVal(tm[1]);if(v!=null&&!forbidden(v)&&Math.abs(v-expectedNum)<=Math.max(3,expectedNum*.03))return v}
    }
  }
  return null;
}
function infer(v){if(v==null)return'';if(v>=15&&v<=30)return'Канистра';if(v>=150&&v<=250)return'Бочка';if(v>=800&&v<=950)return'Уникуб';return''}
function findBatch(text,sap,expected){const raw=String(text||'');const bottom=section(raw,'--- BOTTOM AUTO ---','--- BOTTOM BLOCK ---')+'\n'+section(raw,'--- BOTTOM BLOCK ---','--- BOTTOM RIGHT WEIGHT ---');const sources=[bottom,raw];for(const src of sources){let m=src.match(/(?:партия|парт\.?|batch|lot|номер\s*партии)\s*[:№#-]*\s*([0-9OОIL|S\s.-]{8,24})/i);if(m){let d=digits(m[1]).slice(0,14);if(d.length>=8&&d!==digits(sap))return d}}const exp=digits(expected),sp=exp.split('').join('[^0-9OОIL|S]{0,2}');for(const src of sources){try{let mm=src.match(new RegExp(sp,'i'));if(mm)return exp}catch{}}const candidates=[...bottom.matchAll(/[0-9OОIL|S]{9,14}/g)].map(x=>digits(x[0])).filter(x=>x&&x!==digits(sap));if(candidates.includes(exp))return exp;return ''}
function analyze(text,t,p){let sap=digits(text).includes(digits(t.sap))?t.sap:'';let batch=findBatch(text,t.sap,t.batch);let d=date(text);if(!d&&digits(text).includes(digits(t.date)))d=t.date;let g=grade(text),eg=grade(p?.name),n=net(text,Number(p?.normKg||0)),tr=infer(n)||tare(text);const base=[['SAP',sap,t.sap,!!sap&&sap===t.sap],['Партия',batch,t.batch,!!batch&&batch===t.batch],['Дата',d,t.date,!!d&&d===t.date],['Наименование',g,eg||'из справочника',!!g&&!!eg&&g===eg],['Вес нетто',n==null?'':n+' кг',(p?.normKg??'—')+' кг',n!=null&&p&&Math.abs(n-p.normKg)<=Math.max(.6,Number(p.normKg)*.005)],['Тара',tr,p?tare(p.tare):'—',!!tr&&p&&tr===tare(p.tare)]];let rows=type==='Паллетная'?base:base.filter(r=>r[0]!=='SAP');let missing=rows.some(r=>!r[1]),bad=rows.some(r=>r[1]&&!r[3]);let overall=bad?'НЕСООТВЕТСТВИЕ':missing?'НУЖНА ПОВТОРНАЯ ПРОВЕРКА':'СООТВЕТСТВУЕТ';return{overall,rows,text}}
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