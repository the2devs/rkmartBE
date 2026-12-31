const fs = require('fs');
const path = require('path');
const pool = require('../config/db');

// Every product / category photo lives under UPLOAD_DIR: new ones in "library/", older ones directly in the folder.
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads');
const LIBRARY_DIR = path.join(UPLOAD_DIR, 'library');

const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

// "My Atta 5kg (1).PNG" -> "My-Atta-5kg-1.png" (the extension always comes from the real file type, not the name).
function cleanName(original, type) {
  const base = path.parse(path.basename(String(original || ''))).name
    .normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/\.+/g, '.').replace(/^[-.]+|[-.]+$/g, '').slice(0, 90);
  return `${base || 'image'}.${type}`;
}

// photo.png -> photo.png, then photo-2.png, photo-3.png ... so one product's photo never overwrites another's.
function uniqueName(dir, name) {
  if (!fs.existsSync(path.join(dir, name))) return name;
  const { name: base, ext } = path.parse(name);
  for (let i = 2; i < 10000; i += 1) {
    const candidate = `${base}-${i}${ext}`;
    if (!fs.existsSync(path.join(dir, candidate))) return candidate;
  }
  return `${base}-${Date.now()}${ext}`;
}

// "/uploads/library/x.png" -> absolute path, or null for anything we do not manage (web links, odd paths).
function managedPath(url) {
  const m = /^\/uploads\/(?:(library)\/)?([^/]+)$/.exec(String(url || ''));
  if (!m || !FILE_NAME.test(m[2])) return null;
  const dir = m[1] ? LIBRARY_DIR : UPLOAD_DIR;
  const full = path.join(dir, m[2]);
  return full.startsWith(dir + path.sep) ? full : null;
}

async function isReferenced(url) {
  const [[row]] = await pool.query(
    'SELECT (SELECT COUNT(*) FROM products WHERE image = ?) + (SELECT COUNT(*) FROM categories WHERE image = ?) AS n', [url, url]
  );
  return Number(row.n) > 0;
}

// Removes the file only when no product or category still uses it. Safe to call with any value.
async function deleteIfUnused(url) {
  const file = managedPath(url);
  if (!file) return false;
  try {
    if (await isReferenced(url)) return false;
    await fs.promises.unlink(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    console.error('Could not delete image', url, error.message);
    return false;
  }
}

async function deleteManyIfUnused(urls) {
  let removed = 0;
  for (const url of new Set((urls || []).filter(Boolean))) if (await deleteIfUnused(url)) removed += 1;
  return removed;
}

// url -> number of products + categories using it
async function usageMap() {
  const [rows] = await pool.query(
    `SELECT image, COUNT(*) AS n FROM (
       SELECT image FROM products WHERE image IS NOT NULL AND image <> ''
       UNION ALL
       SELECT image FROM categories WHERE image IS NOT NULL AND image <> ''
     ) t GROUP BY image`
  );
  return new Map(rows.map((r) => [String(r.image).toLowerCase(), Number(r.n)]));
}

// Every photo file on disk (library folder + older files in the main folder) with how many things use it.
async function listAll() {
  const usage = await usageMap();
  const out = [];
  for (const [dir, prefix] of [[LIBRARY_DIR, '/uploads/library/'], [UPLOAD_DIR, '/uploads/']]) {
    await fs.promises.mkdir(dir, { recursive: true });
    for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
      if (!e.isFile() || !FILE_NAME.test(e.name)) continue;
      const stat = await fs.promises.stat(path.join(dir, e.name));
      const url = `${prefix}${e.name}`;
      out.push({ name: e.name, url, size: stat.size, modified: stat.mtime, used_by: usage.get(url.toLowerCase()) || 0 });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = {
  UPLOAD_DIR, LIBRARY_DIR, FILE_NAME, cleanName, uniqueName, managedPath,
  isReferenced, deleteIfUnused, deleteManyIfUnused, usageMap, listAll,
};
