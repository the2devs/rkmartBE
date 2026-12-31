const ExcelJS = require('exceljs');
const multer = require('multer');
const pool = require('../config/db');
const { listLibrary } = require('./libraryController');
const { deleteManyIfUnused } = require('../lib/imageStore');

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 5000;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } }).single('file');

// Header text (lower-cased, letters/digits only) -> field. The export file's headers are all recognised.
const HEADERS = {
  productid: 'productId', id: 'productId',
  productname: 'name', name: 'name', product: 'name',
  category: 'category',
  variantpacksize: 'variant', variant: 'variant', packsize: 'variant', size: 'variant', variantname: 'variant',
  sellingprice: 'price', price: 'price', sellingpricerupee: 'price',
  mrp: 'mrp', mrprupee: 'mrp',
  stock: 'stock', stockquantity: 'stock', quantity: 'stock',
  visibleinstore: 'visible', visible: 'visible', active: 'visible',
  featured: 'featured',
  description: 'description',
  imageurl: 'image', imagefilename: 'image', imagefile: 'image', image: 'image', photo: 'image',
};

// Turns any Excel cell (text, number, formula result, rich text, hyperlink, date) into plain text.
function cellText(value) {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map((t) => t.text).join('').trim();
    if ('result' in value) return cellText(value.result);
    if ('text' in value) return cellText(value.text);
    if ('error' in value) return '';
    return '';
  }
  // The export protects names that start with = + - @ with a leading quote; undo that.
  return String(value).replace(/^'(?=[=+\-@])/, '').trim();
}

function parseYesNo(text) {
  if (text === '') return undefined;
  const t = text.toLowerCase();
  if (['yes', 'y', 'true', '1'].includes(t)) return true;
  if (['no', 'n', 'false', '0'].includes(t)) return false;
  return null; // not understood
}

async function readSheet(buffer) {
  if (buffer.length < 4 || buffer.readUInt32BE(0) !== 0x504b0304) {
    throw Object.assign(new Error('That is not an Excel (.xlsx) file. Save your sheet as "Excel Workbook (.xlsx)" and try again.'), { statusCode: 400 });
  }
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw Object.assign(new Error('Could not read this Excel file. It may be damaged or password protected.'), { statusCode: 400 });
  }
  const sheet = workbook.worksheets.find((s) => s.name.toLowerCase() === 'products') || workbook.worksheets[0];
  if (!sheet) throw Object.assign(new Error('The Excel file has no sheets.'), { statusCode: 400 });

  const columns = {};
  sheet.getRow(1).eachCell((cell, col) => {
    const field = HEADERS[cellText(cell.value).toLowerCase().replace(/[^a-z0-9]/g, '')];
    if (field && !columns[field]) columns[field] = col;
  });
  const missing = ['name', 'variant', 'price'].filter((f) => !columns[f]);
  if (missing.length) {
    const labels = { name: 'Product Name', variant: 'Variant / Pack Size', price: 'Selling Price' };
    throw Object.assign(new Error(`Missing column(s) in the first row: ${missing.map((m) => labels[m]).join(', ')}. Download the template to see the expected layout.`), { statusCode: 400 });
  }
  if (sheet.rowCount - 1 > MAX_ROWS) {
    throw Object.assign(new Error(`This sheet has more than ${MAX_ROWS} rows. Please import it in smaller files.`), { statusCode: 400 });
  }

  const rows = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    // Optional columns that are not in the sheet count as empty.
    const r = { rowNumber, productId: '', name: '', category: '', variant: '', price: '', mrp: '', stock: '', visible: '', featured: '', description: '', image: '' };
    for (const [field, col] of Object.entries(columns)) r[field] = cellText(row.getCell(col).value);
    if (Object.entries(r).some(([k, v]) => k !== 'rowNumber' && v !== '')) rows.push(r);
  });
  return rows;
}

