// Per-drawing background images. Bytes stay in IndexedDB; the diagram stores references.
let underlaySelection = null;
let underlayGesture = null;
let underlayBusy = false;
let pendingReplaceId = null;
const underlayUrls = new Map();

function underlayEditingAllowed() {
  if (typeof mobileViewOnly === 'function') return !mobileViewOnly();
  if (typeof plantMobileViewOnly === 'function') return !plantMobileViewOnly();
  return true;
}
function underlayDrawingKey() {
  try { if (typeof viewKey === 'function') return viewKey(); } catch {}
  return page ? (typeof planKey === 'function' ? planKey() : page) : 'site-overview';
}
function underlayMap() {
  if (!data.underlays || typeof data.underlays !== 'object' || Array.isArray(data.underlays)) return null;
  return data.underlays;
}
function currentUnderlayList(create) {
  const key = underlayDrawingKey();
  if (create) {
    data.underlays ??= {};
    if (!Array.isArray(data.underlays[key])) data.underlays[key] = [];
    return data.underlays[key];
  }
  const list = underlayMap()?.[key];
  return Array.isArray(list) ? list : [];
}
function underlayRound(value) { return Math.round(Number(value) * 100) / 100; }
function underlayFailure(error) {
  const message = String(error?.message || '');
  if (message.startsWith('不支持') || message.startsWith('无法识别') || message.startsWith('图片过大')) return message;
  return '底图保存失败，浏览器存储不可用。';
}
function referencedUnderlayImageIds() {
  const ids = new Set();
  const collect = diagram => {
    if (!diagram?.underlays || typeof diagram.underlays !== 'object') return;
    for (const list of Object.values(diagram.underlays)) {
      if (!Array.isArray(list)) continue;
      for (const item of list) if (item?.imageId) ids.add(item.imageId);
    }
  };
  collect(data);
  if (typeof history !== 'undefined' && Array.isArray(history)) {
    for (const snap of history) { try { collect(JSON.parse(snap)); } catch {} }
  }
  if (underlayGesture?.before) { try { collect(JSON.parse(underlayGesture.before)); } catch {} }
  if (typeof objectClipboard !== 'undefined' && Array.isArray(objectClipboard)) {
    for (const entry of objectClipboard) for (const list of entry?.underlaySnapshot || []) {
      for (const item of list || []) if (item?.imageId) ids.add(item.imageId);
    }
  }
  return ids;
}
function liveUnderlayKeys() {
  const keys = new Set(['site-overview']);
  for (const item of data.items || []) if (item?.type === 'workshop' && item.id) keys.add(item.id);
  for (const floors of Object.values(data.floorCatalog || {})) {
    if (!Array.isArray(floors)) continue;
    for (const floor of floors) if (floor?.planKey) keys.add(floor.planKey);
  }
  return keys;
}
function pruneUnderlayKeys() {
  const map = underlayMap();
  if (!map) return;
  const live = liveUnderlayKeys();
  for (const key of Object.keys(map)) if (!live.has(key)) delete map[key];
}
function underlaySelector(attr, id) {
  const value = window.CSS?.escape ? CSS.escape(id) : String(id).replace(/"/g, '');
  return `[${attr}="${value}"]`;
}
async function hydrateUnderlayImages() {
  const ids = referencedUnderlayImageIds();
  await Promise.all([...ids].map(async id => {
    if (underlayUrls.has(id)) return;
    try {
      const record = await underlayGetImage(id);
      if (!record?.blob) return;
      const blob = record.mime && record.blob.type !== record.mime ? new Blob([record.blob], {type: record.mime}) : record.blob;
      underlayUrls.set(id, URL.createObjectURL(blob));
    } catch {}
  }));
}
async function gcUnderlayImages() {
  try {
    const live = referencedUnderlayImageIds();
    const records = await underlayAllImages();
    await Promise.all(records.map(async record => {
      if (!record?.id || live.has(record.id)) return;
      if (record.projectId && record.projectId !== currentProjectId) return;
      const url = underlayUrls.get(record.id);
      if (url) URL.revokeObjectURL(url);
      underlayUrls.delete(record.id);
      await underlayDeleteImage(record.id);
    }));
  } catch {}
}
function measureImageElement(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    const timer = setTimeout(() => { URL.revokeObjectURL(url); reject(new Error(underlayDecodeMessage())); }, 8000);
    image.onload = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve({width: image.naturalWidth, height: image.naturalHeight});
    };
    image.onerror = () => { clearTimeout(timer); URL.revokeObjectURL(url); reject(new Error(underlayDecodeMessage())); };
    image.src = url;
  });
}
async function readUnderlayFile(file) {
  if (underlayFileKind(file) === 'rejected') throw new Error(underlayRejectMessage());
  if (file.size > UNDERLAY_IMAGE_LIMIT) throw new Error('图片过大。请使用不超过 32 MB 的图片文件。');
  if (!file.size) throw new Error(underlayDecodeMessage());
  const mime = underlayMime(file) || (underlayFileKind(file) === 'maybe' ? (file.type || 'application/octet-stream') : '');
  if (!mime) throw new Error(underlayRejectMessage());
  const blob = new Blob([await file.arrayBuffer()], {type: mime});
  let size = null;
  try { size = await measureImageElement(blob); } catch (error) {
    if (mime !== 'image/svg+xml') throw error;
  }
  if (!(size?.width > 0) || !(size?.height > 0)) {
    if (mime === 'image/svg+xml') size = underlaySvgSize(await blob.text());
  }
  if (!(size?.width > 0) || !(size?.height > 0)) throw new Error(underlayDecodeMessage());
  return {blob, mime, width: size.width, height: size.height};
}
function initialUnderlayBox(pixelW, pixelH) {
  const aspect = pixelH / pixelW;
  let w = Math.max(20, (camera?.w || 1200) * 0.5);
  let h = w * aspect;
  const maxH = Math.max(20, (camera?.h || 760) * 0.7);
  if (h > maxH) { h = maxH; w = h / aspect; }
  const x = (camera?.x || 0) + ((camera?.w || 1200) - w) / 2;
  const y = (camera?.y || 0) + ((camera?.h || 760) - h) / 2;
  return {x: underlayRound(x), y: underlayRound(y), w: underlayRound(w), h: underlayRound(Math.max(1, h)), aspect};
}
function underlayNameFromFile(file, list) {
  const base = String(file.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return base || `底图 ${list.length + 1}`;
}
function paintUnderlay(item) {
  const image = svg.querySelector(underlaySelector('data-underlay', item.id));
  if (image) {
    image.setAttribute('x', item.x); image.setAttribute('y', item.y);
    image.setAttribute('width', item.w); image.setAttribute('height', item.h);
    image.setAttribute('opacity', item.opacity);
  }
  const move = svg.querySelector(underlaySelector('data-underlay-move', item.id));
  if (move) {
    move.setAttribute('x', item.x); move.setAttribute('y', item.y);
    move.setAttribute('width', item.w); move.setAttribute('height', item.h);
  }
  const frame = document.getElementById('underlayhandles');
  if (!frame) return;
  const px = camera.w / Math.max(1, svg.getBoundingClientRect().width || 1);
  frame.querySelectorAll(underlaySelector('data-underlay-outline', item.id)).forEach(node => {
    node.setAttribute('x', item.x); node.setAttribute('y', item.y);
    node.setAttribute('width', item.w); node.setAttribute('height', item.h);
  });
  const handle = frame.querySelector(underlaySelector('data-underlay-scale', item.id));
  if (handle) {
    const size = 14 * px;
    handle.setAttribute('x', item.x + item.w - size / 2);
    handle.setAttribute('y', item.y + item.h - size / 2);
    handle.setAttribute('width', size); handle.setAttribute('height', size);
  }
  const label = frame.querySelector(underlaySelector('data-underlay-label', item.id));
  if (label) { label.setAttribute('x', item.x); label.setAttribute('y', item.y - 6 * px); label.textContent = item.name || '底图'; }
}
function drawUnderlays() {
  if (underlayGesture) {
    const activeGesture = currentUnderlayList(false).find(item => item.id === underlayGesture.id);
    if (activeGesture) paintUnderlay(activeGesture);
    return;
  }
  if (underlaySelection && !currentUnderlayList(false).some(item => item.id === underlaySelection)) underlaySelection = null;
  let layer = document.getElementById('underlaylayer');
  if (!layer) { layer = node('g', {id: 'underlaylayer'}); }
  const grid = document.getElementById('gridbg');
  const objects = document.getElementById('objects');
  if (grid) grid.after(layer);
  else if (objects) objects.before(layer);
  layer.replaceChildren();
  let handles = document.getElementById('underlayhandles');
  if (!handles) handles = node('g', {id: 'underlayhandles'});
  handles.replaceChildren();
  const showHandles = underlayEditingAllowed() && tool === 'select';
  for (const item of currentUnderlayList(false)) {
    if (item.hidden) continue;
    const href = underlayUrls.get(item.imageId);
    if (!href) continue;
    const opacity = Math.min(1, Math.max(0, Number(item.opacity)));
    const image = node('image', {
      'data-underlay': item.id, x: item.x, y: item.y, width: item.w, height: item.h,
      href, preserveAspectRatio: 'none', opacity: Number.isFinite(opacity) ? opacity : 0.6,
      'pointer-events': 'none'
    });
    image.setAttributeNS('http://www.w3.org/1999/xlink', 'href', href);
    layer.append(image);
    const active = showHandles && item.id === underlaySelection && !item.locked;
    if (active) {
      layer.append(node('rect', {
        'data-underlay-move': item.id, x: item.x, y: item.y, width: item.w, height: item.h,
        fill: 'transparent', stroke: 'none', 'pointer-events': 'all', cursor: 'move'
      }));
    }
  }
  const active = currentUnderlayList(false).find(item => item.id === underlaySelection && !item.hidden && !item.locked);
  if (showHandles && active && underlayUrls.has(active.imageId)) {
    const px = camera.w / Math.max(1, svg.getBoundingClientRect().width || 1);
    const size = 14 * px;
    handles.append(node('rect', {
      'data-underlay-outline': active.id, x: active.x, y: active.y, width: active.w, height: active.h,
      fill: 'none', stroke: '#217346', 'stroke-width': 1.5, 'stroke-dasharray': '6 4',
      'vector-effect': 'non-scaling-stroke', 'pointer-events': 'none'
    }));
    handles.append(node('text', {
      'data-underlay-label': active.id, x: active.x, y: active.y - 6 * px,
      fill: '#0e5c2f', 'font-size': 12 * px, 'pointer-events': 'none'
    }, active.name || '底图'));
    handles.append(node('rect', {
      'data-underlay-scale': active.id,
      x: active.x + active.w - size / 2, y: active.y + active.h - size / 2, width: size, height: size,
      fill: '#217346', stroke: '#fff', 'stroke-width': 1.5, 'vector-effect': 'non-scaling-stroke',
      cursor: 'nwse-resize', 'pointer-events': 'all'
    }));
  }
  svg.append(handles);
}
const underlayDraw = draw;
draw = function() { underlayDraw(); drawUnderlays(); };

function finishUnderlayGesture(event, cancel) {
  if (!underlayGesture) return;
  if (event && event.pointerId !== underlayGesture.pointerId) return;
  const gesture = underlayGesture;
  underlayGesture = null;
  if (cancel && gesture.moved) data = JSON.parse(gesture.before);
  else if (!cancel && gesture.moved) {
    history.push(gesture.before);
    if (history.length > 40) history.shift();
    save();
  }
  draw();
  const item = currentUnderlayList(false).find(entry => entry.id === gesture.id);
  if (item) syncUnderlayReadout(item);
}
window.addEventListener('pointerdown', event => {
  if (!underlayEditingAllowed() || event.button !== 0) return;
  const scale = event.target?.closest?.('[data-underlay-scale]');
  const move = event.target?.closest?.('[data-underlay-move]');
  if (!scale && !move) return;
  if (spaceHeld || tool !== 'select') return;
  const id = scale?.dataset.underlayScale || move?.dataset.underlayMove;
  const item = currentUnderlayList(false).find(entry => entry.id === id);
  if (!item || item.locked || item.hidden) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  underlaySelection = id;
  underlayGesture = {
    mode: scale ? 'scale' : 'move', id, pointerId: event.pointerId,
    origin: {x: item.x, y: item.y, w: item.w, h: item.h},
    aspect: item.aspect > 0 ? item.aspect : item.h / item.w,
    start: rawPoint(event), clientX: event.clientX, clientY: event.clientY,
    before: JSON.stringify(data), moved: false
  };
  try { (scale || move).setPointerCapture(event.pointerId); } catch {}
}, true);
window.addEventListener('pointermove', event => {
  if (!underlayGesture || event.pointerId !== underlayGesture.pointerId) return;
  const item = currentUnderlayList(false).find(entry => entry.id === underlayGesture.id);
  if (!item) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!underlayGesture.moved && Math.hypot(event.clientX - underlayGesture.clientX, event.clientY - underlayGesture.clientY) < 3) return;
  underlayGesture.moved = true;
  const point = rawPoint(event);
  const precise = value => event.altKey ? Math.round(value * 100) / 100 : align(value);
  if (underlayGesture.mode === 'move') {
    let dx = point.x - underlayGesture.start.x, dy = point.y - underlayGesture.start.y;
    if (typeof orthogonalActive === 'function' && orthogonalActive(event)) {
      if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0;
    }
    item.x = dx === 0 ? underlayGesture.origin.x : precise(underlayGesture.origin.x + dx);
    item.y = dy === 0 ? underlayGesture.origin.y : precise(underlayGesture.origin.y + dy);
  } else {
    let width = precise(underlayGesture.origin.x + (point.x - underlayGesture.origin.x)) - underlayGesture.origin.x;
    if (!(width >= 1)) width = 1;
    item.w = underlayRound(width);
    item.h = underlayRound(Math.max(1, item.w * underlayGesture.aspect));
  }
  paintUnderlay(item);
  syncUnderlayReadout(item);
}, true);
window.addEventListener('pointerup', event => finishUnderlayGesture(event, false), true);
window.addEventListener('pointercancel', event => finishUnderlayGesture(event, true), true);
const underlayFinishGesture = finishGesture;
finishGesture = function(cancel) {
  if (cancel && underlayGesture) finishUnderlayGesture(null, true);
  const result = underlayFinishGesture(cancel);
  if (cancel && underlaySelection) {
    underlaySelection = null;
    draw();
    if (!underlayPanel.hidden) refreshUnderlayPanel();
  }
  return result;
};
const underlayZoom = zoomAt;
zoomAt = function(factor, client) { if (underlayGesture) return; return underlayZoom(factor, client); };
const underlaySetTool = setTool;
setTool = function(name) {
  if (name !== 'select') {
    if (underlayGesture) finishUnderlayGesture(null, true);
    underlaySelection = null;
  }
  const result = underlaySetTool(name);
  if (name !== 'select') drawUnderlays();
  return result;
};

