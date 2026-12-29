// 僅供店主查詢。原始進價、成本、供應商聯絡資訊及公式不寫入網站。
import {readFileSync as read,writeFileSync as write} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const dir=process.argv[2];assert(dir,'Pass a private inputs directory outside the Site.');
const json=p=>JSON.parse(read(join(dir,p),'utf8'));
const books=json('inputs.json'), catalog=JSON.parse(read(new URL('../dist/client/catalog-data.js',import.meta.url),'utf8').split(/=\s*(?=\[)/).slice(1).join('=').replace(/;\s*$/,''));
const ids=new Map(catalog.map(p=>[p.id,p.code]));
const txt=v=>String(v??'').normalize('NFKC').trim().replace(/\s+/g,' ');
const safe=(s,n=88)=>{let v=txt(s);return /https?:|[<>@]|(?:\+?886|09\d{2}|1[3-9]\d{3})[\s-]?\d{3}[\s-]?\d{3}|電話|手[機机]\s*[:號号\d]|地址|聯絡|聯繫|供應商|微信|成本|運費|进价|進價|運價|到岸|到手|單價|出廠|批发价|[¥￥]|人民幣|元[/／]|[0-9]元|rmb|^\s*#(?:N\/A|REF|VALUE|DIV|ERROR)/i.test(v)?'':v.slice(0,n)};
const price=v=>{let s=txt(v).replace(/^(?:NT\$|\$)/i,'').replaceAll(',','');return /^\d{1,6}(?:\.\d+)?$/.test(s)&&Number(s)>0?s:''};
const code=v=>{let s=safe(v,55).replace(/^(?:货号|貨號|型號|型号|編號|编号)[: ]*/,'').trim();return /^(?=.*\d)[#A-Za-z0-9_./+() -]{2,52}$/.test(s)&&!(/^(?:no[. ]?\d+|\d{1,4}\/\d{1,2}(?:\/\d{1,4})?|0+|\d{1,2}[-.]\d{1,2}月)$/i.test(s))?s:''};
const getSku=v=>{let s=txt(v);return code(s.match(/(?:貨號|货号|型號|型号|款號|款号|編號|编号)[: ]*([a-zA-Z0-9][A-Za-z0-9._+/-]{1,45})/i)?.[1]||s.match(/\bFF[- ]?\d{5,8}\b/i)?.[0])};
const no=v=>txt(v).match(/^no[. ]*\s*(\d{1,8})$/i)?.[1]||'';
const validName=v=>{let t=safe(v,105);return /[\u3400-\u9fffA-Za-z]/.test(t)&&!/^([Nn][Oo]\.?\d+|[0-9.]+(cm|公分|kg)|品名|序號|名稱|[產产]品名[稱称]|合[計计]|日期|[圖图]片|備註|客戶|客人|貨號|商品名稱|補充說明|無|未提供|尺寸|#REF!|品號|小計|總計|空白)$/i.test(t)?t:''};
const cleanName=s=>validName(txt(s).split(/(?:是|[:：])?[\d.]+\s*元[,一/]|(?:一件|一個包郵|包郵)\s*\d|是\[烟花\]|[，,。]一箱|[，,。]每箱|[（(]進價/)[0]);

const files=[],tabs=[],rows=[],audit=[],issues=[],mapped=new Set(), seenBooks=new Set();
const compact=v=>txt(v).replace(/\s/g,'');
const col=(h,re)=>h.findIndex(v=>re.test(compact(v)));
const tiers=[10,15,20,13,5];
const schema=['no2','legacy','codex','secret'];
const kind=b=>b.mode||(/^codex-生成報價$/i.test(b.label)?'codex':/^祕密報價單/.test(b.label)?'secret':'');
const allowed=[/^no2\s*半自動\s*-\s*採購報價彙整表BGD$/, /^半自動\s*-\s*採購報價彙整表BGD$/, /^codex-生成報價$/i, /^祕密報價單/];
const blockCode=v=>{
  const x=code(v);
  return /^(?:\d{2,4}[./-]\d{1,2}([./-]\d{1,2})?|20\d{6}|NO\.? *\d+|\d+\.?\d*(?:cm|kg|g))$/i.test(x)?'':x;
};
const spec=(...parts)=>[...new Set(parts.map(v=>safe(v,74)).filter(x=>x&&!/^(?:0[.*×xX ]*)+$/.test(x)))].join(' · ').slice(0,80);
const numberAt=(cell,raw)=>{
  const t=compact(cell),m=t.match(/^(?:原|報價|报价|毛利|售價)?(5|10|13|15|20)(?:\.0+)?%(?:報價|报价|毛利|售價|\(|台幣|$)/);
  if(m)return +m[1];
  if(/^(?:0?\.\d+)$/.test(t)&&raw&&tiers.includes(Math.round(+raw*100)))return Math.round(+raw*100);
  return 0;
};
function groups(h,raw,descriptor){
  const out=[];
  for(let c=0;c<h.length;c++){
    const pct=numberAt(h[c],raw?.[c]);
    if(!pct)continue;
    if(!out.length||out.at(-1).cols[pct]!=null)out.push({cols:{},start:c});
    out.at(-1).cols[pct]=c;
  }
  const list=out.filter(({cols})=>cols[10]!=null&&(cols[15]!=null||cols[20]!=null));
  return list.map((g,i)=>{
    let tag='';
    if(list.length>1){
      const left=i?Math.max(...Object.values(list[i-1].cols))+1:0;
      tag=descriptor.slice(left,g.start+1).map(compact).filter(t=>/^(?:最低批發價|現貨價|訂貨價)$/.test(t)).at(-1);
      assert(tag,'雙報價區需確認兩組價格用途');
    }
    let cost=-1;for(let p=g.start-1;p>=0;p--)if(/成本/.test(h[p])){cost=p;break}
    if(cost<0)cost=col(h,/^(?:預估)?到手成本/);
    return {...g,tag,cost};
  });
}
const inv=v=>v.split('').reduce((a,s)=>26*a+s.charCodeAt(0)-64,0)-1;
function quote(src,head,k,g,fx){
  let uncertain=false;
  // 舊表同一分頁內可能橫移一欄，必須整組公式都指回本列同一成本才採用。
  const keys=Object.keys(g.cols);
  if(g.cost>=0&&keys.length>=3&&!price(src[g.start])&&keys.every(p=>{
    const c=g.cols[p]+1,f=String(fx?.[c]||'').replace(/[$\s]/g,'');
    const m=f.match(/([A-Z]+)(\d+)\/\(1-(\d+)%\)/);
    return price(src[c])&&m&&inv(m[1])===g.cost&&+m[2]===k+1&&+m[3]===+p;
  }))g={...g,cols:Object.fromEntries(keys.map(p=>[p,g.cols[p]+1]))};
  // 只補識別空白表頭的級距，原價仍取自儲存格，不能以公式另算。
  if(g.cols[15]==null&&g.cols[13]+2===g.cols[20]&&g.cost>=0){
    const c=g.cols[13]+1;
    const f=String(fx?.[c]||'').replace(/[$\s]/g,'').match(/^=([A-Z]+)(\d+)\/0\.85$/);
    if(f&&inv(f[1])===g.cost&&+f[2]===k+1)g={...g,cols:{...g.cols,15:c}};
  }
  const values=tiers.map(pct=>{
    const c=g.cols[pct];if(c==null)return '';
    const val=price(src[c]);if(!val)return '';
    const f=String(fx?.[c]||'').replace(/[$\s]/g,'');
    if(f.startsWith('=')){
      const m=f.match(/([A-Z]+)(\d+)\/(0?\.\d+|\d+%|\(1-\d+%\))/);
      let margin=m&&(m[3].includes('1-')?parseInt(m[3].slice(3)):m[3].endsWith('%')?100-parseInt(m[3]):Math.round((1-Number(m[3]))*100));
      const tag=f.match(/^=([A-Z]+)(\d+)\+1$/);
      if(tag&&inv(tag[1])===c&&+tag[2]===k&&/加\+1標籤貼/.test(txt(src[2])))return val;
      if(!m||margin!==pct||+m[2]!==k+1||g.cost>=0&&inv(m[1])!==g.cost)uncertain=true;
    }
    return val;
  });
  const ordered=[values[4],values[0],values[3],values[1],values[2]].filter(Boolean).map(Number);
  if(ordered.some((p,j)=>j&&p<ordered[j-1]))uncertain=true;
  if(uncertain){issues.push([...head,k+1,'公式或級距待核']);return tiers.map(()=>'')}
  return values;
}
assert.equal(books.length,4,'限店主指定的四份報價來源');
for(const b of books){
 const {i,id,s,label}=b,role=kind(b),fi=files.length,first=rows.length;
 assert(role===schema[fi]&&allowed[fi].test(label)&&!b.xlsx&&!seenBooks.has(id),'來源類別或順序不符');
 seenBooks.add(id);files.push([id,label,0]);
 const raw=new Map(json('fx'+i+'.json')),sheets=json('wb'+i+'.json');
 for(const [j,rs] of sheets){
  if(!rs.length)continue;
  const [gid,tab]=s[j],ti=tabs.length,base=rows.length,form=raw.get(j);
  assert(form,'缺原始欄位數值與公式');
  const block=fi<2?tab!=='正版瓷器整理':fi===3&&rs.some(h=>h.slice(2,4).some(v=>compact(v)==='10%報價')&&h.some(v=>/進價/.test(v)));
  const add=(k,sku,name,desc,values,num='',bgd='')=>{
    if(/^(?:09|1)\d{8,11}$/.test(sku))sku='';
    if(!name&&!sku){if(values.some(Boolean))issues.push([fi,j,k+1,'缺品名貨號']);if(!num)return;values=[]}
    if(!name&&!num&&/^\d{1,3}$/.test(sku)&&!values.some(Boolean))return;
    if(bgd){assert(!mapped.has(bgd),'BGD 重複');mapped.add(bgd)}
    const [p10='',p15='',p20='',p13='',p5='']=values;
    rows.push([ti,k+1,sku,name,desc,p10,p15,p20,'',num,bgd,p13,p5]);
  };
  if(block){
    for(let k=0;k<rs.length;k++){
      const h=rs[k];if(!h.some(v=>/進價|預估到手成本/.test(v)))continue;
      const g=groups(h,form[k],[])[0];if(!g||g.start<2||g.start>3)continue;
      const n=no(h[0]),name=cleanName(h[1]);
      let end=k+1;
      while(end<rs.length&&!no(rs[end][0])&&!rs[end].slice(2,4).some(v=>/10%報價/.test(compact(v))))end++;
      const detail=rs.slice(k+1,end),firstSku=getSku(h[1]);
      const labels=[...new Set(detail.filter(l=>/^(?:貨號|货号|型號|型号)[:： ]*/.test(txt(l[1]))).map(l=>getSku(l[1])).filter(Boolean))];
      let bgd='';
      if(fi<2&&n){
        const key=(role==='legacy'?id+':':'')+gid+':'+Number(n);
        bgd=ids.get('p-'+createHash('sha256').update(key).digest('hex').slice(0,24))||'';
      }
      let emitted=0;
      for(let l=k+1;l<end;l++){
        const d=rs[l],val=quote(d,[fi,j],l,g,form[l]);
        const priced=Object.values(g.cols).some(c=>price(d[c]));
        if(!priced&&(l>k+1||!name&&!n||detail.slice(1).some(v=>Object.values(g.cols).some(c=>price(v[c])))))continue;
        const sku=blockCode(d[0])||getSku(d[1])||firstSku||(labels.length===1?labels[0]:'');
        const desc=spec(txt(d[1]).split('外箱')[0],g.start===3&&/^(?:加\+1標籤貼|标另外算)$/.test(txt(d[2]))?d[2]:'');
        const link=!emitted?bgd:'';
        add(l,sku,name||(link?catalog.find(p=>p.code===link)?.name||'':''),desc,val,n,link);
        emitted++;
      }
      if(!emitted&&(name||n))add(k,firstSku,name,'',[],n,bgd);
      k=end-1;
    }
  }else{
    let grid=null,pre=null;
    for(let k=0;k<rs.length;k++){
      const h=rs[k];if(!h.some(Boolean))continue;
      const parts=groups(h,form[k],rs[k-1]||[]);
      const si=col(h,/^(?:(?:工廠|厂商|廠商|原|公司|产品|商品|產品|存貨|存货|[主子]|廠家)?(?:货号|貨號|料號|型號|型号|編號|编号|编码|編碼|品號|款号|款號)|SKU|款式編號|商品代碼)(?:$|\()/i);
      const ni=col(h,/^(?:款式|货物|貨物|形象|原始|商品|货品|貨品|品項|産品|產品|产品|玩具|存貨|存货|中文|新款)?(?:名稱|名称|名|品名|品名規格|商品名稱)(?:$|\(|\/)/);
      const di=col(h,/^(?:颜色规格|顏色規格|规格型号|包装尺寸|包裝尺寸|彩盒規格|彩盒规格|彩盒尺寸|尺寸|尺吋|尺码|尺碼|产品尺寸|產品尺寸|商品尺寸|包装规格|商品規格|產品規格|包装盒尺寸|型号规格|尺寸規格|單盒尺寸|原規格)/);
      const fallback=col(h,/^(?:規格|规格|端盒尺寸)/);
      if(si>=0||ni>=0){
        const active=parts.length?parts:pre&&pre.k===k-1?pre.parts:[];
        grid={si,ni,di:di>=0?di:fallback,backup:fallback,parts:active,remark:col(h,/^(?:其他备注|備註|备注)$/)};
        pre=null;continue;
      }
      if(parts.length){
        if(grid)grid.parts=parts;
        else pre={parts,k};
        continue;
      }
      if(!grid)continue;
      const {si:a,ni:bidx,di:d,parts:options,remark,backup}=grid;
      const original=txt(h[a]),name=cleanName(h[bidx]);
      let sku=code(original)||getSku(h[bidx])||getSku(h[remark])||code(original.match(/^([A-Za-z0-9][A-Za-z0-9._/-]{2,36})(?:\s|\()/)?.[1]);
      if(!sku&&!name||/^(?:备注|備注|注意|說明|小计|产品图片|物料|电话|联系人|訂購|客户|地址|總數|合計|備註|制表)/.test(name))continue;
      const details=h[d]||h[backup]||'';
      if(!options.length){
        if(h.filter(Boolean).length>=2)add(k,sku,name,spec(details),[]);
        continue;
      }
      for(const g of options){
        const values=quote(h,[fi,j],k,g,form[k]);
        if(!sku&&!values.some(Boolean)&&h.filter(Boolean).length<2)continue;
        add(k,sku,name,spec(g.tag,details),values);
      }
    }
  }
  if(rows.length>base)tabs.push([fi,gid,tab]);
  else issues.push([fi,j,0,'未辨識報價']);
 }
 audit.push([i,rows.length-first]);assert(rows.length>first,'來源無資料');
}
assert.equal(mapped.size,ids.size,'目錄原有 BGD 對應不完整');
const snapshot={version:1,hant:json('hant.json'),asOf:new Date().toISOString(),files,tabs,rows};
const raw=JSON.stringify(snapshot);
write(join(dir,'export.json'),raw);
write(join(dir,'stats.json'),JSON.stringify({audit,issues}));
console.log(JSON.stringify({files:files.length,tabs:tabs.length,rows:rows.length,withSku:rows.filter(r=>r[2]).length,bgd:mapped.size,audit,issues:issues.length,priced:rows.filter(r=>r[5]||r[6]||r[7]||r[11]||r[12]).length}));