// Reads the sheet, checks every row against the database and returns what would change.
async function buildPlan(rows, connection) {
  const library = new Map((await listLibrary()).map((f) => [f.name.toLowerCase(), f]));
  const errors = [];
  const groups = new Map(); // key -> { key, firstRow, rows[] }

  for (const r of rows) {
    const key = r.productId ? `id:${r.productId}` : `n:${r.name.toLowerCase()}`;
    if (!r.productId && !r.name) { errors.push({ row: r.rowNumber, message: 'Product Name is empty' }); continue; }
    if (!groups.has(key)) groups.set(key, { key, rows: [] });
    groups.get(key).rows.push(r);
  }

  const [products] = await connection.query('SELECT id, name, category_id, image FROM products');
  const [categories] = await connection.query('SELECT id, name FROM categories');
  const [variants] = await connection.query('SELECT id, product_id, variant_name FROM product_variants');
  const catByName = new Map(categories.map((c) => [c.name.toLowerCase(), c]));
  const productsById = new Map(products.map((p) => [p.id, p]));
  const productsByName = new Map();
  for (const p of products) {
    const k = p.name.toLowerCase();
    productsByName.set(k, [...(productsByName.get(k) || []), p]);
  }
  const variantsByProduct = new Map();
  for (const v of variants) {
    if (!variantsByProduct.has(v.product_id)) variantsByProduct.set(v.product_id, new Map());
    variantsByProduct.get(v.product_id).set(v.variant_name.toLowerCase(), v);
  }

  const plan = [];
  const newCategories = new Set();
  const skippedProducts = new Set();

  for (const g of groups.values()) {
    const groupErrors = [];
    const bad = (row, message) => groupErrors.push({ row, message });

    // Which existing product (if any) is this?
    let existing = null;
    const idText = g.rows[0].productId;
    if (idText) {
      const id = Number(idText);
      existing = Number.isInteger(id) ? productsById.get(id) : null;
      if (!existing) bad(g.rows[0].rowNumber, `Product ID "${idText}" does not exist. Leave Product ID empty to add a new product.`);
    } else {
      const found = productsByName.get(g.rows[0].name.toLowerCase()) || [];
      if (found.length > 1) bad(g.rows[0].rowNumber, `"${g.rows[0].name}" matches ${found.length} existing products. Put the Product ID in the sheet to say which one.`);
      else existing = found[0] || null;
    }

    const first = (field) => g.rows.map((r) => r[field]).find((v) => v !== '') ?? '';
    const name = first('name') || existing?.name || '';
    if (name.length > 255) bad(g.rows[0].rowNumber, 'Product Name is longer than 255 characters');
    let image = first('image');
    if (image && !/^(https?:\/\/|\/uploads\/)/i.test(image)) {
      // A bare file name refers to a photo uploaded to the server's image library.
      const file = library.get(image.toLowerCase());
      if (file) image = file.url;
      else bad(g.rows.find((r) => r.image)?.rowNumber, `Image "${image}" is not on the server. Upload it first with "Image library", then use its exact file name.`);
    }
    const visible = parseYesNo(first('visible'));
    const featured = parseYesNo(first('featured'));
    if (visible === null) bad(g.rows.find((r) => r.visible)?.rowNumber, 'Visible in Store must be Yes or No');
    if (featured === null) bad(g.rows.find((r) => r.featured)?.rowNumber, 'Featured must be Yes or No');

    const categoryName = first('category');
    if (categoryName.length > 100) bad(g.rows.find((r) => r.category)?.rowNumber, 'Category name is longer than 100 characters');
    if (!existing && !categoryName) { /* uncategorised is allowed */ }

    const seen = new Set();
    const lines = [];
    for (const r of g.rows) {
      const vname = r.variant;
      if (!vname) { bad(r.rowNumber, 'Variant / Pack Size is empty (e.g. "1 kg")'); continue; }
      if (vname.length > 50) { bad(r.rowNumber, 'Variant / Pack Size is longer than 50 characters'); continue; }
      if (seen.has(vname.toLowerCase())) { bad(r.rowNumber, `The pack size "${vname}" appears twice for this product`); continue; }
      seen.add(vname.toLowerCase());
      const existingVariant = existing ? variantsByProduct.get(existing.id)?.get(vname.toLowerCase()) : null;

      const price = r.price === '' ? NaN : Number(r.price);
      if (!Number.isFinite(price) || price < 0) { bad(r.rowNumber, `Selling Price "${r.price}" must be a number, 0 or more`); continue; }
      const mrp = r.mrp === '' ? null : Number(r.mrp);
      if (mrp !== null && (!Number.isFinite(mrp) || mrp < price)) { bad(r.rowNumber, 'MRP must be a number that is not lower than the Selling Price'); continue; }
      const stock = r.stock === '' ? null : Number(r.stock);
      if (stock !== null && (!Number.isInteger(stock) || stock < 0)) { bad(r.rowNumber, `Stock "${r.stock}" must be a whole number, 0 or more`); continue; }
      lines.push({ row: r.rowNumber, name: vname, price, mrp, stock, existingId: existingVariant?.id || null });
    }

    if (groupErrors.length) {
      errors.push(...groupErrors);
      skippedProducts.add(g.key);
      continue;
    }

    if (categoryName && !catByName.has(categoryName.toLowerCase())) newCategories.add(categoryName);
    plan.push({
      action: existing ? 'update' : 'create',
      existingId: existing?.id || null,
      oldImage: existing?.image || null,
      name,
      categoryName,
      description: first('description'),
      image,
      visible,
      featured,
      lines,
    });
  }

  return { plan, errors, skipped: skippedProducts.size, newCategories: [...newCategories], catByName };
}