const underlayButton = document.createElement('button');
underlayButton.id = 'underlaybutton';
underlayButton.type = 'button';
underlayButton.className = 'fluent-command';
underlayButton.textContent = '底图';
underlayButton.title = '添加和管理当前图纸的底图';
underlayButton.setAttribute('aria-label', '底图');
underlayButton.setAttribute('aria-haspopup', 'dialog');
underlayButton.setAttribute('aria-expanded', 'false');
underlayButton.setAttribute('aria-controls', 'underlaypanel');
const underlayAnchor = document.querySelector('#import');
if (underlayAnchor) underlayAnchor.parentElement.insertBefore(underlayButton, underlayAnchor);
else document.querySelector('.headeractions')?.append(underlayButton);

const underlayPanel = document.createElement('div');
underlayPanel.id = 'underlaypanel';
underlayPanel.hidden = true;
underlayPanel.setAttribute('role', 'dialog');
underlayPanel.setAttribute('aria-modal', 'false');
underlayPanel.setAttribute('aria-label', '底图');
underlayPanel.innerHTML = '<div class="underlay-head"><strong id="underlaytitle">底图</strong><button type="button" id="underlayclose" aria-label="关闭底图面板">×</button></div><p class="underlay-hint" id="underlayhint"></p><button type="button" id="underlayadd">添加底图</button><p class="underlay-hint">支持 JPG、JPEG、PNG、GIF、WebP、BMP、SVG，以及浏览器能打开的其他图片。</p><div id="underlaylist"></div>';
document.body.append(underlayPanel);
const underlayFile = document.createElement('input');
underlayFile.type = 'file';
underlayFile.id = 'underlayfile';
underlayFile.hidden = true;
underlayFile.accept = '.jpg,.jpeg,.png,.gif,.webp,.bmp,.svg,image/*';
document.body.append(underlayFile);

