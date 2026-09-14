(function(){
  function compactGrade(s){
    const u=String(s||'').toUpperCase().replace(/Ё/g,'Е');
    let m=u.match(/[HН]\s*V\s*L\s*[PР]\s*[-–—_ ]*\s*(\d{2,3})/);
    if(m)return 'HVLP-'+m[1];
    m=u.match(/[HН]\s*L\s*[PР]\s*[-–—_ ]*\s*(\d{2,3})/);
    if(m)return 'HLP-'+m[1];
    m=u.match(/C\s*L\s*[PР]\s*[-–—_ ]*\s*(\d{2,3})/);
    if(m)return 'CLP-'+m[1];
    if(/\b(?:ВМГЗ|VMGZ)\b/i.test(u))return 'ВМГЗ';
    return '';
  }

  function cleanProductDisplay(s){
    return String(s||'')
      .replace(/\([^)]*\d+(?:[.,]\d+)?[^)]*\)/g,' ')
      .replace(/(?:^|[_\s])(?:20|205|216[.,]?5|1000)\s*(?:л|l)\b/gi,' ')
      .replace(/\b(?:20|205|1000)\s*(?:литр(?:а|ов)?|l|л)\b/gi,' ')
      .replace(/\bклч\b/gi,' ')
      .replace(/[_]+/g,' ')
      .replace(/\s+/g,' ')
      .trim();
  }

  function normalizeTokens(s){
    let u=cleanProductDisplay(s).toUpperCase();
    u=u
      .replace(/ГАЗПРОМНЕФТЬ/g,' GAZPROMNEFT ')
      .replace(/GAZPR\.?/g,' GAZPROMNEFT ')
      .replace(/HYDR\.?/g,' HYDRAULIC ')
      .replace(/[^A-ZА-Я0-9]+/g,' ')
      .replace(/\s+/g,' ')
      .trim();
    const stop=new Set(['МАСЛО','OIL','GAZPROMNEFT','ГПН','TECHNICAL','PRODUCT','ПРОДУКТ','ЛИТР','L']);
    return u.split(' ').filter(t=>t.length>=2&&!stop.has(t)&&!/^\d+$/.test(t));
  }

  function fuzzyTokenEqual(a,b){
    if(a===b)return true;
    if(a.length<4||b.length<4)return false;
    if(a.includes(b)||b.includes(a))return Math.min(a.length,b.length)>=4;
    if(Math.abs(a.length-b.length)>1)return false;
    let diff=0,i=0,j=0;
    while(i<a.length&&j<b.length){
      if(a[i]===b[j]){i++;j++;continue;}
      diff++;
      if(diff>1)return false;
      if(a.length>b.length)i++; else if(b.length>a.length)j++; else {i++;j++;}
    }
    return true;
  }

  function findBestLine(o,expectedTokens){
    let best='',bestScore=0;
    for(const item of (o.items||[])){
      const tokens=normalizeTokens(item.text);
      let score=0;
      for(const e of expectedTokens)if(tokens.some(t=>fuzzyTokenEqual(t,e)))score++;
      if(score>bestScore){bestScore=score;best=String(item.text||'').trim();}
    }
    return {text:best,score:bestScore};
  }

  function productMatch(o,p){
    const expectedRaw=String(p?.name||'');
    const expectedGrade=compactGrade(expectedRaw);
    const actualGrade=compactGrade(o?.text||'');
    if(expectedGrade){
      return {actual:actualGrade,expected:expectedGrade,ok:!!actualGrade&&actualGrade===expectedGrade};
    }

    const expectedTokens=normalizeTokens(expectedRaw);
    const best=findBestLine(o,expectedTokens);
    if(!expectedTokens.length)return {actual:'',expected:cleanProductDisplay(expectedRaw)||'из справочника',ok:false};
    const needed=Math.max(1,Math.ceil(expectedTokens.length*0.6));
    return {
      actual:best.text,
      expected:cleanProductDisplay(expectedRaw)||expectedRaw,
      ok:best.score>=needed
    };
  }

  if(typeof analyze==='function'){
    analyze=function(o,t,p){
      let sap=findSap(o,t.sap),batch=findBatch(o,t.sap,t.batch),d=findDate(o,t.date),pm=productMatch(o,p),n=findNet(o,Number(p?.normKg||0)),tr=infer(n)||tare(o.text);
      const base=[
        ['SAP',sap,t.sap,!!sap&&sap===digits(t.sap)],
        ['Партия',batch,t.batch,!!batch&&batch===t.batch],
        ['Дата',d,t.date,!!d&&d===t.date],
        ['Наименование',pm.actual,pm.expected,pm.ok],
        ['Вес нетто',n==null?'':n+' кг',(p?.normKg??'—')+' кг',n!=null&&p&&Math.abs(n-p.normKg)<=Math.max(.6,Number(p.normKg)*.005)],
        ['Тара',tr,p?tare(p.tare):'—',!!tr&&p&&tr===tare(p.tare)]
      ];
      let rows=type==='Паллетная'?base:base.filter(r=>r[0]!=='SAP');
      let missing=rows.some(r=>!r[1]),bad=rows.some(r=>r[1]&&!r[3]);
      return{overall:bad?'НЕСООТВЕТСТВИЕ':missing?'НУЖНА ПОВТОРНАЯ ПРОВЕРКА':'СООТВЕТСТВУЕТ',rows,o};
    };
  }
})();
