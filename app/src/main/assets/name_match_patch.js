(function(){
  function compactGrade(s){
    const u=String(s||'').toUpperCase().replace(/Ё/g,'Е');
    let m=u.match(/[HН]\s*V\s*L\s*[PР]\s*[-–—_ ]*\s*(\d{2,3})/);
    if(m)return 'HVLP-'+m[1];
    m=u.match(/[HН]\s*L\s*[PР]\s*[-–—_ ]*\s*(\d{2,3})/);
    if(m)return 'HLP-'+m[1];
    m=u.match(/[CС]\s*L\s*[PР]\s*[-–—_ ]*\s*(\d{2,3})/);
    if(m)return 'CLP-'+m[1];
    if(/(?:В\s*М\s*Г\s*З|V\s*M\s*G\s*Z)/i.test(u))return 'ВМГЗ';
    return '';
  }

  function stripPackaging(s){
    return String(s||'')
      .replace(/\([^)]*\d+(?:[.,]\d+)?[^)]*\)/g,' ')
      .replace(/\d{1,4}(?:[.,]\d+)?\s*(?:Л|L|ЛИТР(?:А|ОВ)?)(?=$|[^A-ZА-Я0-9])/gi,' ')
      .replace(/КЛЧ/gi,' ')
      .replace(/[_]+/g,' ')
      .replace(/\s+/g,' ')
      .trim();
  }

  function displayProductName(s){
    return stripPackaging(s)
      .replace(/^\s*(?:МАСЛО|СОЖ|OIL)\s+/i,'')
      .replace(/\s+/g,' ')
      .trim();
  }

  function canonicalCore(s){
    let u=stripPackaging(s).toUpperCase().replace(/Ё/g,'Е');
    u=u
      .replace(/ГАЗПРОМНЕФТЬ/g,' GAZPROMNEFT ')
      .replace(/GAZPROM\s*NEFT/g,' GAZPROMNEFT ')
      .replace(/GAZPR\.?/g,' GAZPROMNEFT ')
      .replace(/ГПН/g,' GAZPROMNEFT ')
      .replace(/\bGPN\b/g,' GAZPROMNEFT ')
      .replace(/HYDR\.?/g,' HYDRAULIC ')
      .replace(/(?:^|[^А-ЯA-Z0-9])(?:МАСЛО|СОЖ)(?=$|[^А-ЯA-Z0-9])/g,' ')
      .replace(/\b(?:OIL|GAZPROMNEFT)\b/g,' ')
      .replace(/[^A-ZА-Я0-9]+/g,'');
    return u;
  }

  function meaningfulNumbers(s){
    const clean=stripPackaging(s);
    return [...clean.matchAll(/\d+/g)].map(m=>String(Number(m[0])));
  }

  function levenshtein(a,b){
    if(a===b)return 0;
    if(!a.length)return b.length;
    if(!b.length)return a.length;
    let prev=Array.from({length:b.length+1},(_,i)=>i),cur=new Array(b.length+1);
    for(let i=1;i<=a.length;i++){
      cur[0]=i;
      for(let j=1;j<=b.length;j++)cur[j]=Math.min(cur[j-1]+1,prev[j]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));
      [prev,cur]=[cur,prev];
    }
    return prev[b.length];
  }

  function similarity(a,b){
    if(!a||!b)return 0;
    if(a===b)return 1;
    const max=Math.max(a.length,b.length);
    return max?1-levenshtein(a,b)/max:0;
  }

  function numericIdentityOk(expectedRaw,actualRaw){
    const exp=meaningfulNumbers(expectedRaw);
    if(!exp.length)return true;
    const act=meaningfulNumbers(actualRaw);
    return exp.every(n=>act.includes(n));
  }

  function candidateScore(expectedRaw,actualRaw){
    const e=canonicalCore(expectedRaw),a=canonicalCore(actualRaw);
    if(!e||!a)return 0;
    if(!numericIdentityOk(expectedRaw,actualRaw))return 0;
    if(a===e)return 1;
    const sim=similarity(a,e);
    if(e.length>=6&&(a.includes(e)||e.includes(a))){
      const ratio=Math.min(a.length,e.length)/Math.max(a.length,e.length);
      return Math.max(sim,ratio>=0.72?0.94:0);
    }
    return sim;
  }

  function orderedItems(o){
    return [...(o.items||[])].sort((a,b)=>((a.cy??0)-(b.cy??0))||((a.x0??0)-(b.x0??0)));
  }

  function findBestCandidate(o,expectedRaw){
    const items=orderedItems(o),candidates=[];
    for(let i=0;i<items.length;i++){
      for(let span=1;span<=3&&i+span<=items.length;span++){
        const slice=items.slice(i,i+span);
        const minY=Math.min(...slice.map(x=>x.cy??0)),maxY=Math.max(...slice.map(x=>x.cy??0));
        if(span>1&&maxY-minY>0.12)break;
        const text=slice.map(x=>String(x.text||'').trim()).filter(Boolean).join(' ');
        if(text)candidates.push(text);
      }
    }
    if(o.text)candidates.push(String(o.text));
    let best='',bestScore=0;
    for(const text of candidates){
      const score=candidateScore(expectedRaw,text);
      if(score>bestScore){bestScore=score;best=text;}
    }
    return {text:best,score:bestScore};
  }

  function productMatch(o,p){
    const expectedRaw=String(p?.name||'').trim();
    if(!expectedRaw)return {actual:'',expected:'из справочника',ok:false};

    const expectedGrade=compactGrade(expectedRaw);
    if(expectedGrade){
      const all=String(o?.text||'');
      const actualGrade=compactGrade(all);
      return {actual:actualGrade,expected:expectedGrade,ok:!!actualGrade&&actualGrade===expectedGrade};
    }

    const best=findBestCandidate(o,expectedRaw);
    const core=canonicalCore(expectedRaw);
    const threshold=core.length<=5?1:(core.length<=8?0.90:0.84);
    return {
      actual:best.text,
      expected:displayProductName(expectedRaw)||expectedRaw,
      ok:best.score>=threshold
    };
  }

  window.__otkProductMatchV2=productMatch;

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