function summarize(result, rowCount) {
  const { plan, errors, skipped, newCategories } = result;
  const variantsNew = plan.reduce((n, p) => n + p.lines.filter((l) => !l.existingId).length, 0);
  const variantsUpdated = plan.reduce((n, p) => n + p.lines.filter((l) => l.existingId).length, 0);
  return {
    rows: rowCount,
    products_to_create: plan.filter((p) => p.action === 'create').length,
    products_to_update: plan.filter((p) => p.action === 'update').length,
    variants_to_create: variantsNew,
    variants_to_update: variantsUpdated,
    categories_to_create: newCategories,
    products_skipped: skipped,
    errors: errors.sort((a, b) => a.row - b.row).slice(0, 200),
    error_count: errors.length,
    preview: plan.slice(0, 30).map((p) => ({ name: p.name, action: p.action, category: p.categoryName || null, variants: p.lines.length })),
  };
}

async function applyPlan(connection, result) {
  const replacedImages = [];
  const catByName = new Map(result.catByName);
  for (const name of result.newCategories) {
    const [r] = await connection.query('INSERT INTO categories (name) VALUES (?)', [name]);
    catByName.set(name.toLowerCase(), { id: r.insertId, name });
  }
  for (const p of result.plan) {
    const categoryId = p.categoryName ? catByName.get(p.categoryName.toLowerCase()).id : undefined;
    let productId = p.existingId;
    if (p.action === 'create') {
      const [r] = await connection.query(
        'INSERT INTO products (category_id, name, description, image, is_featured, is_active) VALUES (?, ?, ?, ?, ?, ?)',
        [categoryId ?? null, p.name, p.description || null, p.image || null, p.featured ?? false, p.visible ?? true]
      );
      productId = r.insertId;
    } else {
      // Blank cells in the sheet leave the current value alone.
      const sets = [];
      const vals = [];
      const add = (col, val) => { sets.push(`${col} = ?`); vals.push(val); };
      if (p.name) add('name', p.name);
      if (categoryId !== undefined) add('category_id', categoryId);
      if (p.description) add('description', p.description);
      if (p.image) { add('image', p.image); if (p.oldImage && p.oldImage !== p.image) replacedImages.push(p.oldImage); }
      if (p.visible !== undefined) add('is_active', p.visible);
      if (p.featured !== undefined) add('is_featured', p.featured);
      if (sets.length) await connection.query(`UPDATE products SET ${sets.join(', ')} WHERE id = ?`, [...vals, productId]);
    }
    for (const l of p.lines) {
      if (l.existingId) {
        await connection.query(
          'UPDATE product_variants SET price = ?, mrp = COALESCE(?, IF(mrp < ?, NULL, mrp)), stock_quantity = COALESCE(?, stock_quantity) WHERE id = ?',
          [l.price, l.mrp, l.price, l.stock, l.existingId]
        );
      } else {
        await connection.query(
          'INSERT INTO product_variants (product_id, variant_name, price, mrp, stock_quantity) VALUES (?, ?, ?, ?, ?)',
          [productId, l.name, l.price, l.mrp, l.stock ?? 0]
        );
      }
    }
  }
  return replacedImages;
}