function underlayDrawingLabel() {
  if (!page) return '厂区总平图';
  const workshop = data.items.find(item => item.id === page);
  const floor = typeof currentFloor === 'function' ? currentFloor() : null;
  return `${workshop?.name || '车间图纸'}${floor?.name ? ' · ' + floor.name : ''}`;
}
function placeUnderlayPanel() {
  const rect = underlayButton.getBoundingClientRect();
  const width = underlayPanel.getBoundingClientRect().width || 336;
  const height = underlayPanel.getBoundingClientRect().height || 0;
  const props = document.querySelector('.properties');
  const propsBox = props ? props.getBoundingClientRect() : null;
  const limit = propsBox && propsBox.width > 40 && propsBox.left > 280 ? propsBox.left - 8 : window.innerWidth - 8;
  let left = Math.min(rect.right, limit) - width;
  if (left + width > limit) left = limit - width;
  let top = rect.bottom + 4;
  if (height && top + height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - height - 8);
  underlayPanel.style.left = Math.max(8, left) + 'px';
  underlayPanel.style.top = top + 'px';
}
function setUnderlayPanel(open) {
  if (open && !underlayEditingAllowed()) return;
  underlayPanel.hidden = !open;
  underlayButton.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (!open) return;
  refreshUnderlayPanel();
  placeUnderlayPanel();
  document.getElementById('underlayadd')?.focus();
}
underlayButton.addEventListener('click', () => setUnderlayPanel(underlayPanel.hidden));
document.getElementById('underlayclose').addEventListener('click', () => { setUnderlayPanel(false); underlayButton.focus(); });
window.addEventListener('resize', () => { if (!underlayPanel.hidden) placeUnderlayPanel(); });

