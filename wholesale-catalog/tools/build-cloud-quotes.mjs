// Read-only adapters for the owner's private price index. No procurement costs/BOMs are exported.
import {readFileSync as read,writeFileSync as write,existsSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
const dir=process.argv[2];assert(dir,'Pass a private inputs directory outside the Site.');
const json=p=>JSON.parse(read(join(dir,p),'utf8'));
const books=json('inputs.json'), catalog=JSON.parse(read(new URL('../dist/client/catalog-data.js',import.meta.url),'utf8').split(/=\s*(?=\[)/).slice(1).join('=').replace(/;\s*$/,''));
const ids=new Map(catalog.map(p=>[p.id,p.code]));
const txt=v=>String(v??'').normalize('NFKC').trim().replace(/\s+/g,' ');
const safe=(s,n=88)=>{let v=txt(s);return /https?:|[<>@]|(?:\+?886|09\d{2})[\s-]?\d{3}[\s-]?\d{3}|電話|手机|手機|地址|聯絡|聯繫|供應商|微信|成本|運費|进价|進價|運價|到岸|到手|單價|出廠|批发价|[¥￥]|人民幣|元[/／]|[0-9]元|rmb|^\s*#(?:N\/A|REF|VALUE|DIV|ERROR)/i.test(v)?'':v.slice(0,n)};
const price=v=>{let s=txt(v).replace(/^(?:NT\$|\$)/i,'').replaceAll(',','');return /^\d{1,6}(?:\.\d+)?$/.test(s)&&Number(s)>0?s:''};
const code=v=>{let s=safe(v,55).replace(/^(?:货号|貨號|型號|型号|編號|编号)[: ]*/,'').trim();return /^(?=.*\d)[#A-Za-z0-9_./+() -]{2,52}$/.test(s)&&!(/^(?:no[. ]?\d+|\d{1,4}\/\d{1,2}(?:\/\d{1,4})?|0+|\d{1,2}[-.]\d{1,2}月)$/i.test(s))?s:''};
const getSku=v=>{let s=txt(v);return code(s.match(/(?:貨號|货号|型號|型号|款號|款号|編號|编号)[: ]*([a-zA-Z0-9][A-Za-z0-9._+/-]{1,45})/i)?.[1]||s.match(/\bFF[- ]?\d{5,8}\b/i)?.[0])};
const no=v=>txt(v).match(/^no[. ]*\s*(\d{1,8})$/i)?.[1]||'';
const validName=v=>{let t=safe(v,105);return /[\u3400-\u9fffA-Za-z]/.test(t)&&!/^([Nn][Oo]\.?\d+|[0-9.]+(cm|公分|kg)|品名|序號|名稱|[產产]品名[稱称]|合[計计]|日期|[圖图]片|備註|客戶|客人|貨號|商品名稱|補充說明|無|未提供|尺寸|#REF!|品號|小計|總計|空白)$/i.test(t)?t:''};
const cleanName=s=>validName(txt(s).split(/(?:是|[:：])?[\d.]+\s*元[,一/]|是\[烟花\]|[，,。]一箱|[，,。]每箱|[（(]進價/)[0]);
const pct=(row,v)=>row.findIndex(c=>new RegExp('^(?:報價|报价|毛利|售價)?'+v+'(?:\\.0+)?%(?:報價|报价|毛利|售價|[(]|台幣|$)').test(txt(c).replace(/\s/g,'')));
const hdr=(row,re)=>row.findIndex(c=>re.test(txt(c).replace(/\s/g,'')));
const alias=existsSync(join(dir,'labels.json'))?json('labels.json'):[];
const files=[],tabs=[],rows=[],audit=[],map=new Set(),dupes=new Set(),empty=[];
const col=(row,re)=>row[hdr(row,re)]||'';
for(const b of books){
 const {i,id,s,label}=b;
 if(b.skip)continue;
 assert(existsSync(join(dir,'wb'+i+'.json')),'Missing input '+i);
 let fi=files.length,first=rows.length;files.push([id,label,b.xlsx?1:0]);
 for(let [j,rs] of json('wb'+i+'.json')){
  const [gid,tab]=s[j],ti=tabs.length,start=rows.length;
  tabs.push([fi,gid,tab]);let seen=new Set();
  const add=(r,sku,name,spec,p10,p15,p20,direct,num='',bgd='')=>{
   if(!sku&&!name)return;
   if(!name&&(!sku||/^\d{1,3}$/.test(sku)))return;
   if(sku&&/^\d{10,12}$/.test(sku)&&(sku.startsWith('09')||sku.startsWith('1')))sku='';
   if(!name&&!sku)return;
   if(!Number.isInteger(r)||r<1)return;
   if(b.xlsx&&/^\d+\.0$/.test(sku))sku=sku.slice(0,-2);
   let a=alias.find(v=>v[0]===id&&v[1]===gid&&v[2]===r&&v[3]===name&&v[4]===spec);
   if(a&&!sku)sku=code(a[5]);
   let item=[ti,r,sku,name,spec,price(p10),price(p15),price(p20),price(direct),num,bgd];
   const key=JSON.stringify(item);if(seen.has(key))return;seen.add(key);
   rows.push(item);if(bgd){if(map.has(bgd))dupes.add(bgd);map.add(bgd)}
  };
  let grid;
  for(let k=0;k<rs.length;k++){
   let h=rs[k];if(!h.length)continue;
   let ten=pct(h,10),fif=pct(h,15),tw=pct(h,20),n=no(h[0]),multi=ten>=0&&fif>=0;
   if(ten<0&&fif>0&&tw>0&&h[fif-1]==='0.1')ten=fif-1;
   let single=hdr(h,/^(報價|報價10%|報價\(空運\)|報價\(台幣\)|報價NT|售價\(台幣\))$/);
   let si=hdr(h,/^(?:(?:工廠|厂商|廠商|原|公司|产品|商品|產品|存貨|存货|[主子]|廠家)?(?:货号|貨號|料號|型號|型号|編號|编号|编码|編碼|品號|款号|款號)|SKU|款式編號|商品代碼)(?:$|\()/i);
   let ni=hdr(h,/^(?:款式|货物|貨物|形象|原始|商品|货品|貨品|品項|産品|產品|产品|玩具|存貨|存货|中文|新款)?(?:名稱|名称|名|品名|品名規格|商品名稱)(?:$|\(|\/)/);
   if(ni<0&&h.includes('8寸名'))ni=h.indexOf('8寸名');if(ni<0&&h.includes('款式')&&multi)ni=h.indexOf('款式');if(ni<0&&h.includes("子编码"))ni=h.indexOf("子编码");
   let di=hdr(h,/^(?:包装尺寸|包裝尺寸|彩盒規格|彩盒规格|彩盒尺寸|尺寸|尺吋|規格|规格|尺码|产品尺寸|產品尺寸|商品尺寸|包装规格|商品規格|包装盒尺寸|型号规格|尺寸規格)/);
   let next=rs[k+1]||[], prev=rs[k-1]||[];
   if((ten===2||ten===3)&&fif>=3&&ni<0&&si<0&&!b.xlsx&&/進價|成本/.test(h.join(" "))){
     grid=null;let nn=n||no(next[0]);let summary=rs.slice(k+1,k+6);
     let end=summary.findIndex(l=>pct(l,10)===2);if(end>=0)summary=summary.slice(0,end);
     const skus=Array.from(new Set(summary.map(l=>getSku(l[1])).filter(Boolean)));
     let sku=code(next[0])||getSku(h[1])||(skus.length===1?skus[0]:'');
     if(b.mode&&/^貨號/.test(txt(summary[3]?.[1])))sku=getSku(summary[3][1])||getSku(h[1]);
     else if(skus.length>1)sku='';
     let bgd='';if(n&&b.mode){let key=(b.mode==='legacy'?id+':':'')+gid+':'+Number(n);let hash='p-'+createHash('sha256').update(key).digest('hex').slice(0,24);bgd=ids.get(hash)||'';}
     let name=cleanName(h[1]);if(!name&&bgd)name=catalog.find(v=>v.code===bgd)?.name||'';
     add(k+1,sku,name,safe(txt(next[1]).split('外箱')[0],68),next[ten],next[fif],next[tw],'',nn,bgd);
     if(!b.mode)for(let v=k+2;v<Math.min(k+90,rs.length);v++){
       const sub=rs[v];if(!price(sub[ten])&&!price(sub[fif])&&!price(sub[tw]))break;
       if(no(sub[0])&&no(sub[0])!==nn)break;
       add(v+1,code(sub[0])||getSku(sub[1])||sku,name,safe(sub[1],68),sub[ten],sub[fif],sub[tw],'',nn)
     }
     continue;
   }
   if(single>0&&(ni<0&&si<0||b.layout==='same')&&h.slice(single+1,single+4).some(c=>/進價|进价|成本|重量|RMB/i.test(c))){
     grid=null;
     const same=b.layout==='same'||(n&&b.layout==='hybrid')||txt(h[single-2])==='編號';
     let nameIdx=single-(txt(h[single-1])==='裝箱規格'?2:1),base=same?h:prev;
     let name=cleanName(base[nameIdx])||cleanName(base[2])||cleanName(h[nameIdx]);
     let number=n||no(prev[0])||txt(prev[0]).match(/^N(\d+)$/i)?.[1]||'';
     let sku=getSku(base.join(' '))||getSku(h.slice(0,single).join(' '));let added=0;
     for(let u=k+1;u<Math.min(rs.length,k+35);u++){
       let l=rs[u];if(l[single]==='報價'||no(l[0])||/進價/.test(l[single+1]||''))break;
       if(!price(l[single])){if(added)break;continue}
       let sc=sku||getSku(l[nameIdx])||(txt(h[single-2])==='編號'?code(l[single-2]):'');
       let label=safe(l[nameIdx],60);
       if(txt(h[single])==='報價(空運)'){
         for(let [m,typ] of [[0,'空運'],[1,'海運']])if(price(l[single+m]))add(same?k+1:k,sc,name,typ+' '+label,'','','',l[single+m],number);
       }else add(same?k+1:k,sc,name,label,l[ten],l[fif],l[tw],ten===single?'':l[single],number);
       added++;
     }continue;
   }
   if((ni>=0||si>=0||(b.xlsx&&multi&&h.some(c=>/图片|圖片/.test(c))))&&(si>=0||multi||h.some(c=>/图|圖|價格|价格|尺寸|成本|单价|單價|規格|款式/.test(c)))){
     grid={si,ni,di,ten,fif,tw,single};continue;
   }
   if(!grid&&h.length>=4&&/^\s*[¥￥]\s*\d/.test(h[3])&&/寸/.test(h[0]))add(k+1,'',cleanName(h[0]),'','','','','');
   if(!grid)continue;
   let g=grid,sku=code(h[g.si])||getSku(h[g.ni])||code(txt(h[g.si]).match(/^([A-Za-z0-9][A-Za-z0-9._/-]{2,36})/)?.[1]);
   let name=cleanName(h[g.ni]);
   if(!name&&!sku&&g.ten>=0&&price(h[g.ten])&&h.some(t=>Number(t)>0)&&(b.xlsx||txt(rs[0]?.[g.ni])==='款式'))name=safe(tab,55)+'（圖款，請看原表）';if(!name&&txt(h[g.si]).includes('QZ'))name=cleanName(h[g.si]);if(!name&&g.si>=0&&!sku&&(g.ni<0||txt(rs[0]?.[g.ni])==='子编码')&&/[\u3400-\u9fff]/.test(h[g.si]||''))name=cleanName(h[g.si]);
   if((!name&&!sku)||/^(备注|備注|注意|說明|小计|产品图片|物料|电话|联系人|訂購|客户|地址|總數|合計|備註|制表)/.test(name))continue;
   if(!sku&&!price(h[g.ten])&&!price(h[g.fif])&&h.filter(Boolean).length<2)continue;
   add(k+1,sku,name,safe(h[g.di],62),h[g.ten],h[g.fif],h[g.tw],g.single>=0&&!b.xlsx?h[g.single]:'');
  }
  if(start===rows.length&&rs.some(r=>r.some(Boolean)))empty.push([i,j,rs.length]);
 }
 audit.push([i,rows.length-first]);
}
assert.equal(dupes.size,0,'Duplicate live reference');assert.equal(map.size,ids.size,'Incomplete catalog mapping');
const snapshot={version:1,hant:json('hant.json'),asOf:new Date().toISOString(),files,tabs,rows};
const raw=JSON.stringify(snapshot);
write(join(dir,'export.json'),raw);
write(join(dir,'stats.json'),JSON.stringify({audit,empty,dupes:[...dupes]}));
console.log(JSON.stringify({files:files.length,tabs:tabs.length,rows:rows.length,withSku:rows.filter(r=>r[2]).length,bgd:map.size,dupes:dupes.size,empty:empty.length,size:Buffer.byteLength(raw),gzip:gzipSync(raw).length}));
