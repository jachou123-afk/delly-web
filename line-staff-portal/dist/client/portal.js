(() => {
  'use strict';

  const byId = id => document.getElementById(id);
  const access = byId('access-view');
  const accessTitle = byId('access-title');
  const accessDescription = byId('access-description');
  const pageError = byId('page-error');
  const login = byId('line-login');
  const apply = byId('request-access');
  const applyFeedback = byId('apply-feedback');
  const request = byId('request');
  const requestCode = byId('request-code');
  const codeFeedback = byId('code-feedback');
  const refresh = byId('refresh-session');
  const logout = byId('logout');
  const catalog = byId('catalog-view');
  const catalogTitle = byId('catalog-title');
  const modes = byId('catalog-modes');
  const inventoryUpdated = byId('inventory-updated');
  const search = byId('search');
  const stockFilter = byId('stock-filter');
  const category = byId('category');
  const categoryWrap = byId('category-wrap');
  const catalogStatus = byId('catalog-status');
  const list = byId('products');
  const retry = byId('retry-catalog');
  const loadMore = byId('load-more');
  const dialog = byId('product-dialog');
  const detailTitle = byId('detail-title');
  const detailBody = byId('detail-body');

  const categories = new Map([
    ['mini', '迷你機'], ['standard4', '標準台／大4格機'],
    ['standard-plus', '標準台以上'], ['licensed', '正版授權'],
  ]);
  const labels = { stock: '現貨庫存', mainland: '大陸直發' };
  const sessionMessages = {
    anonymous: ['申請查看權限', '用 LINE 登入送出申請。店主核准後，就能查看商品和報價。'],
    pending: ['等待管理員核准', '你的 LINE 帳號已提出申請。核准後，可在這裡查詢商品與報價。'],
    revoked: ['查詢權限已停用', '如需恢復權限，請聯絡管理員。'],
    unconfigured: ['申請查看權限', 'LINE 申請尚未啟用。'],
  };
  const amount = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 });
  const taipeiTime = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const pageSize = 36;
  const landing = new URL(location.href);
  const loginResult = landing.searchParams.get('login');
  if (loginResult) {
    landing.searchParams.delete('login');
    history.replaceState(history.state, '', landing.pathname + landing.search + landing.hash);
  }
  let mode = 'stock';
  let status = 'checking';
  let checking = false;
  let leaving = false;
  let catalogRequest = 0;
  let catalogLoaded = false;
  let products = [];
  let matches = [];
  let shown = 0;

  function element(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function feedback(message) {
    pageError.textContent = message;
    pageError.hidden = !message;
  }

  async function json(path) {
    const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) return { statusCode: response.status };
    return { statusCode: response.status, data: await response.json() };
  }

  function clearCatalog() {
    catalogRequest++;
    catalogLoaded = false;
    products = [];
    matches = [];
    shown = 0;
    list.replaceChildren();
    list.hidden = true;
    loadMore.hidden = true;
    if (dialog.open) dialog.close();
    detailTitle.replaceChildren();
    detailBody.replaceChildren();
  }

  function showSession(session, focus = false) {
    const wasApproved = status === 'approved' && !catalog.hidden;
    status = session.status;
    const approved = status === 'approved';
    modes.hidden = !approved;
    catalog.hidden = !approved;
    access.hidden = approved;
    logout.hidden = !['approved', 'pending', 'revoked'].includes(status);
    login.hidden = status !== 'anonymous';
    apply.hidden = status !== 'unconfigured';
    applyFeedback.hidden = true;

    if (approved) {
      requestCode.value = '';
      if (!wasApproved) {
        feedback('');
        if (focus) catalogTitle.focus();
        void loadCatalog();
      }
      return;
    }

    clearCatalog();
    const message = sessionMessages[status] ?? ['員工入口', '暫時無法確認登入狀態，請再試一次。'];
    accessTitle.textContent = message[0];
    accessDescription.textContent = message[1];
    requestCode.value = typeof session.requestId === 'string' ? session.requestId : '';
    request.hidden = status !== 'pending' || !requestCode.value;
    codeFeedback.textContent = '請把申請編號提供給管理員。';
    refresh.hidden = !['pending', 'error'].includes(status);
    if (focus || wasApproved) accessTitle.focus();
  }

  async function checkSession({ focus = false, initial = false } = {}) {
    if (checking || leaving) return;
    checking = true;
    refresh.disabled = true;
    apply.disabled = true;
    try {
      const { data } = await json('/api/session');
      if (!data || (data.status !== 'approved' && !Object.hasOwn(sessionMessages, data.status))) {
        throw new Error('Invalid session status');
      }
      if (leaving) return;
      const wasApproved = status === 'approved';
      if (status !== data.status || (data.status === 'approved' && catalog.hidden)) {
        showSession(data, focus || (wasApproved && data.status !== 'approved'));
      }
      if (initial && data.status === 'anonymous') {
        if (loginResult === 'failed') feedback('LINE 登入未完成，請再試一次。');
        if (loginResult === 'cancelled') feedback('已取消 LINE 登入。');
      }
    } catch {
      if (!leaving) showSession({ status: 'error' }, focus);
    } finally {
      checking = false;
      refresh.disabled = false;
      apply.disabled = false;
    }
  }

  apply.addEventListener('click', async () => {
    await checkSession();
    if (status === 'anonymous') location.assign(login.href);
    else if (status === 'unconfigured') applyFeedback.hidden = false;
  });

  function productCategories(product) {
    if (mode === 'mainland') return typeof product.category === 'string' && product.category ? [product.category] : [];
    const extra = Array.isArray(product.additionalAlbumCategories) ? product.additionalAlbumCategories : [];
    return [product.albumCategory, ...extra].filter(key => categories.has(key));
  }

  function categoryName(key) {
    return (mode === 'stock' ? categories.get(key) : key) ?? '';
  }

  function installCategories() {
    const keys = new Set(products.flatMap(productCategories));
    category.replaceChildren(new Option('全部分類', ''));
    if (!keys.size) {
      categoryWrap.hidden = true;
      return;
    }
    const order = mode === 'stock' ? [...categories.keys()].filter(key => keys.has(key)) :
      [...keys].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    category.append(...order.map(key => new Option(categoryName(key), key)));
    categoryWrap.hidden = false;
  }

  function updateStockTime(raw) {
    const received = typeof raw === 'string' ? Date.parse(raw) : NaN;
    inventoryUpdated.hidden = mode !== 'stock' || !Number.isFinite(received);
    inventoryUpdated.textContent = inventoryUpdated.hidden ? '' : '庫存更新 ' + taipeiTime.format(received) + '（台灣時間）';
  }

  async function loadCatalog() {
    if (status !== 'approved' || leaving) return;
    clearCatalog();
    const requestNumber = catalogRequest;
    catalogTitle.textContent = labels[mode];
    byId('stock-filter-wrap').hidden = mode !== 'stock';
    categoryWrap.hidden = true;
    inventoryUpdated.hidden = true;
    retry.hidden = true;
    catalogStatus.textContent = '正在載入商品…';
    search.disabled = true;
    stockFilter.disabled = true;

    try {
      const response = await json(mode === 'stock' ? '/api/catalog' : '/api/catalog?mode=mainland');
      if (requestNumber !== catalogRequest || leaving) return;
      if (response.statusCode === 401 || response.statusCode === 403) {
        const current = await json('/api/session');
        if (requestNumber !== catalogRequest || leaving) return;
        if (current.data?.status !== 'approved') {
          showSession(Object.hasOwn(sessionMessages, current.data?.status) ? current.data : { status: 'error' }, true);
          return;
        }
      }
      if (!Array.isArray(response.data?.products)) throw new Error('Invalid catalog');
      products = response.data.products.filter(product => product &&
        typeof product.sku === 'string' && typeof product.name === 'string' && typeof product.unit === 'string');
      catalogLoaded = true;
      installCategories();
      updateStockTime(response.data.inventoryUpdatedAt);
      renderResults();
    } catch {
      if (requestNumber !== catalogRequest || leaving) return;
      catalogStatus.textContent = '暫時無法讀取商品，請再試一次。';
      retry.hidden = false;
    } finally {
      if (requestNumber === catalogRequest) {
        search.disabled = !catalogLoaded;
        stockFilter.disabled = !catalogLoaded;
      }
    }
  }

  function knownQuantity(product) {
    return Number.isSafeInteger(product.availableQuantity) && product.availableQuantity >= 0;
  }

  function matchesStock(product, filter) {
    if (mode !== 'stock' || filter === 'any') return true;
    return knownQuantity(product) && (filter === 'available' ? product.availableQuantity > 0 : product.availableQuantity === 0);
  }

  function normalize(value) {
    return value.normalize('NFKC').toLocaleLowerCase('zh-TW');
  }

  function renderResults() {
    if (!catalogLoaded) return;
    const terms = normalize(search.value).trim().split(/\s+/).filter(Boolean);
    const filter = stockFilter.value;
    matches = products.filter(product => {
      const keys = productCategories(product);
      const fields = normalize([product.sku, product.name, product.variant, ...keys.map(categoryName)].join(' '));
      return matchesStock(product, filter) && (!category.value || keys.includes(category.value)) &&
        terms.every(term => fields.includes(term));
    });

    const stockLabel = { available: '有貨商品', 'sold-out': '沒貨商品', any: '商品' };
    const noun = mode === 'stock' ? stockLabel[filter] : '商品';
    catalogStatus.textContent = `共 ${amount.format(matches.length)} 款${noun}`;
    if (mode === 'stock' && filter !== 'any' && products.length && !products.some(knownQuantity)) {
      catalogStatus.textContent = '庫存暫無同步資料，可切換「全部庫存」查看商品。';
    }
    shown = 0;
    list.replaceChildren();
    appendProducts();
  }

  function safeMedia(path) {
    return typeof path === 'string' && /^\/api\/catalog\/media\/[a-f0-9]{64}$/.test(path) ? path : '';
  }

  function picture(path, description, thumbnail = false) {
    const frame = element('span', thumbnail ? 'picture thumbnail' : 'picture');
    const source = safeMedia(path);
    if (!source) {
      frame.textContent = '無圖片';
      return frame;
    }
    const image = element('img');
    image.alt = description;
    image.loading = 'lazy';
    image.decoding = 'async';
    image.addEventListener('error', () => { frame.textContent = '圖片無法載入'; }, { once: true });
    image.src = source;
    frame.append(image);
    return frame;
  }

  function price(value) {
    return Number.isFinite(value) && value >= 0 ? 'NT$' + amount.format(value) : '請洽詢';
  }

  function mainlandPrice(product) {
    const raw = typeof product.price === 'string' ? product.price.replaceAll(',', '') : '';
    const value = /^\d{1,12}(?:\.\d{1,2})?$/.test(raw) ? Number(raw) : NaN;
    return Number.isFinite(value) ? `${price(value)}／${product.unit}` : '請洽詢';
  }

  function packLabel(product) {
    return Number.isSafeInteger(product.pack) && product.pack > 0 ? `${amount.format(product.pack)} ${product.unit}／箱` : '未提供';
  }

  function availableLabel(product) {
    return knownQuantity(product) ? `${amount.format(product.availableQuantity)} ${product.unit}` : '未同步';
  }

  function stockTiers(product) {
    return Array.isArray(product.tiers) ? product.tiers.filter(item => item && typeof item === 'object') : [];
  }

  function productMeta(product) {
    return [product.sku, ...productCategories(product).map(categoryName)].join(' · ');
  }

  function metrics(entries) {
    const definition = element('dl', 'row-summary');
    for (const [label, value] of entries) {
      const metric = element('div');
      metric.append(element('dt', undefined, label), element('dd', undefined, value));
      definition.append(metric);
    }
    return definition;
  }

  function productRow(product) {
    const container = element('li', 'product-row');
    const open = element('button', 'item-button');
    open.type = 'button';
    open.setAttribute('aria-haspopup', 'dialog');
    const identity = element('span', 'item-identity');
    identity.append(element('span', 'product-meta', productMeta(product)), element('span', 'product-name', product.name));
    open.append(picture(product.image, '', true), identity);
    open.addEventListener('click', () => showProduct(product));
    let entries;
    if (mode === 'stock') {
      const tier = stockTiers(product).find(item => !item.consult && Number.isFinite(item.unitPrice) && Number.isSafeInteger(item.quantity));
      const quote = tier ? `${price(tier.unitPrice)}／${product.unit}（${amount.format(tier.quantity)} ${product.unit}）` : '請洽詢';
      entries = [['單價', quote], ['庫存', availableLabel(product)]];
    } else {
      entries = [['批發單價', mainlandPrice(product)], ['箱入數', packLabel(product)]];
    }
    container.append(open, metrics(entries));
    return container;
  }

  function appendProducts() {
    const next = matches.slice(shown, shown + pageSize);
    if (next.length) list.append(...next.map(productRow));
    shown += next.length;
    list.hidden = !shown;
    loadMore.hidden = shown >= matches.length;
  }

  function tierTable(product) {
    const table = element('table', 'price-table');
    table.append(element('caption', undefined, '報價'));
    const head = table.createTHead().insertRow();
    for (const label of ['數量', '單價', '備註']) {
      const cell = element('th', undefined, label);
      cell.scope = 'col';
      head.append(cell);
    }
    const body = table.createTBody();
    for (const tier of stockTiers(product)) {
      const row = body.insertRow();
      const quantity = !tier.consult && Number.isSafeInteger(tier.quantity) ? `${amount.format(tier.quantity)} ${product.unit}` : '請洽詢';
      row.append(element('td', undefined, quantity), element('td', undefined, price(tier.unitPrice)), element('td', undefined, tier.note || '—'));
    }
    return table;
  }

  function showProduct(product) {
    if (status !== 'approved') return;
    detailTitle.textContent = product.name;
    const meta = element('p', 'product-meta', productMeta(product));
    const gallery = element('div', 'detail-gallery');
    const extra = Array.isArray(product.galleryImages) ? product.galleryImages : [];
    const images = [...new Set([product.image, ...extra].filter(safeMedia))];
    gallery.append(...(images.length ? images : ['']).map((path, i) => picture(path, `${product.name}圖 ${i + 1}`)));
    const details = element('dl', 'detail-specs');
    const specs = Array.isArray(product.specs) ? product.specs : [];
    const leading = mode === 'stock' ? [{ label: '現貨庫存', value: availableLabel(product) }] : [
      { label: '批發單價', value: mainlandPrice(product) }, { label: '箱入數', value: packLabel(product) },
    ];
    for (const spec of [...leading, ...specs]) {
      if (spec && typeof spec.label === 'string' && typeof spec.value === 'string') {
        details.append(element('dt', undefined, spec.label), element('dd', undefined, spec.value));
      }
    }
    detailBody.replaceChildren(meta, gallery, details);
    if (mode === 'stock' && stockTiers(product).length) detailBody.append(tierTable(product));
    dialog.showModal();
  }

  modes.addEventListener('click', event => {
    const button = event.target.closest('button[data-mode]');
    const next = button?.dataset.mode;
    if (!next || next === mode || !Object.hasOwn(labels, next) || status !== 'approved') return;
    mode = next;
    for (const tab of modes.querySelectorAll('button')) tab.setAttribute('aria-pressed', String(tab === button));
    void loadCatalog();
  });
  search.addEventListener('input', renderResults);
  stockFilter.addEventListener('change', renderResults);
  category.addEventListener('change', renderResults);
  loadMore.addEventListener('click', appendProducts);
  retry.addEventListener('click', loadCatalog);
  dialog.addEventListener('close', () => { if (!dialog.open) detailBody.replaceChildren(); });
  refresh.addEventListener('click', () => checkSession({ focus: true }));
  byId('copy-code').addEventListener('click', async () => {
    if (!requestCode.value) return;
    try {
      await navigator.clipboard.writeText(requestCode.value);
      codeFeedback.textContent = '已複製，請提供給管理員。';
    } catch {
      requestCode.focus();
      requestCode.select();
      codeFeedback.textContent = '已選取編號，可手動複製。';
    }
  });

  logout.addEventListener('click', async () => {
    leaving = true;
    logout.disabled = true;
    feedback('');
    try {
      const response = await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
      if (!response.ok) throw new Error('Logout failed');
      clearCatalog();
      location.replace('/');
    } catch {
      leaving = false;
      logout.disabled = false;
      feedback('登出未完成，請再試一次。');
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && ['approved', 'pending', 'revoked'].includes(status)) void checkSession();
  });
  window.addEventListener('pagehide', () => {
    if (status === 'approved') {
      clearCatalog();
      catalog.hidden = true;
    }
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) void checkSession();
  });
  window.setInterval(() => {
    if (!document.hidden && ['approved', 'pending', 'revoked'].includes(status)) void checkSession();
  }, 60_000);
  void checkSession({ initial: true });
})();
