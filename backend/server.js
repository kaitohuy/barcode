const express = require('express');
const cors = require('cors');
const path = require('path');
const { pool, initDB } = require('./db');
require('dotenv').config();

const app = express();
const port = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let clients = [];

initDB().then(() => {
  console.log('Database initialization check complete.');
});

// SSE Endpoint
app.get('/api/v1/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders(); 
  res.write(`data: ${JSON.stringify({ type: 'connected', message: 'SSE Connection Established' })}\n\n`);
  clients.push(res);
  req.on('close', () => {
    clients = clients.filter(client => client !== res);
  });
});

function broadcast(data) {
  clients.forEach(client => {
    client.write(`data: ${JSON.stringify(data)}\n\n`);
  });
}

// --- AUTH API ---
app.post('/api/v1/auth/login', async (req, res) => {
  const { username, password } = req.body;
  try {
    const result = await pool.query('SELECT * FROM users WHERE username = $1 AND password = $2', [username, password]);
    if (result.rows.length > 0) {
      res.json(result.rows[0]);
    } else {
      res.status(401).json({ error: 'Tài khoản hoặc mật khẩu không đúng' });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- CUSTOMER & LOYALTY API ---
app.get('/api/v1/customers/:phone', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM customers WHERE phone = $1', [req.params.phone]);
    if (result.rows.length > 0) res.json(result.rows[0]);
    else res.status(404).json({ error: 'Không tìm thấy khách hàng' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/v1/customers/:phone/history', async (req, res) => {
  try {
    const custRes = await pool.query('SELECT id FROM customers WHERE phone = $1', [req.params.phone]);
    if (custRes.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const result = await pool.query('SELECT * FROM transactions WHERE customer_id = $1 ORDER BY created_at DESC', [custRes.rows[0].id]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});
app.post('/api/v1/customers', async (req, res) => {
  const { phone, full_name } = req.body;
  try {
    const result = await pool.query(
      'INSERT INTO customers (phone, full_name, points, tier) VALUES ($1, $2, 0, \'Đồng\') RETURNING *',
      [phone, full_name]
    );
    res.json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'SĐT này đã tồn tại!' });
    res.status(500).json({ error: err.message });
  }
});

// --- VOUCHER API ---
app.get('/api/v1/vouchers', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM vouchers ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/v1/vouchers', async (req, res) => {
  const { code, title, description, type, value, min_spend, max_discount, total_limit, expiry_date } = req.body;
  try {
    await pool.query(
      `INSERT INTO vouchers (code, title, description, type, value, min_spend, max_discount, total_limit, expiry_date, status) 
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active') 
       ON CONFLICT (code) DO UPDATE 
       SET title = $2, description = $3, type = $4, value = $5, min_spend = $6, max_discount = $7, total_limit = $8, expiry_date = $9, status = 'active'`,
      [code, title, description, type, value, min_spend, max_discount, total_limit || 1, expiry_date]
    );
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.put('/api/v1/vouchers/:code/status', async (req, res) => {
  const { status } = req.body;
  try {
    await pool.query('UPDATE vouchers SET status = $1 WHERE code = $2', [status, req.params.code]);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/v1/vouchers/:code', async (req, res) => {
  try {
    await pool.query('DELETE FROM vouchers WHERE code = $1', [req.params.code]);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// --- SETTINGS API ---
app.get('/api/v1/settings', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM settings');
    const settings = {};
    result.rows.forEach(r => settings[r.key] = r.value);
    res.json(settings);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/v1/settings', async (req, res) => {
  const settings = req.body;
  try {
    for (const [key, value] of Object.entries(settings)) {
      await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', [key, String(value)]);
    }
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// --- PRODUCT MANAGEMENT API ---
app.get('/api/v1/products', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM products ORDER BY name ASC');
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/v1/products/search', async (req, res) => {
  const { q } = req.query;
  if (!q) return res.json([]);
  try {
    const result = await pool.query('SELECT * FROM products WHERE name ILIKE $1 OR barcode ILIKE $1 LIMIT 5', [`%${q}%`]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/v1/products', async (req, res) => {
  const { barcode, name, price, stock, image_url, unit, min_stock, category } = req.body;
  try {
    const result = await pool.query(
      `INSERT INTO products (barcode, name, price, stock, image_url, unit, min_stock, category) 
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) 
       ON CONFLICT (barcode) DO UPDATE 
       SET name = $2, price = $3, stock = $4, image_url = $5, unit = $6, min_stock = $7, category = $8
       RETURNING *`,
      [barcode, name, price, stock, image_url, unit, min_stock, category || 'Khác']
    );
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/v1/products/:barcode', async (req, res) => {
  try {
    await pool.query('DELETE FROM products WHERE barcode = $1', [req.params.barcode]);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// --- TRANSACTION API ---
app.post('/api/v1/checkout', async (req, res) => {
  const { items, total_amount, customer_id, voucher_code, discount_amount, cashier_id } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Check stock
    for (const item of items) {
      const productRes = await client.query('SELECT stock, name FROM products WHERE barcode = $1', [item.barcode]);
      if (productRes.rows[0].stock < item.qty) throw new Error(`Hết hàng: ${productRes.rows[0].name}`);
    }

    // 2. Calculate points
    const settingsRes = await pool.query('SELECT value FROM settings WHERE key = $1', ['point_rate']);
    const pointRate = parseInt(settingsRes.rows[0]?.value || 10000);
    const pointsEarned = Math.floor(total_amount / pointRate);

    // 3. Create transaction
    const transResult = await client.query(
      'INSERT INTO transactions (total_amount, customer_id, voucher_code, discount_amount, points_earned, cashier_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
      [total_amount, customer_id, voucher_code, discount_amount, pointsEarned, cashier_id]
    );
    const transactionId = transResult.rows[0].id;

    // Update Voucher status if used
    if (voucher_code) {
      await client.query('UPDATE vouchers SET used_count = used_count + 1 WHERE code = $1', [voucher_code]);
      // Update status to exhausted if limit reached
      await client.query(`
        UPDATE vouchers 
        SET status = 'exhausted' 
        WHERE code = $1 AND used_count >= total_limit
      `, [voucher_code]);
    }

    // 4. Update items and stock
    for (const item of items) {
      await client.query('INSERT INTO transaction_items (transaction_id, product_barcode, quantity, price_at_time) VALUES ($1, $2, $3, $4)', [transactionId, item.barcode, item.qty, item.price]);
      await client.query('UPDATE products SET stock = stock - $1 WHERE barcode = $2', [item.qty, item.barcode]);
    }

    // 5. Update customer points & tiers
    if (customer_id) {
      const setRes = await pool.query('SELECT key, value FROM settings WHERE key LIKE $1', ['tier_%']);
      const tiers = {}; setRes.rows.forEach(r => tiers[r.key] = parseInt(r.value));
      
      const custRes = await client.query('UPDATE customers SET points = points + $1 WHERE id = $2 RETURNING points', [pointsEarned, customer_id]);
      const newPoints = custRes.rows[0].points;
      
      let newTier = 'Đồng';
      if (newPoints >= tiers.tier_gold) newTier = 'Vàng';
      else if (newPoints >= tiers.tier_silver) newTier = 'Bạc';
      
      await client.query('UPDATE customers SET tier = $1 WHERE id = $2', [newTier, customer_id]);
    }

    await client.query('COMMIT');
    res.json({ success: true, transactionId });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(400).json({ error: err.message });
  } finally { client.release(); }
});

app.get('/api/v1/transactions', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM transactions ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/v1/transactions/:id', async (req, res) => {
  try {
    const items = await pool.query(`
      SELECT ti.*, p.name 
      FROM transaction_items ti 
      JOIN products p ON ti.product_barcode = p.barcode 
      WHERE ti.transaction_id = $1
    `, [req.params.id]);
    res.json(items.rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/v1/products/:barcode', async (req, res) => {
  try {
    await pool.query('DELETE FROM products WHERE barcode = $1', [req.params.barcode]);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/v1/vouchers/:code', async (req, res) => {
  try {
    await pool.query('DELETE FROM vouchers WHERE code = $1', [req.params.code]);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/v1/stats', async (req, res) => {
  try {
    const revenue = await pool.query('SELECT SUM(total_amount) as total FROM transactions');
    const count = await pool.query('SELECT COUNT(*) as count FROM transactions');
    const recent = await pool.query('SELECT * FROM transactions ORDER BY created_at DESC LIMIT 50');
    const lowStock = await pool.query('SELECT * FROM products WHERE stock <= min_stock');
    res.json({ total_revenue: parseInt(revenue.rows[0].total || 0), transaction_count: parseInt(count.rows[0].count), recent_transactions: recent.rows, low_stock: lowStock.rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// --- SMART SCAN API ---
app.post('/api/v1/scans', async (req, res) => {
  const { barcode } = req.body;
  if (!barcode) return res.status(400).json({ error: 'Required' });
  const q = String(barcode).trim();

  try {
    // 1. Check Product
    const prodRes = await pool.query('SELECT * FROM products WHERE barcode = $1', [q]);
    if (prodRes.rows.length > 0) {
      const product = prodRes.rows[0];
      broadcast({ type: 'scan_product', product });
      // Flatten for simpler clients like ESP32/OLED
      return res.json({ 
        type: 'product', 
        name: product.name, 
        price: product.price, 
        barcode: product.barcode,
        data: product 
      });
    }

    // 2. Check Loyalty Barcode (Numeric Rule: First 10 = Phone, rest = Voucher ID)
    if (q.length >= 10 && /^\d+$/.test(q)) {
      const phone = q.substring(0, 10);
      const vIdPart = q.substring(10);
      
      const custRes = await pool.query('SELECT * FROM customers WHERE phone = $1', [phone]);
      if (custRes.rows.length > 0) {
        broadcast({ type: 'scan_customer', customer: custRes.rows[0] });
        
        if (vIdPart) {
          const vId = parseInt(vIdPart);
          const vRes = await pool.query('SELECT * FROM vouchers WHERE id = $1 AND status = \'active\' AND used_count < total_limit', [vId]);
          if (vRes.rows.length > 0) {
            broadcast({ type: 'scan_voucher', voucher: vRes.rows[0] });
          }
        }
        return res.json({ success: true, loyalty: true });
      }
    }

    // 3. Fallback for old LP: format
    if (q.startsWith('LP:')) {
      const parts = q.split(':');
      if (parts.length >= 2) {
        const phone = parts[1];
        const vCode = parts[2];
        const custRes = await pool.query('SELECT * FROM customers WHERE phone = $1', [phone]);
        if (custRes.rows.length > 0) broadcast({ type: 'scan_customer', customer: custRes.rows[0] });
        if (vCode) {
          const vRes = await pool.query('SELECT * FROM vouchers WHERE code = $1 AND status = \'active\'', [vCode]);
          if (vRes.rows.length > 0) broadcast({ type: 'scan_voucher', voucher: vRes.rows[0] });
        }
        return res.json({ success: true });
      }
    }

    // 2. Check Customer Phone (starts with 0, 10 digits)
    if (q.startsWith('0') && q.length === 10) {
      const custRes = await pool.query('SELECT * FROM customers WHERE phone = $1', [q]);
      if (custRes.rows.length > 0) {
        broadcast({ type: 'scan_customer', customer: custRes.rows[0] });
        return res.json({ type: 'customer', data: custRes.rows[0] });
      }
    }

    // 3. Check Voucher
    const vRes = await pool.query('SELECT * FROM vouchers WHERE code = $1 AND is_used = FALSE', [q]);
    if (vRes.rows.length > 0) {
      broadcast({ type: 'scan_voucher', voucher: vRes.rows[0] });
      return res.json({ type: 'voucher', data: vRes.rows[0] });
    }

    // New Product?
    broadcast({ type: 'scan_new', barcode: q });
    res.status(404).json({ error: 'New barcode' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Healthcheck Endpoint
app.get('/api/v1/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected', uptime_s: Math.floor(process.uptime()) });
  } catch (err) {
    res.status(503).json({ status: 'error', database: 'disconnected', error: err.message });
  }
});

app.listen(port, () => { console.log(`Server Enterprise running on port ${port}`); });