function syncUnderlayReadout(item) {
  const row = document.querySelector(underlaySelector('data-underlay-row', item.id));
  if (!row) return;
  for (const key of ['x', 'y', 'w']) {
    const input = row.querySelector(`[data-geom="${key}"]`);
    if (input && document.activeElement !== input) input.value = String(underlayRound(item[key]));
  }
  const range = row.querySelector('[data-opacity]');
  const percent = row.querySelector('[data-opacity-label]');
  if (range && document.activeElement !== range) range.value = String(Math.round(item.opacity * 100));
  if (percent && document.activeElement !== range) percent.textContent = `${Math.round(item.opacity * 100)}%`;
}
function refreshUnderlayPanel() {
  const hint = document.getElementById('underlayhint');
  if (hint) hint.textContent = `底图只属于「${underlayDrawingLabel()}」，画在墙体、轴线和机柜下面，并随画布平移缩放。`;
  const list = document.getElementById('underlaylist');
  if (!list) return;
  list.replaceChildren();
  const items = currentUnderlayList(false);
  if (!items.length) {
    const empty = document.createElement('p');
    empty.className = 'underlay-empty';
    empty.textContent = '还没有底图。添加后可以改不透明度、显示或隐藏、排序、移动和缩放。';
    list.append(empty);
    return;
  }
  [...items].reverse().forEach(item => {
    const index = items.indexOf(item);
    const row = document.createElement('div');
    row.className = 'underlay-row' + (item.id === underlaySelection ? ' is-selected' : '');
    row.dataset.underlayRow = item.id;
    const name = document.createElement('input');
    name.type = 'text'; name.maxLength = 60; name.value = item.name || '底图';
    name.setAttribute('aria-label', `底图名称 ${item.name || ''}`);
    name.addEventListener('input', () => {
      if (!name.dataset.armed) { checkpoint(); name.dataset.armed = '1'; }
      item.name = name.value.slice(0, 60);
      save();
    });
    name.addEventListener('change', () => {
      item.name = name.value.trim().slice(0, 60) || '底图';
      name.value = item.name; name.dataset.armed = '';
      save(); if (underlaySelection === item.id) draw();
    });
    const opacity = document.createElement('label');
    opacity.className = 'underlay-opacity';
    opacity.append('不透明度');
    const range = document.createElement('input');
    range.type = 'range'; range.min = '0'; range.max = '100'; range.step = '1';
    range.value = String(Math.round((Number(item.opacity) || 0) * 100));
    range.dataset.opacity = '1';
    range.setAttribute('aria-label', `不透明度 ${item.name || '底图'}`);
    const percent = document.createElement('span');
    percent.dataset.opacityLabel = '1';
    percent.textContent = `${range.value}%`;
    range.addEventListener('input', () => {
      if (!range.dataset.armed) { checkpoint(); range.dataset.armed = '1'; }
      item.opacity = Number(range.value) / 100;
      percent.textContent = `${range.value}%`;
      paintUnderlay(item); save();
    });
    range.addEventListener('change', () => { range.dataset.armed = ''; save(); });
    opacity.append(range, percent);
    const actions = document.createElement('div');
    actions.className = 'underlay-actions';
    function command(label, aria, run, extra) {
      const button = document.createElement('button');
      button.type = 'button'; button.textContent = label; button.setAttribute('aria-label', aria);
      if (extra) button.className = extra;
      button.addEventListener('click', run);
      actions.append(button);
      return button;
    }
    command(item.hidden ? '显示' : '隐藏', `${item.hidden ? '显示' : '隐藏'}底图 ${item.name}`, () => {
      checkpoint(); item.hidden = !item.hidden; save(); draw(); refreshUnderlayPanel();
    });
    command(item.locked ? '解锁' : '锁定', `${item.locked ? '解锁' : '锁定'}底图 ${item.name}`, () => {
      checkpoint(); item.locked = !item.locked;
      if (item.locked && underlaySelection === item.id) underlaySelection = null;
      save(); draw(); refreshUnderlayPanel();
    });
    const up = command('上移', `上移底图 ${item.name}`, () => moveUnderlay(item.id, 1));
    const down = command('下移', `下移底图 ${item.name}`, () => moveUnderlay(item.id, -1));
    up.disabled = index === items.length - 1;
    down.disabled = index === 0;
    const adjust =     command(item.id === underlaySelection ? '完成' : '调整', `调整底图 ${item.name} 的位置和大小`, () => {
      if (item.locked) { toast('底图已锁定，先解锁才能移动或缩放'); return; }
      underlaySelection = underlaySelection === item.id ? null : item.id;
      if (tool !== 'select') setTool('select');
      else draw();
      refreshUnderlayPanel();
      if (underlaySelection) svg.focus();
    });
    adjust.disabled = !!item.locked;
    command('替换', `替换底图 ${item.name}`, () => {
      pendingReplaceId = item.id; underlayFile.value = ''; underlayFile.click();
    });
    command('删除', `删除底图 ${item.name}`, () => {
      checkpoint();
      const current = currentUnderlayList(false);
      const at = current.findIndex(entry => entry.id === item.id);
      if (at >= 0) current.splice(at, 1);
      if (underlaySelection === item.id) underlaySelection = null;
      save(); draw(); refreshUnderlayPanel(); toast('已删除底图，可撤销'); gcUnderlayImages();
    }, 'underlay-delete');
    const geom = document.createElement('div');
    geom.className = 'underlay-geom';
    for (const [key, label] of [['x', 'X'], ['y', 'Y'], ['w', '宽度']]) {
      const field = document.createElement('label');
      field.append(label);
      const input = document.createElement('input');
      input.type = 'number'; input.step = '0.01'; input.dataset.geom = key; input.value = String(underlayRound(item[key]));
      input.disabled = !!item.locked;
      input.setAttribute('aria-label', `${label} ${item.name || '底图'}`);
      input.addEventListener('input', () => {
        if (input.value === '' || item.locked) return;
        const value = Number(input.value);
        if (!Number.isFinite(value)) return;
        if (!input.dataset.armed) { checkpoint(); input.dataset.armed = '1'; }
        if (key === 'w') {
          const aspect = item.aspect > 0 ? item.aspect : item.h / item.w;
          item.w = underlayRound(Math.max(1, value));
          item.h = underlayRound(Math.max(1, item.w * aspect));
          item.aspect = aspect;
        } else item[key] = underlayRound(value);
        paintUnderlay(item); save();
      });
      input.addEventListener('change', () => { input.dataset.armed = ''; save(); draw(); });
      field.append(input); geom.append(field);
    }
    row.append(name, opacity, actions, geom);
    list.append(row);
  });
}
function moveUnderlay(id, direction) {
  const list = currentUnderlayList(false);
  const index = list.findIndex(item => item.id === id);
  const next = index + direction;
  if (index < 0 || next < 0 || next >= list.length) return;
  checkpoint();
  const [item] = list.splice(index, 1);
  list.splice(next, 0, item);
  save(); draw(); refreshUnderlayPanel();
}
async function addOrReplaceUnderlay(file, replaceId) {
  let loaded;
  try { loaded = await readUnderlayFile(file); }
  catch (error) { toast(underlayFailure(error)); return; }
  const imageId = crypto.randomUUID();
  try {
    await underlayPutImage({id: imageId, projectId: currentProjectId, blob: loaded.blob, mime: loaded.mime, width: loaded.width, height: loaded.height});
  } catch { toast('底图保存失败，浏览器存储不可用。'); return; }
  underlayUrls.set(imageId, URL.createObjectURL(loaded.blob));
  if (replaceId) {
    const item = currentUnderlayList(false).find(entry => entry.id === replaceId);
    if (!item) return;
    checkpoint();
    item.imageId = imageId;
    save(); draw(); refreshUnderlayPanel(); toast('已替换底图'); gcUnderlayImages();
    return;
  }
  const box = initialUnderlayBox(loaded.width, loaded.height);
  const list = currentUnderlayList(true);
  const item = {
    id: crypto.randomUUID(), imageId, name: underlayNameFromFile(file, list),
    x: box.x, y: box.y, w: box.w, h: box.h, aspect: loaded.height / loaded.width,
    opacity: 0.6, hidden: false, locked: false
  };
  checkpoint();
  list.push(item);
  underlaySelection = item.id;
  save(); draw(); refreshUnderlayPanel(); toast('已添加底图');
}
document.getElementById('underlayadd').addEventListener('click', () => {
  if (!underlayEditingAllowed() || underlayBusy) return;
  pendingReplaceId = null; underlayFile.value = ''; underlayFile.click();
});
underlayFile.addEventListener('change', async () => {
  const file = underlayFile.files?.[0];
  const replaceId = pendingReplaceId;
  pendingReplaceId = null;
  underlayFile.value = '';
  if (!file || !underlayEditingAllowed() || underlayBusy) return;
  underlayBusy = true;
  try { await addOrReplaceUnderlay(file, replaceId); }
  finally { underlayBusy = false; }
});

