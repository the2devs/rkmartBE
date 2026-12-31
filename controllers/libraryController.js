const fs = require('fs');
const path = require('path');
const multer = require('multer');
const pool = require('../config/db');
const { detectImageType } = require('./uploadController');
const store = require('../lib/imageStore');

// Product photos kept under their own file names, so an Excel import can refer to them (e.g. "atta-5kg.jpg").
const { LIBRARY_DIR } = store;
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_FILES = 30;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: MAX_FILES } }).array('images', MAX_FILES);

// Library files only (what an Excel import may refer to by name).
async function listLibrary() {
  return (await store.listAll()).filter((f) => f.url.startsWith('/uploads/library/'));
}
exports.listLibrary = listLibrary;
exports.LIBRARY_DIR = LIBRARY_DIR;

exports.getImages = async (req, res) => res.json(await store.listAll());

exports.uploadImages = (req, res, next) => {
  upload(req, res, async (error) => {
    if (error) {
      const tooBig = error.code === 'LIMIT_FILE_SIZE';
      const tooMany = error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE';
      return res.status(tooBig ? 413 : 400).json({
        message: tooBig ? 'One of the images is larger than 5 MB.' : tooMany ? `Please upload at most ${MAX_FILES} images at a time.` : 'Could not read the uploaded files.',
      });
    }
    if (!req.files?.length) return res.status(400).json({ message: 'Choose one or more images to upload.' });
    try {
      await fs.promises.mkdir(LIBRARY_DIR, { recursive: true });
      const saved = [];
      const rejected = [];
      for (const f of req.files) {
        const type = detectImageType(f.buffer);
        if (!type) { rejected.push({ name: f.originalname, reason: 'Not a JPG, PNG, WEBP or GIF image' }); continue; }
        const name = store.cleanName(f.originalname, type);
        const replaced = fs.existsSync(path.join(LIBRARY_DIR, name));
        await fs.promises.writeFile(path.join(LIBRARY_DIR, name), f.buffer);
        saved.push({ name, url: `/uploads/library/${name}`, replaced });
      }
      return res.status(saved.length ? 201 : 400).json({ saved, rejected });
    } catch (err) {
      return next(err);
    }
  });
};

// Delete one photo (by its /uploads/... URL). Products or categories that were using it lose the photo, so nothing shows a broken image.
exports.deleteImage = async (req, res) => {
  const url = String(req.query.url || '');
  const file = store.managedPath(url);
  if (!file) return res.status(400).json({ message: 'Invalid image' });
  const [p] = await pool.query('UPDATE products SET image = NULL WHERE image = ?', [url]);
  const [c] = await pool.query('UPDATE categories SET image = NULL WHERE image = ?', [url]);
  try {
    await fs.promises.unlink(file);
  } catch (err) {
    if (err.code === 'ENOENT') return res.status(404).json({ message: 'Image not found' });
    throw err;
  }
  return res.json({ message: 'Image deleted', cleared: p.affectedRows + c.affectedRows });
};

// Delete every photo that no product or category uses.
exports.deleteUnused = async (req, res) => {
  const unused = (await store.listAll()).filter((f) => f.used_by === 0);
  let removed = 0;
  let bytes = 0;
  for (const f of unused) {
    if (await store.deleteIfUnused(f.url)) { removed += 1; bytes += f.size; }
  }
  return res.json({ removed, bytes });
};

// Used by the product/category form when a freshly uploaded photo is replaced or the form is cancelled.
// It only removes the file when nothing references it, so it can never break a saved product.
exports.cleanup = async (req, res) => {
  const removed = await store.deleteIfUnused(String(req.body?.url || ''));
  return res.json({ removed });
};
