const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('dist/underlay-store.js', 'utf8');
const saved = [];
const context = {
  indexedDB: undefined,
  crypto: {randomUUID: () => 'image-id'},
  Blob, atob,
  persistProjectDiagram(diagram) { saved.push(JSON.parse(JSON.stringify(diagram))); },
  currentProjectId: 'project-1'
};
vm.createContext(context);
vm.runInContext(source, context);
const {
  underlayFileKind, underlayRejectMessage, underlayDecodeMessage, underlayImportTooLarge,
  stripUnderlayPayload, underlaySvgSize, dataUrlToBlob, persistProjectDiagram
} = context;

assert.equal(underlayFileKind({name: 'plan.png', type: ''}), 'known');
assert.equal(underlayFileKind({name: 'plan.JPEG', type: 'image/jpeg'}), 'known');
assert.equal(underlayFileKind({name: 'scan.jpg', type: ''}), 'known');
assert.equal(underlayFileKind({name: 'mark.gif', type: 'image/gif'}), 'known');
assert.equal(underlayFileKind({name: 'layer.webp', type: 'image/webp'}), 'known');
assert.equal(underlayFileKind({name: 'sheet.bmp', type: ''}), 'known');
assert.equal(underlayFileKind({name: 'overlay.SVG', type: ''}), 'known');
assert.equal(underlayFileKind({name: 'photo.avif', type: 'image/avif'}), 'maybe');
assert.equal(underlayFileKind({name: 'clipboard', type: ''}), 'maybe');
assert.equal(underlayFileKind({name: 'notes.txt', type: 'text/plain'}), 'rejected');
assert.equal(underlayFileKind({name: 'archive.zip', type: 'application/zip'}), 'rejected');
assert.equal(underlayFileKind({name: 'page.pdf', type: 'application/pdf'}), 'rejected');
assert.match(underlayRejectMessage(), /JPG、JPEG、PNG、GIF、WebP、BMP 或 SVG/);
assert.match(underlayDecodeMessage(), /无法识别该图片/);

assert.equal(underlayImportTooLarge(1000, '{"version":1}'), false);
assert.equal(underlayImportTooLarge(5000000, '{"version":1}'), false);
assert.equal(underlayImportTooLarge(5000001, '{"version":1}'), true);
assert.equal(underlayImportTooLarge(5000001, '{"version":1,"underlayFiles":{}}'), false);
assert.equal(underlayImportTooLarge(80 * 1024 * 1024 + 1, '{"underlayFiles":{}}'), true);

const existing = {version: 1, items: [{id: 'room-1'}], plans: {}};
assert.equal(stripUnderlayPayload(existing), existing);
assert.deepEqual(existing, {version: 1, items: [{id: 'room-1'}], plans: {}});
const withFiles = {version: 1, items: [], underlays: {site: [{id: 'u', imageId: 'img'}]}, underlayFiles: {img: {dataUrl: 'data:image/png;base64,aa'}}};
stripUnderlayPayload(withFiles);
assert.equal(withFiles.underlayFiles, undefined);
assert.equal(withFiles.underlays.site[0].imageId, 'img');

const sized = underlaySvgSize('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"></svg>');
assert.equal(sized.width, 640); assert.equal(sized.height, 480);
const boxed = underlaySvgSize('<svg viewBox="0 0 200 100"></svg>');
assert.equal(boxed.width, 200); assert.equal(boxed.height, 100);
assert.equal(underlaySvgSize('<html></html>'), null);
const blob = dataUrlToBlob('data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>').toString('base64'));
assert.equal(blob.type, 'image/svg+xml');
assert.ok(blob.size > 10);

const diagram = {version: 1, items: [{id: 'kept'}], underlayFiles: {img: {dataUrl: 'data:image/png;base64,aa'}}};
persistProjectDiagram(diagram);
assert.equal(diagram.underlayFiles, undefined);
assert.equal(saved[0].underlayFiles, undefined);
assert.equal(saved[0].items[0].id, 'kept');
console.log('Underlay format checks, import limits, and localStorage payload stripping passed.');
