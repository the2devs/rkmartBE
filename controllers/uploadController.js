const fs = require('fs');
const path = require('path');
const multer = require('multer');

const { UPLOAD_DIR, LIBRARY_DIR, cleanName, uniqueName } = require('../lib/imageStore');
const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

// Work out the real file type from the first bytes, so a renamed .exe/.html/.svg cannot sneak in.
function detectImageType(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } }).single('image');

exports.UPLOAD_DIR = UPLOAD_DIR;
exports.detectImageType = detectImageType;

exports.uploadImage = (req, res, next) => {
  upload(req, res, async (error) => {
    if (error) {
      const tooBig = error.code === 'LIMIT_FILE_SIZE';
      return res.status(tooBig ? 413 : 400).json({ message: tooBig ? 'Image is too large (max 5 MB).' : 'Could not read the uploaded file.' });
    }
    if (!req.file) return res.status(400).json({ message: 'Choose an image to upload.' });
    const type = detectImageType(req.file.buffer);
    if (!type) return res.status(400).json({ message: 'Only JPG, PNG, WEBP or GIF images are allowed.' });
    try {
      // Same folder as the bulk "Image library", so every photo is in one place that can be reviewed and cleaned up.
      await fs.promises.mkdir(LIBRARY_DIR, { recursive: true });
      let name;
      for (let attempt = 0; ; attempt += 1) {
        name = uniqueName(LIBRARY_DIR, cleanName(req.file.originalname, type));
        try {
          await fs.promises.writeFile(path.join(LIBRARY_DIR, name), req.file.buffer, { flag: 'wx' }); // never overwrite
          break;
        } catch (e) {
          if (e.code !== 'EEXIST' || attempt >= 5) throw e; // two uploads picked the same name at once: pick again
        }
      }
      return res.status(201).json({ url: `/uploads/library/${name}` });
    } catch (err) {
      return next(err);
    }
  });
};