const underlaySave = save;
save = function() { pruneUnderlayKeys(); return underlaySave(); };
const underlayChangePage = changePage;
changePage = function(id) {
  if (underlayGesture) finishUnderlayGesture(null, true);
  underlaySelection = null;
  const result = underlayChangePage(id);
  if (!underlayPanel.hidden) refreshUnderlayPanel();
  return result;
};
if (typeof switchFloor === 'function') {
  const underlaySwitchFloor = switchFloor;
  switchFloor = function(id) {
    if (underlayGesture) finishUnderlayGesture(null, true);
    underlaySelection = null;
    const result = underlaySwitchFloor(id);
    if (!underlayPanel.hidden) refreshUnderlayPanel();
    return result;
  };
}
const removePlansKeepingUnderlays = removeWorkshopPlans;
removeWorkshopPlans = function(id) {
  const keys = typeof workshopKeys === 'function' ? workshopKeys(id) : [id];
  removePlansKeepingUnderlays(id);
  if (data.underlays) for (const key of keys) delete data.underlays[key];
};
const copyPlansWithUnderlays = copyWorkshopPlans;
copyWorkshopPlans = function(sourceId, targetId) {
  const sourceFloors = data.floorCatalog?.[sourceId] || [{planKey: sourceId}];
  const sourceKeys = sourceFloors.map(floor => floor.planKey);
  copyPlansWithUnderlays(sourceId, targetId);
  if (!data.underlays) return;
  (data.floorCatalog?.[targetId] || []).forEach((floor, index) => {
    const source = data.underlays[sourceKeys[index]];
    if (source?.length) data.underlays[floor.planKey] = source.map(item => ({...JSON.parse(JSON.stringify(item)), id: uid()}));
  });
};
if (typeof copyObjects === 'function') {
  const copyObjectsWithUnderlays = copyObjects;
  copyObjects = function() {
    const previous = objectClipboard;
    copyObjectsWithUnderlays();
    if (!objectClipboard || objectClipboard === previous) return;
    for (const entry of objectClipboard) {
      if (entry.object?.type !== 'workshop') continue;
      const floors = data.floorCatalog?.[entry.object.id] || [{planKey: entry.object.id}];
      entry.underlaySnapshot = floors.map(floor => JSON.parse(JSON.stringify(data.underlays?.[floor.planKey] || [])));
    }
  };
}
if (typeof pasteObjects === 'function') {
  const pasteObjectsWithUnderlays = pasteObjects;
  pasteObjects = function() {
    const before = new Set((data.items || []).map(item => item.id));
    const snapshots = (objectClipboard || []).map(entry => entry.underlaySnapshot || null);
    pasteObjectsWithUnderlays();
    let applied = false, workshopIndex = 0;
    const created = data.items.filter(item => item.type === 'workshop' && !before.has(item.id));
    (objectClipboard || []).forEach((entry, index) => {
      if (entry.object?.type !== 'workshop' || !snapshots[index]) return;
      const workshop = created[workshopIndex++];
      if (!workshop) return;
      const floors = data.floorCatalog?.[workshop.id] || [{planKey: workshop.id}];
      floors.forEach((floor, floorIndex) => {
        const list = snapshots[index][floorIndex] || [];
        if (!list.length) return;
        data.underlays ??= {};
        data.underlays[floor.planKey] = list.map(item => ({...JSON.parse(JSON.stringify(item)), id: uid()}));
        applied = true;
      });
    });
    if (applied) { save(); draw(); }
  };
}
const undoUnderlays = document.getElementById('undo');
if (undoUnderlays) {
  const undoUnderlayHandler = undoUnderlays.onclick;
  undoUnderlays.onclick = () => {
    if (underlayGesture) finishUnderlayGesture(null, true);
    underlaySelection = null;
    undoUnderlayHandler?.call(undoUnderlays);
    hydrateUnderlayImages().then(() => { draw(); if (!underlayPanel.hidden) refreshUnderlayPanel(); gcUnderlayImages(); });
  };
}

