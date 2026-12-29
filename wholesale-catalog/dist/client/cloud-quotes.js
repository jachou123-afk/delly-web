(() => {
  'use strict';
  function el(tag, css, text) {
    const n=document.createElement(tag); if(css)n.className=css;
    if(text!=null)n.textContent=text; return n;
  }
  function launch({input,controls,rerender,linked}) {
    const toolbar=el('div','source-bar'),toggle=el('button','source-toggle','雲端報價'),
      info=el('span','source-info','讀取雲端報價中…'),panel=el('section','source-panel'),
      head=el('div','source-head'),title=el('h2','','雲端報價'),filter=el('select'),
      note=el('p','source-note'),results=el('ol','source-list'),more=el('button','source-more','再顯示 30 筆');
    toggle.type=more.type='button';
    filter.setAttribute('aria-label','篩選報價單');
    title.id='source-title';panel.setAttribute('aria-labelledby',title.id);
    panel.id='source-results';toggle.setAttribute('aria-controls',panel.id);
    panel.hidden=toolbar.hidden=true;
    head.append(title,filter);panel.append(head,note,results,more);toolbar.append(toggle,info);
    controls.after(toolbar,panel);
    let priced=0,all=[],books=[],tabs=[],hant={},cached=[],count=0,timer,open=new URLSearchParams(location.search).get('quotes')==='1';
    const fmt=n=>n.toLocaleString('zh-TW');
    const norm=v=>v.normalize('NFKC').toLowerCase().replace(/[\s._‐‑–—\-／/，,、()]+/g,'').replace(/[\u3400-\u9fff]/g,c=>hant[c]||c).replace(/臺/g,'台');
    function sourceLink(r){
      const [f,g]=tabs[r[0]], [id,,excel]=books[f];
      return excel?'https://drive.google.com/open?id='+encodeURIComponent(id):
        'https://docs.google.com/spreadsheets/d/'+encodeURIComponent(id)+'/edit#gid='+g+'&range=A'+r[1];
    }
    function item({r}) {
      const [f,,tab]=tabs[r[0]], [,label,xls]=books[f];
      const li=el('li','source-item'),main=el('div','source-main'),price=el('div','source-prices');
      const meta=el('div','source-meta');
      if(r[2])meta.append(el('b','source-sku',r[2]));
      if(r[10])meta.append(el('span','',r[10]));
      if(r[9])meta.append(el('span','','NO.'+r[9]));
      const href=el('a','source-link',xls?'開啟 Excel':'原表第 '+r[1]+' 列');
      href.href=sourceLink(r);href.target='_blank';href.rel='noopener noreferrer';
      main.append(meta,el('h3','',r[3]||'品名見原表'));
      if(r[4])main.append(el('div','source-variant',r[4]));
      main.append(el('small','source-origin',label+' · '+tab+(xls?' · 約第 '+r[1]+' 列':'')));
      for(const [j,k] of [[12,'5%'],[5,'10%'],[11,'13%'],[6,'15%'],[7,'20%'],[8,'原報價']]){
        if(!r[j])continue;
        const v=el('span');v.append(el('small','',k),el('b','','NT$'+Number(r[j]).toLocaleString('zh-TW',{maximumFractionDigits:2})));
        price.append(v);
      }
      if(!price.childElementCount)price.append(el('span','source-pending','報價待確認'));
      li.append(main,price,href);return li;
    }
    function append() {
      let end=Math.min(cached.length,count+30);
      const frag=document.createDocumentFragment();while(count<end)frag.append(item(cached[count++]));
      results.append(frag);more.hidden=count===cached.length;
      more.textContent='再顯示 '+Math.min(cached.length-count,30)+' 筆';
    }
    function draw() {
      const q=input.value.trim(), f=filter.value;
      panel.hidden=!(open||q||f);
      toggle.setAttribute('aria-expanded',String(!panel.hidden));
      toggle.textContent=panel.hidden?'瀏覽雲端報價':'收合雲端報價';
      if(panel.hidden)return;
      const key=norm(q),parts=q.split(/\s+/).map(norm).filter(Boolean);
      let exact=[],others=[];
      for(const obj of all){
        if(f&&obj.f!==f)continue;
        if(key&&(key===obj.sku||key===obj.bgd)){exact.push(obj);continue}
        if(!parts.length||parts.every(k=>obj.text.includes(k)))others.push(obj);
      }
      cached=exact.concat(others);count=0;
      title.textContent='雲端報價 · '+fmt(cached.length)+' 筆';
      note.textContent=cached.length?(exact.length?'貨號完全相符 '+fmt(exact.length)+' 筆優先。':'')+'同款依來源及規格分列。百分比依原表欄名顯示，點選列號可核對當時的報價。':'查無符合資料，請試試部分貨號或切換報價單。';
      results.replaceChildren();append();
    }
    function delayed() {
      clearTimeout(timer);timer=setTimeout(draw,125);
    }
    more.addEventListener('click',append);
    filter.addEventListener('change',()=>{open=true;draw()});
    toggle.addEventListener('click',()=>{open=panel.hidden;if(!open){filter.value='';panel.hidden=true;toggle.textContent='瀏覽雲端報價';toggle.setAttribute('aria-expanded','false');return}draw()});
    async function init(){
      const res=await fetch('/api/owner/quotes',{credentials:'same-origin',cache:'no-store'});
      if(res.status===403||res.status===401)return;
      toolbar.hidden=false;
      if(!res.ok)throw Error('unavailable');
      const data=await res.json();
      if(data.version!==1||!Array.isArray(data.rows))throw Error('schema');
      books=data.files;tabs=data.tabs;hant=data.hant;
      const labels=tabs.map(([f,,t])=>norm(books[f][1]+' '+t)),totals=books.map(()=>0);
      all=data.rows.map(r=>{
        const [f]=tabs[r[0]];totals[f]++;if(r[5]||r[6]||r[7]||r[8]||r[11]||r[12])priced++;
        const sku=norm(r[2]),bgd=norm(r[10]);
        const text=[sku,norm(r[3]),norm(r[4]),bgd,r[9]?'no'+r[9]:'',labels[r[0]]].join('|');
        if(r[10])linked.set(r[10],{sku:r[2],href:sourceLink(r),searchText:r[2]+' '+r[3]+' '+(r[9]?'no'+r[9]:'')});
        return {r,sku,bgd,text,f:String(f)};
      });
      filter.add(new Option('全部報價單（'+books.length+' 份）',''));
      books.forEach(([,label],i)=>filter.add(new Option(label+' · '+fmt(totals[i]),String(i))));
      input.placeholder='搜尋品名、廠商貨號或 BGD 編號';
      input.setAttribute('aria-label',input.placeholder);
      const d=new Date(data.asOf).toLocaleDateString('zh-TW',{timeZone:'Asia/Taipei'});
      info.textContent=books.length+' 份原表 · '+fmt(all.length)+' 筆紀錄 · '+fmt(priced)+' 筆有報價 · '+d+' 同步';
      input.addEventListener('input',delayed);
      const params=new URLSearchParams(location.search);
      if(!input.value&&params.has('sku')&&params.get('mode')!=='stock')input.value=params.get('sku').slice(0,96);
      draw();rerender();
    }
    init().catch(()=>{toolbar.hidden=false;info.textContent='雲端報價暫時無法載入，原目錄仍可使用。';toggle.hidden=true});
  }
  window.mountCloudQuotes=launch;
})();