// POST /admin/products/import            -> imports
// POST /admin/products/import?dry_run=1  -> only reports what would happen
exports.importProducts = (req, res, next) => {
  upload(req, res, async (uploadError) => {
    if (uploadError) {
      const tooBig = uploadError.code === 'LIMIT_FILE_SIZE';
      return res.status(tooBig ? 413 : 400).json({ message: tooBig ? 'That file is too large (max 5 MB).' : 'Could not read the uploaded file.' });
    }
    if (!req.file) return res.status(400).json({ message: 'Choose an Excel (.xlsx) file to import.' });
    const dryRun = req.query.dry_run === '1';
    let connection;
    try {
      const rows = await readSheet(req.file.buffer);
      if (!rows.length) return res.status(400).json({ message: 'The sheet has no product rows under the header.' });
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const result = await buildPlan(rows, connection);
      let replaced = [];
      if (!dryRun && result.plan.length) replaced = await applyPlan(connection, result);
      if (dryRun) await connection.rollback(); else await connection.commit();
      if (replaced.length) await deleteManyIfUnused(replaced); // photos the sheet swapped out, once nothing uses them
      return res.json({ dry_run: dryRun, ...summarize(result, rows.length) });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally {
      if (connection) connection.release();
    }
  });
};

// A ready-to-fill sheet: the data headers plus an instructions tab.
exports.importTemplate = async (req, res) => {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'RK Mart';
  const sheet = wb.addWorksheet('Products', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = [
    { header: 'Product ID', key: 'a', width: 11 },
    { header: 'Product Name', key: 'b', width: 38 },
    { header: 'Category', key: 'c', width: 24 },
    { header: 'Variant / Pack Size', key: 'd', width: 18 },
    { header: 'Selling Price (₹)', key: 'e', width: 16 },
    { header: 'MRP (₹)', key: 'f', width: 12 },
    { header: 'Stock', key: 'g', width: 9 },
    { header: 'Visible in Store', key: 'h', width: 15 },
    { header: 'Featured', key: 'i', width: 10 },
    { header: 'Description', key: 'j', width: 50 },
    { header: 'Image File Name', key: 'k', width: 30 },
  ];
  const head = sheet.getRow(1);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF97134D' } }; });

  const help = wb.addWorksheet('How to fill');
  help.getColumn(1).width = 110;
  [
    'HOW TO IMPORT PRODUCTS',
    '',
    '1. Fill the "Products" sheet: one row per product pack size. A product with 3 sizes takes 3 rows with the same Product Name.',
    '2. Required columns: Product Name, Variant / Pack Size (e.g. 1 kg), Selling Price.',
    '3. Optional: Category (created automatically if it is new), MRP, Stock, Visible in Store (Yes/No), Featured (Yes/No), Description, Image File Name.',
    '4. Image File Name: first upload your photos with "Image library" (Products page), then type the exact file name here, e.g. atta-5kg.jpg. Leave empty for no photo.',
    '5. Product ID: leave empty for new products. To update an existing product, put its ID, or just use the exact same Product Name.',
    '6. When updating, empty cells keep the current value. Stock in the sheet replaces the current stock. Pack sizes missing from the sheet are NOT deleted.',
    '7. Tip: use "Export to Excel", change what you need, and import the same file back to update prices and stock in bulk.',
    '',
    'EXAMPLE (do not leave example rows in the Products sheet)',
    'Product Name: Aashirvaad Atta | Category: Atta, Rice & Dal | Variant: 5 kg | Price: 245 | MRP: 280 | Stock: 40 | Visible: Yes',
    'Product Name: Aashirvaad Atta | Category: Atta, Rice & Dal | Variant: 10 kg | Price: 470 | MRP: 540 | Stock: 25 | Visible: Yes',
  ].forEach((line, i) => { help.getCell(`A${i + 1}`).value = line; });
  help.getCell('A1').font = { bold: true, size: 14 };
  help.getCell('A11').font = { bold: true };

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="rkmart-product-import-template.xlsx"');
  await wb.xlsx.write(res);
  res.end();
};
