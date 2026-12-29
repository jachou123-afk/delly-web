// 店主報價資料使用獨立的私人儲存路徑。
const key = 'quote-search/v1/current.json';
const headers = { 'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff', 'Content-Type':'application/json; charset=utf-8' };
const fail = (message,status) => Response.json({error:message},{headers,status});
const integer = (n,max) => Number.isSafeInteger(n) && n>=0 && n<max;
const cell = (s,len) => typeof s==='string' && s.length<=len && !/[\u0000-\u001f]/.test(s);
export function validQuotes(data){
  const {version,asOf,files,tabs,rows,hant}=data||{};
  if(version!==1||typeof asOf!=='string'||!Number.isFinite(Date.parse(asOf))||Date.parse(asOf)>Date.now()+300000||
      !Array.isArray(files)||!files.length||files.length>500||!Array.isArray(tabs)||!tabs.length||!Array.isArray(rows)||!rows.length||rows.length>180000||
      !hant||typeof hant!=='object'||Object.keys(hant).length>5000||!Object.entries(hant).every(([k,v])=>k.length===1&&cell(v,1)))return false;
  if(Object.keys(data).some(k=>!['version','asOf','files','tabs','rows','hant'].includes(k)))return false;
  return files.every(a=>Array.isArray(a)&&a.length===3&&/^[\w-]{20,100}$/.test(a[0])&&cell(a[1],220)&&integer(a[2],2))
   && tabs.every(a=>Array.isArray(a)&&a.length===3&&integer(a[0],files.length)&&integer(a[1],2**32)&&cell(a[2],190))
   && rows.every(a=>Array.isArray(a)&&(a.length===11||a.length===13)&&integer(a[0],tabs.length)&&integer(a[1],10000000)&&a[1]>0&&
     cell(a[2],64)&&cell(a[3],140)&&cell(a[4],80)&&a.slice(5,9).concat(a.slice(11)).every(v=>cell(v,26)&&(!v||/^\d{1,6}(?:\.\d+)?$/.test(v)))&&
     cell(a[9],12)&&(!a[9]||/^\d+$/.test(a[9]))&&cell(a[10],40)&&(!a[10]||/^BGD-[A-Z0-9-]+$/.test(a[10])));
}

// 異動範圍以站內既有的檔案識別碼為準，不以檔名相似度判定。
export function acceptsSourceUpdate(prev, next, confirm) {
  const shrinking = prev.files.length===57;
  if(shrinking && confirm!=='retain-four-v1')return false;
  if(!shrinking && prev.files.length!==4)return false;
  if(next.files.length!==4 || new Set(next.files.map(x=>x[0])).size!==4)return false;
  const roles=[/^no2\s*半自動\s*-\s*採購報價彙整表BGD$/, /^半自動\s*-\s*採購報價彙整表BGD$/, /^codex-生成報價$/i, /^祕密報價單/];
  if(next.files.some(([id,name,xls],i)=>xls||id!==prev.files[i][0]||!roles[i].test(name)||!roles[i].test(prev.files[i][1])))return false;
  const summary=x=>{
    const count=[0,0,0,0],priced=[0,0,0,0],catalog=new Set();
    for(const r of x.rows){
      const f=x.tabs[r[0]][0];if(f>=4)continue;
      count[f]++;
      if(r[5]||r[6]||r[7]||r[8]||r[11]||r[12])priced[f]++;
      if(r[10])catalog.add(r[10]);
    }
    return {count,priced,catalog};
  };
  const a=summary(prev),b=summary(next);
  return b.count.every((n,i)=>n>0&&n>=a.count[i]*0.90&&b.priced[i]>=a.priced[i]*0.90)
    && [...a.catalog].every(id=>b.catalog.has(id));
}
export async function quotesResponse(request, env, owner){
  if(!owner)return fail('僅限店主帳號。',403);
  const bucket=env.STOCK_MEDIA;
  if(!bucket)return fail('雲表儲存區未連線。',503);
  const method=request.method;
  if(method==='GET'||method==='HEAD'){
    const obj=method==='HEAD'?await bucket.head(key):await bucket.get(key);
    if(!obj)return fail('尚未匯入報價。',404);
    return new Response(method==='HEAD'?null:obj.body,{headers:{...headers,ETag:obj.httpEtag,'X-Quote-Count':obj.customMetadata?.rows||''}});
  }
  if(method!=='PUT')return fail('不支援此操作。',405);
  if(request.headers.get('Origin')!==new URL(request.url).origin||request.headers.get('X-Quote-Import')!=='v1'||
    !/^application\/json\b/.test(request.headers.get('Content-Type')||''))return fail('請使用本站匯入工具。',403);
  const size=Number(request.headers.get('Content-Length'));
  if(!Number.isSafeInteger(size)||size<=0||size>12582912)return fail('資料大小不符。',413);
  const old=await bucket.head(key);
  if(old?request.headers.get('If-Match')!==old.httpEtag:request.headers.get('If-None-Match')!=='*')return fail('資料已更新，請重新讀取。',412);
  const bytes=await request.arrayBuffer();
  if(bytes.byteLength!==size)return fail('未完整傳輸。',400);
  let data;
  try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{return fail('檔案格式有誤。',400)}
  if(!validQuotes(data))return fail('報價欄位驗證未通過。',422);
  if(old){
    if(Date.parse(old.customMetadata?.asOf)>=Date.parse(data.asOf))return fail('資料較舊，保留前次資料。',409);
    const prior=await bucket.get(key);
    if(!prior||prior.httpEtag!==old.httpEtag)return fail('另有更新，請重新讀取。',412);
    const current=await prior.json();
    if(!acceptsSourceUpdate(current,data,request.headers.get('X-Quote-Source-Change')))
      return fail('來源變動、未確認縮減範圍或資料不全。保留前次資料。',409);
  }else if(data.files.length!==4||!acceptsSourceUpdate(data,data,null)){
    return fail('限指定的四份報價單。',409);
  }
  const meta={asOf:data.asOf,rows:String(data.rows.length),files:String(data.files.length)};
  const obj=await bucket.put(key,bytes,{onlyIf:old?{etagMatches:old.etag}:{etagDoesNotMatch:'*'},customMetadata:meta,httpMetadata:{contentType:'application/json'}});
  if(!obj)return fail('另有更新，請重新讀取。',412);
  return Response.json(meta,{headers:{...headers,ETag:obj.httpEtag}});
}