$('#export').onclick = async () => {
  try {
    const ids = [];
    if (data.underlays && typeof data.underlays === 'object') {
      for (const list of Object.values(data.underlays)) {
        if (!Array.isArray(list)) continue;
        for (const item of list) if (item?.imageId && !ids.includes(item.imageId)) ids.push(item.imageId);
      }
    }
    let body = JSON.stringify(data, null, 2);
    if (ids.length) {
      const payload = JSON.parse(JSON.stringify(data));
      stripUnderlayPayload(payload);
      const files = {};
      for (const id of ids) {
        const record = await underlayGetImage(id);
        if (!record?.blob) continue;
        files[id] = {mime: record.mime || record.blob.type, dataUrl: await blobToDataUrl(record.blob), width: record.width || 0, height: record.height || 0};
      }
      if (Object.keys(files).length) {
        payload.underlayFiles = files;
        body = JSON.stringify(payload, null, 2);
      }
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([body], {type: 'application/json'}));
    link.download = '厂区机柜图纸-' + new Date().toISOString().slice(0, 10) + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    toast('图纸已导出，可在其他浏览器中导入');
  } catch { toast('导出失败，请重试'); }
};
$('#file').onchange = async event => {
  if (typeof settleFloorGestures === 'function') settleFloorGestures();
  if (typeof floorViews !== 'undefined') floorViews.clear();
  const floorDialog = document.getElementById('floordialog');
  if (floorDialog?.open) floorDialog.close();
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    if (underlayImportTooLarge(file.size, text)) throw new Error('size');
    const diagram = JSON.parse(text);
    if (diagram.version !== 1 || !Array.isArray(diagram.items) || !diagram.plans || typeof diagram.plans !== 'object' || !diagram.items.every(valid) || !Object.values(diagram.plans).every(list => Array.isArray(list) && list.every(valid)) || !validFloorData(diagram)) throw new Error('invalid');
    if (!confirm('导入会替换当前图纸，是否继续？建议先导出备份。')) return;
    await absorbUnderlayFiles(diagram, currentProjectId);
    if (underlayGesture) underlayGesture = null;
    underlaySelection = null;
    checkpoint();
    data = diagram;
    data.axes = diagram.axes !== false;
    data.grid = diagram.grid !== false;
    page = null;
    selected = null;
    save();
    render();
    await hydrateUnderlayImages();
    draw();
    if (!underlayPanel.hidden) refreshUnderlayPanel();
    toast('图纸导入成功');
  } catch { toast('导入失败：请选择有效的系统 JSON 图纸文件'); }
  finally { event.target.value = ''; }
};

hydrateUnderlayImages().then(() => { try { draw(); } catch {} });
draw();
