const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { UPLOAD_DIR, detectImageType } = require('./uploadController');

// Product photos kept under their own file names, so an Excel import can refer to them (e.g. "atta-5kg.jpg").
const LIBRARY_DIR = path.join(UPLOAD_DIR, 'library');
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_FILES = 30;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: MAX_FILES } }).array('images', MAX_FILES);

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

// "My Atta 5kg (1).PNG" -> "My-Atta-5kg-1.png" (extension always comes from the real file type, not the name).
function cleanName(original, type) {
  const base = path.parse(path.basename(String(original || ''))).name
    .normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/\.+/g, '.').replace(/^[-.]+|[-.]+$/g, '').slice(0, 90);
  return `${base || 'image'}.${type}`;
}

async function listLibrary() {
  await fs.promises.mkdir(LIBRARY_DIR, { recursive: true });
  const entries = await fs.promises.readdir(LIBRARY_DIR, { withFileTypes: true });
  const files = [];
  for (const e of entries) {
    if (!e.isFile() || !SAFE_NAME.test(e.name)) continue;
    const stat = await fs.promises.stat(path.join(LIBRARY_DIR, e.name));
    files.push({ name: e.name, url: `/uploads/library/${e.name}`, size: stat.size, modified: stat.mtime });
  }
  return files.sort((a, b) => a.name.localeCompare(b.name));
}
exports.listLibrary = listLibrary;
exports.LIBRARY_DIR = LIBRARY_DIR;

exports.getImages = async (req, res) => res.json(await listLibrary());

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
        const name = cleanName(f.originalname, type);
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

exports.deleteImage = async (req, res) => {
  const name = req.params.name;
  if (!SAFE_NAME.test(name)) return res.status(400).json({ message: 'Invalid file name' });
  try {
    await fs.promises.unlink(path.join(LIBRARY_DIR, name));
  } catch (err) {
    if (err.code === 'ENOENT') return res.status(404).json({ message: 'Image not found' });
    throw err;
  }
  return res.json({ message: 'Image deleted' });
};
