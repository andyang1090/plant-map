// Image bytes live in IndexedDB. Project JSON keeps only small references,
// so existing localStorage diagrams stay within the browser quota.
const UNDERLAY_DB_NAME = 'plant-atlas-underlays';
const UNDERLAY_STORE = 'images';
const UNDERLAY_PLAIN_IMPORT_LIMIT = 5000000;
const UNDERLAY_RICH_IMPORT_LIMIT = 80 * 1024 * 1024;
const UNDERLAY_IMAGE_LIMIT = 32 * 1024 * 1024;
const UNDERLAY_KNOWN_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg']);
const UNDERLAY_MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml'
};

function underlayExtension(name) {
  const match = /\.([a-z0-9]+)$/i.exec(String(name || ''));
  return match ? match[1].toLowerCase() : '';
}
function underlayMime(file) {
  const type = String(file?.type || '').toLowerCase();
  if (type.startsWith('image/')) return type === 'image/jpg' || type === 'image/pjpeg' ? 'image/jpeg' : type;
  return UNDERLAY_MIME[underlayExtension(file?.name)] || '';
}
function underlayFileKind(file) {
  const ext = underlayExtension(file?.name);
  const type = String(file?.type || '').toLowerCase();
  const knownMime = type === 'image/jpeg' || type === 'image/jpg' || type === 'image/pjpeg' || type === 'image/png' || type === 'image/x-png' || type === 'image/gif' || type === 'image/webp' || type === 'image/bmp' || type === 'image/x-ms-bmp' || type === 'image/x-bmp' || type === 'image/svg+xml';
  if (UNDERLAY_KNOWN_EXT.has(ext) || knownMime) return 'known';
  if (type.startsWith('image/') || (!ext && !type)) return 'maybe';
  return 'rejected';
}
function underlayRejectMessage() {
  return '不支持的文件格式。请使用 JPG、JPEG、PNG、GIF、WebP、BMP 或 SVG 图片。';
}
function underlayDecodeMessage() {
  return '无法识别该图片。请使用 JPG、JPEG、PNG、GIF、WebP、BMP、SVG，或浏览器能够打开的其他图片。';
}
function underlayImportTooLarge(size, text) {
  const bytes = Number(size) || 0;
  if (bytes > UNDERLAY_RICH_IMPORT_LIMIT) return true;
  if (bytes > UNDERLAY_PLAIN_IMPORT_LIMIT && !String(text || '').includes('"underlayFiles"')) return true;
  return false;
}
function stripUnderlayPayload(diagram) {
  if (diagram && typeof diagram === 'object' && Object.prototype.hasOwnProperty.call(diagram, 'underlayFiles')) delete diagram.underlayFiles;
  return diagram;
}
function underlaySvgSize(text) {
  const source = String(text || '');
  if (!/<svg[\s>]/i.test(source)) return null;
  const tagged = source.match(/<svg\b([^>]*)>/i);
  const attrs = tagged ? tagged[1] : '';
  const width = /\bwidth=["']([\d.]+)/i.exec(attrs);
  const height = /\bheight=["']([\d.]+)/i.exec(attrs);
  if (width && height && Number(width[1]) > 0 && Number(height[1]) > 0) return {width: Number(width[1]), height: Number(height[1])};
  const box = /\bviewBox=["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)/i.exec(attrs);
  if (box && Number(box[1]) > 0 && Number(box[2]) > 0) return {width: Number(box[1]), height: Number(box[2])};
  return {width: 800, height: 600};
}
function dataUrlToBlob(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const comma = dataUrl.indexOf(',');
  if (!dataUrl.startsWith('data:') || comma < 0) return null;
  const header = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  const mime = (/^data:([^;,]+)/.exec(header) || [])[1] || 'application/octet-stream';
  try {
    const binary = header.includes(';base64') ? atob(body) : decodeURIComponent(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], {type: mime});
  } catch { return null; }
}
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('read'));
    reader.readAsDataURL(blob);
  });
}

let underlayDbPromise = null;
function openUnderlayDb() {
  if (underlayDbPromise) return underlayDbPromise;
  underlayDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('indexedDB')); return; }
    const request = indexedDB.open(UNDERLAY_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(UNDERLAY_STORE)) db.createObjectStore(UNDERLAY_STORE, {keyPath: 'id'});
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { underlayDbPromise = null; reject(request.error || new Error('indexedDB')); };
  });
  return underlayDbPromise;
}
function underlayPutImage(record) {
  return openUnderlayDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(UNDERLAY_STORE, 'readwrite');
    tx.objectStore(UNDERLAY_STORE).put(record);
    tx.oncomplete = () => resolve(record);
    tx.onerror = () => reject(tx.error || new Error('indexedDB'));
    tx.onabort = () => reject(tx.error || new Error('indexedDB'));
  }));
}
function underlayGetImage(id) {
  return openUnderlayDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(UNDERLAY_STORE, 'readonly');
    const request = tx.objectStore(UNDERLAY_STORE).get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error('indexedDB'));
  }));
}
function underlayDeleteImage(id) {
  return openUnderlayDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(UNDERLAY_STORE, 'readwrite');
    tx.objectStore(UNDERLAY_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('indexedDB'));
  }));
}
function underlayAllImages() {
  return openUnderlayDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(UNDERLAY_STORE, 'readonly');
    const request = tx.objectStore(UNDERLAY_STORE).getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error || new Error('indexedDB'));
  }));
}
async function absorbUnderlayFiles(diagram, projectId) {
  if (!diagram || typeof diagram !== 'object') return diagram;
  const files = diagram.underlayFiles;
  delete diagram.underlayFiles;
  if (!files || typeof files !== 'object' || Array.isArray(files)) return diagram;
  const remap = new Map();
  for (const [oldId, file] of Object.entries(files)) {
    if (!file || typeof file !== 'object') continue;
    const blob = dataUrlToBlob(file.dataUrl || file.data);
    if (!blob) continue;
    const id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${oldId}-copy`;
    remap.set(oldId, id);
    await underlayPutImage({id, projectId: projectId || '', blob, mime: file.mime || blob.type || 'application/octet-stream', width: Number(file.width) || 0, height: Number(file.height) || 0});
  }
  if (diagram.underlays && typeof diagram.underlays === 'object') {
    for (const list of Object.values(diagram.underlays)) {
      if (!Array.isArray(list)) continue;
      for (const item of list) if (item && remap.has(item.imageId)) item.imageId = remap.get(item.imageId);
    }
  }
  return diagram;
}

if (typeof persistProjectDiagram === 'function') {
  const persistDiagramWithoutImages = persistProjectDiagram;
  persistProjectDiagram = function(diagram) {
    stripUnderlayPayload(diagram);
    return persistDiagramWithoutImages(diagram);
  };
}
