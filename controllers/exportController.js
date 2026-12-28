const ExcelJS = require('exceljs');
const pool = require('../config/db');

// A cell starting with = + - @ would run as a formula when opened in Excel, so it is stored as plain text.
const safe = (v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

// Admin: every product (one row per variant/pack size) as an .xlsx download.
exports.exportProducts = async (req, res) => {
  const [rows] = await pool.query(
    `SELECT p.id AS product_id, p.name, c.name AS category, p.description, p.is_featured, p.is_active, p.image, p.created_at,
            v.id AS variant_id, v.variant_name, v.price, v.mrp, v.stock_quantity
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     LEFT JOIN product_variants v ON v.product_id = p.id
     ORDER BY p.id ASC, v.price ASC, v.id ASC`
  );

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'RK Mart';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('Products', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = [
    { header: 'Product ID', key: 'product_id', width: 11 },
    { header: 'Product Name', key: 'name', width: 38 },
    { header: 'Category', key: 'category', width: 24 },
    { header: 'Variant / Pack Size', key: 'variant_name', width: 18 },
    { header: 'Selling Price (₹)', key: 'price', width: 16, style: { numFmt: '#,##0.00' } },
    { header: 'MRP (₹)', key: 'mrp', width: 12, style: { numFmt: '#,##0.00' } },
    { header: 'Discount %', key: 'discount', width: 11 },
    { header: 'Stock', key: 'stock', width: 9 },
    { header: 'Stock Status', key: 'status', width: 14 },
    { header: 'Visible in Store', key: 'visible', width: 15 },
    { header: 'Featured', key: 'featured', width: 10 },
    { header: 'Description', key: 'description', width: 50 },
    { header: 'Image URL', key: 'image', width: 40 },
    { header: 'Created On', key: 'created_at', width: 18, style: { numFmt: 'dd-mmm-yyyy' } },
  ];

  for (const r of rows) {
    const price = r.price == null ? null : Number(r.price);
    const mrp = r.mrp == null ? null : Number(r.mrp);
    const stock = r.stock_quantity == null ? null : Number(r.stock_quantity);
    sheet.addRow({
      product_id: r.product_id,
      name: safe(r.name),
      category: safe(r.category || 'Uncategorised'),
      variant_name: safe(r.variant_name || ''),
      price,
      mrp,
      discount: mrp && price != null && mrp > price ? Math.round(((mrp - price) / mrp) * 100) : 0,
      stock,
      status: stock == null ? '' : stock <= 0 ? 'Out of stock' : stock <= 10 ? 'Low stock' : 'In stock',
      visible: r.is_active ? 'Yes' : 'No',
      featured: r.is_featured ? 'Yes' : 'No',
      description: safe(r.description || ''),
      image: safe(r.image || ''),
      created_at: r.created_at,
    });
  }

  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.alignment = { vertical: 'middle' };
  header.height = 22;
  header.eachCell((cell) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF97134D' } }; });
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columns.length } };

  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="rkmart-products-${stamp}.xlsx"`);
  res.setHeader('Cache-Control', 'no-store');
  await workbook.xlsx.write(res);
  res.end();
};
