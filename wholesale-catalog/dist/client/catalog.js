(() => {
  'use strict';

  const products = window.catalogProducts;
  const app = document.querySelector('#app');
  const notice = document.querySelector('#notice');
  const inquiry = document.querySelector('#inquiry');
  const inquiryCartons = document.querySelector('#inquiry-cartons');
  const inquiryMessage = document.querySelector('#inquiry-message');
  const inquiryStatus = document.querySelector('#inquiry-status');
  const quoteTools = window.catalogQuoteTools;
  const quoteDraft = document.querySelector('#quote-draft');
  const quoteDraftMessage = document.querySelector('#quote-draft-message');
  const quoteDraftStatus = document.querySelector('#quote-draft-status');
  const copyDraftCard = document.querySelector('#copy-draft-card');
  const stockCardPreview = document.querySelector('#stock-card-preview');
  const viewParams = new URLSearchParams(location.search);
  const productId = viewParams.get('p');
  const stockMode = !productId && viewParams.get('mode') === 'stock';
  const siteTitle = document.title;
  const latestDate = products.map((product) => product.date).sort().at(-1);
  const ordered = [...products].sort((a, b) => b.date.localeCompare(a.date));
  const oldestFirst = [...ordered].sort((a, b) => a.date.localeCompare(b.date));
  const categoryOrder = ['正版帶雷標', '玩具', '生活用品', '車模與遙控車', '吊飾與掛件', '娃娃與毛絨', '3C與小家電', '工具與戶外'];
  const availableCategories = new Set(products.map((product) => product.category));
  const categories = [...new Set([...categoryOrder, ...availableCategories])]
    .filter((category) => availableCategories.has(category));
  const quoteLabels = ['批發單價', '箱入數', '整箱估算'];
  const formatAmount = new Intl.NumberFormat('zh-TW');
  const defaultMargin = 15;
  const lowestMargin = 10;
  const highestMargin = 20;
  const marginChoices = new Map();
  let inquiryProduct;
  let noticeTimer;
  let preparingStockCard = false;

  function element(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function catalogUrl() {
    const url = new URL(location.href);
    url.search = '';
    url.hash = '';
    return url;
  }

  function productUrl(product) {
    const url = catalogUrl();
    url.searchParams.set('p', product.id);
    return url.toString();
  }

  function stockUrl(sku) {
    const url = catalogUrl();
    url.searchParams.set('mode', 'stock');
    if (sku) url.searchParams.set('sku', sku);
    return url.toString();
  }

  document.querySelector('#home-link').href = catalogUrl().toString();
  const directLink = document.querySelector('#direct-link');
  const stockLink = document.querySelector('#stock-link');
  directLink.href = catalogUrl().toString();
  stockLink.href = stockUrl();
  (stockMode ? stockLink : directLink).setAttribute('aria-current', 'page');

  function cartonText(product) {
    return product.pack + ' ' + product.unit + '／箱';
  }

  function savedMargin(product) {
    if (marginChoices.has(product.id)) return marginChoices.get(product.id);
    try {
      const margin = Number(sessionStorage.getItem('catalog-margin-v1:' + product.id));
      return Number.isInteger(margin) && margin >= lowestMargin && margin <= highestMargin ? margin : defaultMargin;
    } catch {
      return defaultMargin;
    }
  }

  function rememberMargin(product, margin) {
    marginChoices.set(product.id, margin);
    try {
      sessionStorage.setItem('catalog-margin-v1:' + product.id, String(margin));
    } catch {
      // The selected value remains available on the current page.
    }
  }

  function openAdDraft(summary, text, stockProduct) {
    document.querySelector('#quote-draft-product').textContent = summary;
    quoteDraftMessage.value = text;
    quoteDraftStatus.hidden = true;
    copyDraftCard.hidden = !stockProduct;
    copyDraftCard.onclick = stockProduct ? () => copyStockCard(stockProduct, quoteDraftMessage.value) : null;
    quoteDraft.showModal();
  }

  function handleQuoteDraft(product, template, price, margin) {
    openAdDraft(product.code + ' · ' + margin + '% 毛利率 · NT$' + formatAmount.format(price) + '／' + product.unit,
      [...template.before, '售價' + price + '元/' + product.unit, ...template.after].join('\n'));
  }

  function quoteValues(product, sourceHref) {
    const basePrice = BigInt(product.price.replaceAll(',', ''));
    const tools = quoteTools?.[product.id];
    const prices = tools?.prices;
    const template = tools?.template;
    let margin = prices ? savedMargin(product) : defaultMargin;
    if (!Number.isInteger(margin) || margin < lowestMargin || margin > highestMargin) margin = defaultMargin;
    const list = element('dl', 'quote-values');
    const values = quoteLabels.map((label) => {
      const item = element('div', 'quote-metric');
      const value = element('dd');
      item.append(element('dt', '', label), value);
      list.append(item);
      return value;
    });
    const [unitCell, packCell, cartonCell] = values;
    const unitPrice = element('span', 'quote-unit-price');
    const cartonPrice = element('span', 'quote-carton-price');
    unitCell.append(unitPrice, element('small', '', '／' + product.unit));
    packCell.textContent = cartonText(product);
    cartonCell.append(cartonPrice, element('small', '', '／箱'));

    const currentPrice = () => prices ? BigInt(prices[margin - lowestMargin]) : basePrice;
    function refreshPrices() {
      const price = currentPrice();
      unitPrice.textContent = 'NT$' + formatAmount.format(price);
      cartonPrice.textContent = 'NT$' + formatAmount.format(price * BigInt(product.pack));
    }
    refreshPrices();

    if (quoteTools) {
      const controls = element('span', 'quote-draft-controls');
      const select = element('select', 'quote-margin');
      select.setAttribute('aria-label', '毛利率 ' + product.code);
      select.disabled = !prices;
      for (let percent = lowestMargin; percent <= highestMargin; percent++) {
        const option = element('option', '', percent + '%');
        option.value = String(percent);
        select.append(option);
      }
      select.value = String(margin);
      select.addEventListener('change', () => {
        margin = Number(select.value);
        rememberMargin(product, margin);
        refreshPrices();
      });
      const generate = element('button', 'quote-draft-button', '產生文案');
      generate.type = 'button';
      generate.setAttribute('aria-label', '產生文案 ' + product.code);
      generate.disabled = !template;
      if (template) generate.addEventListener('click', () => handleQuoteDraft(product, template, currentPrice(), margin));
      controls.append(select, generate);
      if (sourceHref) {
        const sourceLink = element('a', 'quote-source-link', '原表');
        sourceLink.href = sourceHref;
        sourceLink.target = '_blank';
        sourceLink.rel = 'noopener noreferrer';
        sourceLink.setAttribute('aria-label', '開啟原表 ' + product.code);
        controls.append(sourceLink);
      }
      unitCell.append(controls);
      if (!prices || !template) {
        const reason = !prices ? '此款可使用已核對的 15% 報價。' : '此款文案格式待核對。';
        unitCell.append(element('span', 'quote-draft-note', reason));
      }
    }
    return list;
  }

  function picture(product, priority) {
    const media = element('div', 'product-picture');
    const img = element('img');
    img.alt = product.name;
    img.loading = priority ? 'eager' : 'lazy';
    img.decoding = 'async';
    if (priority) img.fetchPriority = 'high';
    img.src = product.image;
    media.append(img);
    return media;
  }

  function productGallery(product) {
    const main = picture(product, true);
    if (!product.galleryImages?.length) return main;

    const gallery = element('div', 'product-gallery');
    const thumbnails = element('div', 'gallery-thumbnails');
    thumbnails.setAttribute('role', 'group');
    thumbnails.setAttribute('aria-label', '切換商品照片');
    const displayedImage = main.querySelector('img');

    for (const [index, src] of [product.image, ...product.galleryImages].entries()) {
      const thumbnail = element('button', 'gallery-thumbnail');
      thumbnail.type = 'button';
      thumbnail.setAttribute('aria-label', `查看第 ${index + 1} 張照片`);
      thumbnail.setAttribute('aria-pressed', String(index === 0));
      const preview = element('img');
      preview.alt = '';
      preview.loading = 'lazy';
      preview.decoding = 'async';
      preview.src = src;
      thumbnail.append(preview);
      thumbnail.addEventListener('click', () => {
        displayedImage.src = src;
        displayedImage.alt = `${product.name}（第 ${index + 1} 張照片）`;
        for (const button of thumbnails.children) {
          button.setAttribute('aria-pressed', String(button === thumbnail));
        }
      });
      thumbnails.append(thumbnail);
    }

    gallery.append(main, thumbnails);
    return gallery;
  }

  function catalogRow(product, { href, code, badge, values, summary, checkbox, hasControls }) {
    const row = element('li', 'quote-row');
    const outer = element(hasControls ? 'div' : 'a', 'quote-row-layout');
    const item = element(hasControls ? 'a' : 'div', 'quote-item');
    (hasControls ? item : outer).href = href;
    const identity = element('div', 'quote-identity');
    const meta = element('p', 'card-meta');
    meta.append(element('span', 'product-code', code), element('span', '', badge));
    identity.append(meta, element('h2', '', product.name));
    if (summary) identity.append(element('p', 'stock-spec-summary', summary));
    const photo = picture(product, false);
    photo.querySelector('img').alt = '';
    item.append(photo, identity);
    outer.append(item, values);
    if (checkbox) {
      outer.classList.add('with-ad-pick');
      outer.append(checkbox);
    }
    row.append(outer);
    return row;
  }

  function quoteRow(product, selection, sourceHref) {
    return catalogRow(product, {
      href: productUrl(product), code: product.code, badge: product.category, values: quoteValues(product, sourceHref),
      checkbox: selection?.checkbox(product), hasControls: Boolean(quoteTools),
    });
  }

  function searchKey(value) {
    return value.normalize('NFKC').toLowerCase().replace(/[\s-]+/g, '');
  }

  function searchAliasKey(key) {
    return key
      .replace(/存錢[筒罐]|儲蓄罐|撲滿/g, '存錢筒')
      .replace(/雲毯/g, '毛毯');
  }

  function searchTerms(value) {
    return value.split(/\s+/).map(searchKey).filter(Boolean).map((term) => ({ term, alias: searchAliasKey(term) }));
  }

  function searchField(placeholder, label) {
    const search = element('label', 'search-wrap');
    const icon = element('span', 'search-icon');
    icon.setAttribute('aria-hidden', 'true');
    const input = element('input');
    input.type = 'search';
    input.placeholder = placeholder;
    input.setAttribute('aria-label', label);
    search.append(icon, input);
    return { search, input };
  }

  function matchesSearch(product, terms, source, exactKey) {
    if (!terms.length) return true;
    if (source && [product.code, product.code.replace(/^BGD-/, ''), source.sku]
      .some((value) => value && searchKey(value) === exactKey)) return true;
    const key = searchKey(product.code + product.name + (source?.searchText ?? ''));
    const aliasKey = searchAliasKey(key);
    return terms.every(({ term, alias }) => key.includes(term) || aliasKey.includes(alias));
  }

  async function loadTrialSources(trialIds) {
    const response = await fetch('/api/product-search', { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) throw new Error('Trial search unavailable');
    const payload = await response.json();
    if (payload.version !== 1 || !Array.isArray(payload.products) || payload.products.length !== trialIds.size) {
      throw new Error('Invalid trial records');
    }
    const records = new Map();
    for (const product of payload.products) {
      const { catalogId, sheetId, row, source, name, no, supplierSku, tab } = product;
      if (!trialIds.has(catalogId) || records.has(catalogId) || !Number.isSafeInteger(sheetId) ||
          sheetId < 0 || !Number.isSafeInteger(row) || row < 1) throw new Error('Unexpected trial record');
      const href = new URL(payload.sources?.[source]?.url);
      if (href.origin !== 'https://docs.google.com' ||
          !/^\/spreadsheets\/d\/[A-Za-z0-9_-]+\/edit$/.test(href.pathname)) throw new Error('Unexpected source URL');
      href.hash = 'gid=' + sheetId + '&range=B' + row;
      records.set(catalogId, {
        href: href.toString(),
        sku: typeof supplierSku === 'string' ? supplierSku : '',
        searchText: [name, 'no' + no, supplierSku, tab].join(' '),
      });
    }
    return records;
  }

  function displayDate(date) {
    const [year, month, day] = date.split('-').map(Number);
    return year + ' 年 ' + month + ' 月 ' + day + ' 日';
  }

  function home() {
    let trialActive = viewParams.get('trial') === 'toys';
    let sourceRecords = new Map();
    const trialIds = new Set(ordered.filter((product) => product.category === '玩具').slice(0, 10).map((product) => product.id));
    const hero = element('section', 'catalog-heading shell');
    hero.append(element('h1', '', '新品批發目錄'));
    const availability = element('p', 'catalog-date', '大陸直發 · 無本地現貨');
    if (latestDate) {
      availability.append(document.createTextNode(' · 最新商品批次 '));
      const date = element('time', '', displayDate(latestDate));
      date.dateTime = latestDate;
      availability.append(date);
    }
    hero.append(availability);

    const catalog = element('section', 'catalog shell');
    catalog.setAttribute('aria-label', '搜尋和分類');
    const controls = element('div', 'controls');
    const { search, input } = searchField('搜尋品名或編號，空格分隔', '搜尋品名或商品編號，空格分隔關鍵字');
    if (trialActive) {
      input.placeholder = '搜尋品名、編號或供應商貨號';
      input.setAttribute('aria-label', '搜尋品名、商品編號或供應商貨號，空格分隔關鍵字');
    }
    const filters = element('div', 'filters');
    filters.setAttribute('aria-label', '商品分類');
    const toyTrial = element('div', 'toy-trial-entry');
    const trialHref = catalogUrl();
    trialHref.searchParams.set('trial', 'toys');
    const toyHref = catalogUrl();
    toyHref.searchParams.set('category', 'toys');
    const trialLink = element('a', 'button', trialActive ? '返回玩具分類' : '試用商品搜尋');
    trialLink.href = (trialActive ? toyHref : trialHref).toString();
    const trialStatus = element('span', '', '玩具分類由新到舊前 10 款');
    trialStatus.setAttribute('role', 'status');
    toyTrial.append(trialLink, trialStatus);
    controls.append(search, filters, toyTrial);
    const summary = element('p', 'results-label');
    summary.setAttribute('role', 'status');
    const listInfo = element('div', 'list-info');
    const sortLabel = element('label', 'catalog-sort', '排序');
    const sort = element('select');
    sort.setAttribute('aria-label', '排序');
    for (const [mode, label] of [['newest', '由新到舊'], ['oldest', '由舊到新']]) {
      const option = element('option', '', label);
      option.value = mode;
      sort.append(option);
    }
    sortLabel.append(sort);
    listInfo.append(summary, sortLabel);
    const selection = quoteTools && window.createCatalogSelections?.(
      products, (product) => quoteTools[product.id]?.prices ? savedMargin(product) : defaultMargin,
    );
    const sheet = element('div', 'quote-sheet');
    const columns = element('div', 'quote-column-header');
    columns.setAttribute('aria-hidden', 'true');
    const columnMetrics = element('div', 'quote-values');
    columnMetrics.append(...quoteLabels.map(label => element('span', '', label)));
    columns.append(element('span', '', '商品／編號'), columnMetrics);
    const list = element('ul', 'quote-list');
    list.setAttribute('role', 'list');
    sheet.append(columns, list);
    const empty = element('p', 'empty');
    empty.hidden = true;
    catalog.append(controls);
    if (selection) catalog.append(selection.controls);
    catalog.append(listInfo, sheet, empty);
    if (latestDate) catalog.append(element('p', 'quote-note', '整箱估算＝批發單價 × 箱入數。實際報價請用 LINE 確認。'));

    let selectedCategory = trialActive || viewParams.get('category') === 'toys' ? '玩具' : '';
    function renderResults() {
      const records = trialActive ? sourceRecords : null;
      const terms = searchTerms(input.value);
      const exactKey = trialActive ? searchKey(input.value) : '';
      const matching = (sort.value === 'oldest' ? oldestFirst : ordered).filter((product) =>
        (!selectedCategory || product.category === selectedCategory) &&
        (!trialActive || trialIds.has(product.id)) &&
        matchesSearch(product, terms, records?.get(product.id), exactKey)
      );
      list.replaceChildren(...matching.map((product) => quoteRow(product, selection, records?.get(product.id)?.href)));
      summary.textContent = '共 ' + matching.length + ' 款商品';
      toyTrial.hidden = selectedCategory !== '玩具';
      sheet.hidden = matching.length === 0;
      empty.hidden = matching.length > 0;
      empty.textContent = ordered.length ? '找不到符合的商品，試試其他關鍵字或分類。' : '目前沒有新品。';
    }

    for (const category of ['', ...categories]) {
      const button = element('button', 'filter', category || '全部');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(category === selectedCategory));
      button.addEventListener('click', () => {
        if (trialActive && category !== '玩具') {
          trialActive = false;
          history.replaceState(null, '', catalogUrl());
          input.placeholder = '搜尋品名或編號，空格分隔';
          input.setAttribute('aria-label', '搜尋品名或商品編號，空格分隔關鍵字');
          trialLink.href = trialHref.toString();
          trialLink.textContent = '試用商品搜尋';
          trialStatus.textContent = '玩具分類由新到舊前 10 款';
        }
        selectedCategory = category;
        for (const item of filters.children) item.setAttribute('aria-pressed', String(item === button));
        renderResults();
      });
      filters.append(button);
    }
    input.addEventListener('input', renderResults);
    sort.addEventListener('change', renderResults);
    app.replaceChildren(hero, catalog);
    renderResults();
    if (trialActive) {
      loadTrialSources(trialIds).then((records) => {
        sourceRecords = records;
        if (trialActive) renderResults();
      }).catch(() => {
        if (trialActive) trialStatus.textContent = '玩具前 10 款 · 供應商貨號與原表連結暫時無法載入';
      });
    }
  }

  function showNotice(message) {
    notice.textContent = message;
    notice.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice.hidden = true; }, 3200);
  }

  async function copy(value, activeField) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      const field = activeField ?? element('textarea');
      if (!activeField) {
        field.value = value;
        field.className = 'notice';
        document.body.append(field);
      }
      field.focus();
      field.select();
      field.setSelectionRange(0, value.length);
      const copied = document.execCommand('copy');
      if (!activeField) field.remove();
      return copied;
    }
  }

  function inquiryText(product, cartons) {
    const lines = [
      '您好，我想詢問「' + product.name + '」（' + product.code + '）的供貨與批發報價，謝謝。',
      '箱入數 ' + cartonText(product),
    ];
    if (cartons) lines.push('預計採購 ' + cartons + ' 箱');
    if (location.protocol !== 'file:') lines.push('商品連結 ' + productUrl(product));
    return lines.join('\n');
  }

  function refreshInquiry() {
    const cartons = /^[1-9]\d*$/.test(inquiryCartons.value) ? inquiryCartons.value : '';
    inquiryMessage.value = inquiryText(inquiryProduct, cartons);
    inquiryStatus.hidden = true;
  }

  function handleInquiry(product) {
    inquiryProduct = product;
    inquiryCartons.value = '';
    refreshInquiry();
    inquiry.showModal();
  }

  async function handleShare(product, button) {
    const url = productUrl(product);
    if (location.protocol === 'file:') {
      const copied = await copy(product.code);
      showNotice(copied ? '已複製商品編號 ' + product.code : '商品編號 ' + product.code);
      button.focus();
      return;
    }
    if (navigator.share) {
      try {
        await navigator.share({ title: product.name, url });
        return;
      } catch (error) {
        if (error.name === 'AbortError') return;
      }
    }
    const copied = await copy(url);
    if (copied) {
      showNotice('已複製商品連結');
    } else {
      window.prompt('複製這個商品連結', url);
    }
    button.focus();
  }

  inquiryCartons.addEventListener('input', refreshInquiry);
  document.querySelector('#copy-inquiry').addEventListener('click', async () => {
    if (!inquiryCartons.reportValidity()) return;
    const copied = await copy(inquiryMessage.value, inquiryMessage);
    inquiryStatus.textContent = copied ? '已複製。' : '已選取文字，可長按複製。';
    inquiryStatus.hidden = false;
  });

  document.querySelector('#copy-quote-draft').addEventListener('click', async () => {
    const copied = await copy(quoteDraftMessage.value, quoteDraftMessage);
    quoteDraftStatus.textContent = copied ? '已複製 LINE 文案。' : '已選取文字，可長按複製。';
    quoteDraftStatus.hidden = false;
  });

  function factList(entries) {
    const list = element('dl', 'facts');
    for (const [label, value] of entries) {
      const item = element('div');
      item.append(element('dt', '', label), element('dd', '', value));
      list.append(item);
    }
    return list;
  }

  function detail(product) {
    const section = element('section', 'detail shell');
    const back = element('a', 'back', '返回批發目錄');
    back.href = catalogUrl().toString();
    section.append(back);
    if (!product) {
      section.append(element('h1', '', '找不到這項商品'));
      app.replaceChildren(section);
      return;
    }
    document.title = product.name + '｜' + siteTitle;
    const layout = element('article', 'detail-card');
    const info = element('div', 'detail-info');
    const quote = element('div', 'detail-quote');
    quote.append(quoteValues(product), element('p', 'quote-note', '整箱估算＝批發單價 × 箱入數。'));
    info.append(element('p', 'card-meta', product.category), element('h1', '', product.name), quote);
    const entries = (product.specs ?? []).map(({ label, value }) => [label, value]);
    entries.push(
      ['計價單位', product.unit],
      ['商品編號', product.code],
    );
    info.append(element('h2', '', '商品資訊'), factList(entries));
    layout.append(productGallery(product), info);
    section.append(layout);
    const actions = element('div', 'actions detail-actions');
    const line = element('button', 'button primary', 'LINE 詢價');
    line.type = 'button';
    line.addEventListener('click', () => handleInquiry(product));
    const share = element('button', 'button', '分享商品');
    share.type = 'button';
    share.addEventListener('click', () => handleShare(product, share));
    actions.append(line, share);
    section.append(actions);
    app.replaceChildren(section);
  }

  function stockValues(product) {
    const table = element('table', 'stock-values');
    table.setAttribute('aria-label', '現貨報價');
    const headings = table.createTHead().insertRow();
    for (const [label, className] of [['數量', ''], ['單價', 'stock-tier-unit'], ['庫存', 'stock-inventory']]) {
      const heading = element('th', className, label);
      heading.scope = 'col';
      headings.append(heading);
    }
    const rows = table.createTBody();
    for (const [index, tier] of product.tiers.entries()) {
      const row = rows.insertRow();
      const quantity = tier.consult ? (product.tiers.length === 1 ? '—' : '其他數量') :
        formatAmount.format(tier.quantity) + ' ' + product.unit;
      const unitPrice = tier.consult ? '請洽詢' : 'NT$' + formatAmount.format(tier.unitPrice);
      const heading = element('th', '', quantity);
      heading.scope = 'row';
      if (tier.note) heading.append(element('small', 'stock-tier-note', tier.note));
      row.append(heading, element('td', 'stock-tier-unit', unitPrice));
      if (index === 0) {
        const known = hasStockQuantity(product);
        const inventory = element('td', 'stock-inventory', known ? formatAmount.format(product.availableQuantity) : '—');
        inventory.rowSpan = product.tiers.length;
        if (!known) inventory.setAttribute('aria-label', '庫存未確認');
        row.append(inventory);
      }
    }
    return table;
  }

  function hasStockQuantity(product) {
    return Number.isSafeInteger(product.availableQuantity) && product.availableQuantity >= 0;
  }

  function stockInventoryLabel(stock) {
    const timestamp = typeof stock.inventoryUpdatedAt === 'string' ? Date.parse(stock.inventoryUpdatedAt) : NaN;
    if (Number.isFinite(timestamp)) {
      const time = new Intl.DateTimeFormat('zh-TW', {
        timeZone: 'Asia/Taipei',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }).format(timestamp);
      return '庫存更新 ' + time + '（台灣時間）';
    }
    return stock.products.some(hasStockQuantity) ? '庫存更新時間未提供' : '庫存暫無同步資料';
  }

  const stockAlbumCategories = new Map([
    ['mini', '迷你機'],
    ['standard4', '標準台／大4格機'],
    ['standard-plus', '標準台以上'],
    ['licensed', '正版授權'],
  ]);

  function stockAlbumMemberships(product) {
    return [product.albumCategory, ...(product.additionalAlbumCategories ?? [])]
      .filter((category) => stockAlbumCategories.has(category));
  }

  function stockAlbumLabel(product) {
    return stockAlbumMemberships(product).map((category) => stockAlbumCategories.get(category)).join('、') || '未分類';
  }

  function albumWeekStart(listedOn) {
    if (!listedOn) return null;
    const day = new Date(listedOn + 'T00:00:00Z');
    if (!Number.isFinite(day.getTime())) return null;
    // The input is already a Taipei calendar date. UTC arithmetic keeps the date independent of the browser time zone.
    day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
    return day.toISOString().slice(0, 10);
  }

  function albumWeekLabel(week) {
    const end = new Date(week + 'T00:00:00Z');
    end.setUTCDate(end.getUTCDate() + 6);
    const last = end.toISOString().slice(0, 10);
    const endLabel = last.slice(last.slice(0, 4) === week.slice(0, 4) ? 5 : 0);
    return week.replaceAll('-', '/') + '～' + endLabel.replaceAll('-', '/');
  }

  function stockSpecSummary(product) {
    const specs = product.specs ?? [];
    const size = specs.find(({ label }) => label === '商品尺寸' || label === '尺寸') ??
      specs.find(({ label }) => label === '包裝尺寸');
    const styles = specs.find(({ label }) => label === '款式數量' || label === '款式出貨') ??
      specs.find(({ label }) => label === '款式說明');
    return [size, styles].filter(Boolean).map(({ label, value }) => label + ' ' + value).join(' · ');
  }

  function stockAdText(product) {
    const specs = [];
    const shipping = [];
    for (const { label, value } of product.specs ?? []) {
      if (label === '規格' && value.startsWith('超商')) {
        shipping.push(value);
      } else if (label === '規格' || label.startsWith('款式')) {
        specs.push(value);
      } else {
        specs.push((label === '商品尺寸' ? '尺寸' : label) + '：' + value);
      }
    }
    if (product.variant && !product.name.includes(product.variant) && !specs.some((line) => line.includes(product.variant))) {
      specs.push(product.variant);
    }
    const prices = product.tiers.map((tier) => {
      const price = tier.consult ? (product.tiers.length === 1 ? '價格請洽詢' : '其他數量請洽詢') :
        `${tier.quantity}${product.unit}${tier.total}元（${tier.unitPrice}元/${product.unit}）`;
      return tier.note ? `${price} ${tier.note}` : price;
    });
    const sections = [[product.sku + ' ' + product.name, ...specs], prices, shipping];
    return sections.filter((lines) => lines.length).map((lines) => lines.join('\n')).join('\n\n');
  }

  function stockAdButton(product, className) {
    const button = element('button', className, '產生文案');
    button.type = 'button';
    button.setAttribute('aria-label', '產生文案 ' + product.sku);
    button.setAttribute('aria-haspopup', 'dialog');
    button.addEventListener('click', () => openAdDraft(product.sku + ' · 現貨', stockAdText(product), product));
    return button;
  }

  async function loadProductImage(url) {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  }

  function canvasPng(canvas) {
    return new Promise((resolve, reject) => canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Unable to encode image'));
    }, 'image/png'));
  }

  async function imageAsPng(url) {
    const image = await loadProductImage(url);
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext('2d').drawImage(image, 0, 0);
    return canvasPng(canvas);
  }

  function canCopyImage() {
    return typeof navigator.clipboard?.write === 'function' && typeof window.ClipboardItem === 'function';
  }

  async function writeImageClipboard(png) {
    if (!canCopyImage()) return false;
    try {
      // Start the clipboard write within the click, before waiting for the image to load.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      return true;
    } catch {
      // Some browsers reject the write without consuming the image promise.
      void png.catch(() => {});
      return false;
    }
  }

  async function copyStockImage(product) {
    const url = new URL(product.image, window.location.href);
    if (url.origin !== window.location.origin) {
      showNotice('圖片無法讀取');
      return;
    }
    if (canCopyImage() && await writeImageClipboard(imageAsPng(url.href))) {
      showNotice('已複製主圖，可以貼到 LINE');
      return;
    }
    const dialog = document.querySelector('#stock-image-help');
    const preview = dialog.querySelector('img');
    preview.src = url.href;
    preview.alt = product.name + '主圖';
    dialog.querySelector('a').href = url.href;
    if (!dialog.open) dialog.showModal();
  }

  function stockImageButton(product) {
    const button = element('button', 'button', '複製圖片');
    button.type = 'button';
    button.setAttribute('aria-label', '複製圖片 ' + product.sku);
    button.addEventListener('click', () => copyStockImage(product));
    return button;
  }

  function wrapCardText(context, text, width, segmenter) {
    const pieces = segmenter ? Array.from(segmenter.segment(text), ({ segment }) => segment) : Array.from(text);
    const lines = [];
    let line = '';
    for (const piece of pieces) {
      if (line && context.measureText(line + piece).width > width) {
        lines.push(line.trimEnd());
        line = piece.trimStart();
      } else {
        line += piece;
      }
    }
    lines.push(line);
    return lines;
  }

  async function renderStockCard(url, text) {
    const image = await loadProductImage(url);
    const canvas = document.createElement('canvas');
    const width = 1080;
    const inset = 54;
    const contentWidth = width - 2 * inset;
    canvas.width = width;
    const context = canvas.getContext('2d');
    const fonts = '"Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif';
    const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh-Hant', { granularity: 'grapheme' }) : null;
    const scale = Math.min(contentWidth / image.naturalWidth, 960 / image.naturalHeight);
    const imageWidth = Math.round(image.naturalWidth * scale);
    const imageHeight = Math.round(image.naturalHeight * scale);
    const lines = text.trim().split(/\r?\n/).flatMap((line, index) => {
      if (!line.trim()) return [{ text: '', height: 26 }];
      const isPrice = /^\d.+元[（(]/.test(line);
      const size = index === 0 ? 55 : isPrice ? 48 : 43;
      context.font = `${index === 0 || isPrice ? 700 : 400} ${size}px ${fonts}`;
      return wrapCardText(context, line, contentWidth, segmenter)
        .map((part) => ({ text: part, font: context.font, height: Math.ceil(size * 1.48) }));
    });
    const divider = inset + imageHeight + 40;
    const textTop = divider + 44;
    const height = textTop + lines.reduce((sum, line) => sum + line.height, 0) + inset;
    if (height > 4096) throw new RangeError('Stock card text is too long');
    canvas.height = height;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, (width - imageWidth) / 2, inset, imageWidth, imageHeight);
    context.fillStyle = '#dfe6ee';
    context.fillRect(inset, divider, contentWidth, 2);
    context.fillStyle = '#112340';
    context.textBaseline = 'top';
    let y = textTop;
    for (const line of lines) {
      if (line.text) {
        context.font = line.font;
        context.fillText(line.text, inset, y);
      }
      y += line.height;
    }
    return canvasPng(canvas);
  }

  function showCardStatus(message) {
    if (quoteDraft.open) {
      quoteDraftStatus.textContent = message;
      quoteDraftStatus.hidden = false;
    } else {
      showNotice(message);
    }
  }

  async function copyStockCard(product, text) {
    if (preparingStockCard) return;
    if (!text.trim() || text.length > 1800) {
      showCardStatus('請輸入文案並縮短過長的內容，再複製圖文卡。');
      return;
    }
    const url = new URL(product.image, window.location.href);
    if (url.origin !== window.location.origin) {
      showCardStatus('圖片無法讀取');
      return;
    }
    preparingStockCard = true;
    try {
      const png = renderStockCard(url.href, text);
      const [image, copied] = await Promise.all([png, writeImageClipboard(png)]);
      const previewUrl = URL.createObjectURL(image);
      const preview = stockCardPreview.querySelector('img');
      preview.src = previewUrl;
      preview.alt = product.name + '圖文卡';
      const download = stockCardPreview.querySelector('a');
      download.href = previewUrl;
      download.download = product.sku + '-圖文卡.png';
      stockCardPreview.querySelector('p').textContent = copied ? '已複製圖文卡，可以到 LINE 貼上。' :
        '瀏覽器無法直接複製。可長按圖文卡，或下載後傳到 LINE。';
      quoteDraftStatus.hidden = true;
      stockCardPreview.showModal();
    } catch (error) {
      showCardStatus(error instanceof RangeError ? '文案太長，請縮短後再複製圖文卡。' : '圖文卡暫時無法製作，請再試一次。');
    } finally {
      preparingStockCard = false;
    }
  }

  stockCardPreview.addEventListener('close', () => {
    if (stockCardPreview.open) return;
    const preview = stockCardPreview.querySelector('img');
    URL.revokeObjectURL(preview.src);
    preview.removeAttribute('src');
    stockCardPreview.querySelector('a').removeAttribute('href');
  });

  function stockCardButton(product) {
    const button = element('button', 'button primary', '複製圖文卡');
    button.type = 'button';
    button.setAttribute('aria-label', '複製圖文卡 ' + product.sku);
    button.addEventListener('click', () => copyStockCard(product, stockAdText(product)));
    return button;
  }

  function stockHome(stock, hero) {
    hero.append(element('p', 'catalog-date', stockInventoryLabel(stock)));
    const catalog = element('section', 'catalog shell');
    catalog.setAttribute('aria-label', '現貨搜尋和分類');
    const controls = element('div', 'controls');
    const { search, input } = searchField('搜尋品名、貨號或相簿分類', '搜尋現貨品名、貨號或相簿分類');
    const filters = element('div', 'filters');
    filters.setAttribute('aria-label', '現貨分類');
    const refinements = element('div', 'stock-refinements');
    const inventoryField = element('label', 'stock-filter-field', '庫存篩選');
    const inventoryFilter = element('select');
    for (const [value, label] of [['1', '有貨'], ['0', '沒貨（0 件）'], ['', '全部庫存'], ['50', '50 件以上'],
      ['100', '100 件以上'], ['200', '200 件以上'], ['500', '500 件以上'], ['custom', '自訂最低庫存']]) {
      const option = element('option', '', label);
      option.value = value;
      inventoryFilter.append(option);
    }
    inventoryField.append(inventoryFilter);
    const customField = element('label', 'stock-filter-field', '最低庫存件數');
    const customMinimum = element('input');
    customMinimum.type = 'number';
    customMinimum.inputMode = 'numeric';
    customMinimum.min = '1';
    customMinimum.step = '1';
    customField.hidden = true;
    customField.append(customMinimum);
    const albumWeeks = new Map(stock.products.map((product) => [product.sku, albumWeekStart(product.albumListedOn)]));
    const weeks = [...new Set(albumWeeks.values())];
    const weekField = element('label', 'stock-filter-field', '相簿上架週');
    const weekFilter = element('select');
    const weekChoices = [['', '不限'], ...weeks.filter(Boolean).sort((a, b) => b.localeCompare(a))
      .map((week) => [week, albumWeekLabel(week)])];
    if (weeks.includes(null)) weekChoices.push(['unknown', '日期未確認']);
    for (const [value, label] of weekChoices) {
      const option = element('option', '', label);
      option.value = value;
      weekFilter.append(option);
    }
    weekField.append(weekFilter);
    refinements.append(filters, inventoryField, customField, weekField);
    controls.append(search, refinements);
    const summary = element('p', 'results-label list-info');
    summary.setAttribute('role', 'status');
    const sheet = element('div', 'quote-sheet');
    const list = element('ul', 'quote-list');
    list.setAttribute('role', 'list');
    sheet.append(list);
    const empty = element('p', 'empty');
    const inventoryAvailable = stock.products.some(hasStockQuantity);
    const more = element('button', 'button stock-load-more', '顯示更多');
    more.type = 'button';
    catalog.append(controls, summary, sheet, more, empty);
    let selected = '';
    let results = [];
    const stockPageSize = 60;
    function appendResults() {
      const visible = list.children.length;
      list.append(...results.slice(visible, visible + stockPageSize).map((product) => {
        const quote = element('div', 'stock-row-quote');
        const actions = element('div', 'stock-row-actions');
        actions.append(stockImageButton(product), stockAdButton(product, 'button'), stockCardButton(product));
        quote.append(stockValues(product), actions);
        return catalogRow(product, {
          href: stockUrl(product.sku), code: product.sku, badge: stockAlbumLabel(product),
          values: quote, summary: stockSpecSummary(product), hasControls: true,
        });
      }));
      const remaining = results.length - list.children.length;
      more.hidden = remaining === 0;
      more.textContent = `顯示更多（剩 ${remaining} 款）`;
    }
    function renderResults() {
      const terms = searchTerms(input.value);
      const quantityRule = inventoryFilter.value;
      const minimum = quantityRule === 'custom' ? customMinimum.valueAsNumber : Number(quantityRule);
      const filterQuantity = quantityRule !== '' && Number.isSafeInteger(minimum) &&
        minimum >= (quantityRule === 'custom' ? 1 : 0);
      const selectedWeek = weekFilter.value;
      results = stock.products.filter((product) => {
        const memberships = stockAlbumMemberships(product);
        const matchesAlbum = selected === 'unclassified' ? memberships.length === 0 :
          !selected || memberships.includes(selected);
        const matchesQuantity = !filterQuantity || (hasStockQuantity(product) &&
          (minimum === 0 ? product.availableQuantity === 0 : product.availableQuantity >= minimum));
        const matchesWeek = !selectedWeek || albumWeeks.get(product.sku) === (selectedWeek === 'unknown' ? null : selectedWeek);
        return matchesAlbum && matchesQuantity && matchesWeek &&
          matchesSearch({ code: product.sku, name: product.name + (product.variant ?? '') + stockAlbumLabel(product) }, terms);
      });
      list.replaceChildren();
      appendResults();
      let resultLabel = '商品';
      if (filterQuantity) {
        if (minimum === 0) resultLabel = '沒貨商品';
        else if (minimum === 1) resultLabel = '有貨商品';
        else resultLabel = `庫存 ${formatAmount.format(minimum)} 件以上的商品`;
      }
      summary.textContent = `共 ${formatAmount.format(results.length)} 款${resultLabel}`;
      sheet.hidden = results.length === 0;
      empty.hidden = results.length > 0;
      empty.textContent = !inventoryAvailable && filterQuantity ? '庫存資料暫時未同步。選「全部庫存」可查看商品。' :
        '找不到符合條件的商品，試試其他搜尋或篩選條件。';
    }
    for (const [category, label] of [['', '全部'], ...stockAlbumCategories, ['unclassified', '未分類']]) {
      const button = element('button', 'filter', label);
      button.type = 'button';
      button.setAttribute('aria-pressed', String(!category));
      button.addEventListener('click', () => {
        selected = category;
        for (const item of filters.children) item.setAttribute('aria-pressed', String(item === button));
        renderResults();
      });
      filters.append(button);
    }
    more.addEventListener('click', appendResults);
    inventoryFilter.addEventListener('change', () => {
      customField.hidden = inventoryFilter.value !== 'custom';
      renderResults();
    });
    customMinimum.addEventListener('input', renderResults);
    weekFilter.addEventListener('change', renderResults);
    input.addEventListener('input', renderResults);
    app.replaceChildren(hero, catalog);
    renderResults();
  }

  function stockDetail(stock, sku) {
    const section = element('section', 'detail shell');
    const back = element('a', 'back', '返回現貨庫存');
    back.href = stockUrl();
    section.append(back);
    const product = stock.products.find((row) => row.sku === sku);
    if (!product) {
      section.append(element('h1', '', '找不到這項現貨商品'));
      app.replaceChildren(section);
      return;
    }
    document.title = product.name + '｜' + siteTitle;
    const layout = element('article', 'detail-card');
    const info = element('div', 'detail-info');
    const quote = element('div', 'detail-quote');
    quote.append(stockValues(product));
    info.append(element('p', 'card-meta', '現貨庫存'), element('h1', '', product.name), quote);
    const entries = (product.specs ?? []).map(({ label, value }) => [label, value]);
    entries.push(['商品貨號', product.sku]);
    if (product.variant) entries.push(['規格', product.variant]);
    entries.push(['相簿分類', stockAlbumLabel(product)], ['計價單位', product.unit],
      ['庫存資訊', stockInventoryLabel(stock)]);
    if (product.albumListedOn) entries.push(['相簿上架日期', product.albumListedOn.replaceAll('-', '/')]);
    info.append(element('h2', '', '商品資訊'), factList(entries));
    layout.append(productGallery(product), info);
    const actions = element('div', 'actions detail-actions stock-detail-actions');
    const copySku = element('button', 'button', '複製貨號');
    copySku.type = 'button';
    copySku.addEventListener('click', async () => {
      showNotice((await copy(product.sku)) ? '已複製貨號 ' + product.sku : '貨號 ' + product.sku);
    });
    actions.append(stockAdButton(product, 'button primary'), copySku);
    section.append(layout, actions);
    app.replaceChildren(section);
  }

  async function loadStock() {
    document.title = '現貨庫存｜' + siteTitle;
    const hero = element('section', 'catalog-heading shell');
    hero.append(element('h1', '', '現貨庫存'));
    const state = element('p', 'empty shell', '正在載入現貨報價…');
    state.setAttribute('role', 'status');
    app.replaceChildren(hero, state);
    try {
      const response = await fetch('/api/stock-products', { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) throw new Error('Stock unavailable');
      const stock = await response.json();
      if (stock.version !== 1 || !Array.isArray(stock.products)) throw new Error('Invalid stock catalog');
      const sku = viewParams.get('sku');
      if (sku) stockDetail(stock, sku);
      else stockHome(stock, hero);
    } catch {
      state.textContent = '現貨報價暫時無法載入，請重整頁面再試。';
    }
  }

  if (productId) {
    detail(products.find((product) => product.id === productId));
  } else if (stockMode) {
    loadStock();
  } else {
    home();
  }
})();
