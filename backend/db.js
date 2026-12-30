const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  user: process.env.PG_USER,
  host: process.env.PG_HOST,
  database: process.env.PG_DATABASE,
  password: process.env.PG_PASSWORD,
  port: process.env.PG_PORT,
});

async function initDB() {
  try {
    // 1. Core Tables (Products & Transactions)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS products (
        barcode VARCHAR(50) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        price INT NOT NULL,
        stock INT DEFAULT 0,
        unit VARCHAR(50),
        min_stock INT DEFAULT 5,
        image_url TEXT,
        category VARCHAR(100) DEFAULT 'Khác'
      );
    `);

    // 2. User & Roles Table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(50) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        role VARCHAR(20) NOT NULL, -- 'admin', 'cashier'
        full_name VARCHAR(100)
      );
    `);

    // 3. Customer Loyalty Table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS customers (
        id SERIAL PRIMARY KEY,
        phone VARCHAR(15) UNIQUE NOT NULL,
        full_name VARCHAR(100),
        points INT DEFAULT 0,
        tier VARCHAR(20) DEFAULT 'Đồng', -- 'Đồng', 'Bạc', 'Vàng'
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    // Check and update Customers table columns
    const cColsCheck = await pool.query(`
      SELECT column_name FROM information_schema.columns WHERE table_name = 'customers';
    `);
    const cCols = cColsCheck.rows.map(r => r.column_name);

    if (cCols.includes('name') && cCols.includes('full_name')) {
      // Both exist, migrate data and drop legacy
      await pool.query('UPDATE customers SET full_name = name WHERE full_name IS NULL');
      await pool.query('ALTER TABLE customers DROP COLUMN name');
    } else if (cCols.includes('name') && !cCols.includes('full_name')) {
      await pool.query('ALTER TABLE customers RENAME COLUMN name TO full_name');
    } else if (!cCols.includes('full_name')) {
      await pool.query('ALTER TABLE customers ADD COLUMN full_name VARCHAR(100)');
    }
    if (!cCols.includes('points')) await pool.query('ALTER TABLE customers ADD COLUMN points INT DEFAULT 0');
    if (!cCols.includes('tier')) await pool.query("ALTER TABLE customers ADD COLUMN tier VARCHAR(20) DEFAULT 'Đồng'");

    // 4. Voucher Table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS vouchers (
        code VARCHAR(50) PRIMARY KEY,
        title VARCHAR(255),
        description TEXT,
        type VARCHAR(20) NOT NULL, -- 'fixed', 'percent'
        value INT NOT NULL,
        min_spend INT DEFAULT 0,
        max_discount INT,
        total_limit INT DEFAULT 1,
        used_count INT DEFAULT 0,
        status VARCHAR(20) DEFAULT 'active',
        expiry_date TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Ensure all columns exist for existing tables
    const vColsCheck = await pool.query(`
      SELECT column_name FROM information_schema.columns WHERE table_name = 'vouchers';
    `);
    const vCols = vColsCheck.rows.map(r => r.column_name);
    
    // Rename legacy columns if present
    if (vCols.includes('discount_type') && !vCols.includes('type')) {
      await pool.query('ALTER TABLE vouchers RENAME COLUMN discount_type TO type');
    }
    if (vCols.includes('discount_value') && !vCols.includes('value')) {
      await pool.query('ALTER TABLE vouchers RENAME COLUMN discount_value TO value');
    }

    // Add new columns if missing
    const vColsCheckFinal = await pool.query(`
      SELECT column_name FROM information_schema.columns WHERE table_name = 'vouchers';
    `);
    const vColsFinal = vColsCheckFinal.rows.map(r => r.column_name);

    if (!vColsFinal.includes('id')) await pool.query('ALTER TABLE vouchers ADD COLUMN id SERIAL');
    if (!vColsFinal.includes('type')) await pool.query("ALTER TABLE vouchers ADD COLUMN type VARCHAR(20) DEFAULT 'fixed'");
    if (!vColsFinal.includes('value')) await pool.query('ALTER TABLE vouchers ADD COLUMN value INT DEFAULT 0');
    if (!vColsFinal.includes('title')) await pool.query('ALTER TABLE vouchers ADD COLUMN title VARCHAR(255)');
    if (!vColsFinal.includes('description')) await pool.query('ALTER TABLE vouchers ADD COLUMN description TEXT');
    if (!vColsFinal.includes('total_limit')) await pool.query('ALTER TABLE vouchers ADD COLUMN total_limit INT DEFAULT 1');
    if (!vColsFinal.includes('used_count')) await pool.query('ALTER TABLE vouchers ADD COLUMN used_count INT DEFAULT 0');
    if (!vColsFinal.includes('max_discount')) await pool.query('ALTER TABLE vouchers ADD COLUMN max_discount INT');
    if (!vColsFinal.includes('status')) await pool.query("ALTER TABLE vouchers ADD COLUMN status VARCHAR(20) DEFAULT 'active'");
    if (!vColsFinal.includes('expiry_date')) await pool.query('ALTER TABLE vouchers ADD COLUMN expiry_date TIMESTAMP');
    if (!vColsFinal.includes('created_at')) await pool.query('ALTER TABLE vouchers ADD COLUMN created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP');

    // 5. Settings Table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS settings (
        key VARCHAR(50) PRIMARY KEY,
        value TEXT
      );
    `);

    // 6. Updated Transactions Table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS transactions (
        id SERIAL PRIMARY KEY,
        total_amount INT NOT NULL,
        customer_id INT,
        voucher_code VARCHAR(50),
        cashier_id INT,
        discount_amount INT DEFAULT 0,
        points_earned INT DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Force add columns if table already existed without them
    const tableCols = await pool.query(`
      SELECT column_name FROM information_schema.columns WHERE table_name = 'transactions';
    `);
    const cols = tableCols.rows.map(r => r.column_name);
    if (!cols.includes('customer_id')) await pool.query('ALTER TABLE transactions ADD COLUMN customer_id INT REFERENCES customers(id)');
    if (!cols.includes('voucher_code')) await pool.query('ALTER TABLE transactions ADD COLUMN voucher_code VARCHAR(50) REFERENCES vouchers(code)');
    if (!cols.includes('cashier_id')) await pool.query('ALTER TABLE transactions ADD COLUMN cashier_id INT REFERENCES users(id)');
    if (!cols.includes('discount_amount')) await pool.query('ALTER TABLE transactions ADD COLUMN discount_amount INT DEFAULT 0');
    if (!cols.includes('points_earned')) await pool.query('ALTER TABLE transactions ADD COLUMN points_earned INT DEFAULT 0');
    
    // Remove restrictive foreign key that prevents deleting vouchers
    try {
      await pool.query('ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_voucher_code_fkey');
    } catch (e) { console.log('Notice: Voucher constraint already removed or not found'); }

    await pool.query(`
      CREATE TABLE IF NOT EXISTS transaction_items (
        id SERIAL PRIMARY KEY,
        transaction_id INT REFERENCES transactions(id),
        product_barcode VARCHAR(50),
        quantity INT NOT NULL,
        price_at_time INT NOT NULL
      );
    `);

    // Fix column name inconsistency in transaction_items if exists
    const itemCols = await pool.query(`
      SELECT column_name FROM information_schema.columns WHERE table_name = 'transaction_items';
    `);
    const iCols = itemCols.rows.map(r => r.column_name);
    if (iCols.includes('barcode') && !iCols.includes('product_barcode')) {
      await pool.query('ALTER TABLE transaction_items RENAME COLUMN barcode TO product_barcode');
    }

    // Remove restrictive foreign key that prevents deleting products
    try {
      await pool.query('ALTER TABLE transaction_items DROP CONSTRAINT IF EXISTS transaction_items_barcode_fkey');
      await pool.query('ALTER TABLE transaction_items DROP CONSTRAINT IF EXISTS transaction_items_product_barcode_fkey');
    } catch (e) { console.log('Notice: Constraint already removed or not found'); }

    // --- SEEDING DATA ---
    
    // Seed Users
    await pool.query(`
      INSERT INTO users (username, password, role, full_name)
      VALUES 
        ('admin', 'admin', 'admin', 'Quản trị viên'),
        ('cashier1', '123456', 'cashier', 'Nguyễn Thu Ngân')
      ON CONFLICT (username) DO NOTHING;
    `);

    // Seed Settings
    await pool.query(`
      INSERT INTO settings (key, value)
      VALUES 
        ('point_rate', '10000'), -- 10,000đ = 1 điểm
        ('tier_silver', '500'),  -- 500đ điểm lên Bạc
        ('tier_gold', '2000')   -- 2000 điểm lên Vàng
      ON CONFLICT (key) DO NOTHING;
    `);

    // Seed Products
    for (const p of [
      ['8934588012228', 'Sữa Milo 180ml', 5000, 100, 'Sữa', 'Hộp', 'https://images.unsplash.com/photo-1550583724-1255818c0533?w=400'],
      ['8934822210115', 'Nước suối Aquafina 500ml', 5000, 200, 'Nước uống', 'Chai', 'https://images.unsplash.com/photo-1560023907-5f339617ea30?w=400'],
      ['8934563123456', 'Pepsi 320ml', 10000, 50, 'Nước uống', 'Lon', 'https://images.unsplash.com/photo-1553456558-aff63285bdd1?w=400'],
      ['8934564123456', 'Snack Khoai Tây Oishi', 6000, 45, 'Đồ ăn', 'Gói', 'https://images.unsplash.com/photo-1566478989037-eec170784d0b?w=400'],
      ['8934565123456', 'Khăn giấy', 15000, 30, 'Gia dụng', 'Gói', 'https://images.unsplash.com/photo-1584622650111-993a426fbf0a?w=400'],
      ['8934566123456', 'Nước rửa chén Sunlight 750g', 28000, 30, 'Gia dụng', 'Chai', 'https://images.unsplash.com/photo-1583947215259-38e31be8751f?w=400']
    ]) {
      await pool.query(`
        INSERT INTO products (barcode, name, price, stock, category, unit, image_url)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (barcode) DO NOTHING;
      `, p);
    }

    // Seed Vouchers
    try {
      await pool.query(`
        INSERT INTO vouchers (code, title, type, value, min_spend, total_limit, status)
        VALUES 
          ('KM10K', 'Giảm giá 10k', 'fixed', 10000, 50000, 100, 'active'),
          ('GIAM50', 'Giảm 5%', 'percent', 5, 200000, 50, 'active'),
          ('SUPERPOS', 'Siêu ưu đãi POS', 'fixed', 50000, 500000, 10, 'active')
        ON CONFLICT (code) DO NOTHING;
      `);
    } catch (e) {
      console.warn('Voucher seeding skipped or failed:', e.message);
    }

    // Seed some customers
    await pool.query(`
      INSERT INTO customers (phone, full_name, points, tier)
      VALUES 
        ('0912345678', 'Khách hàng Thân thiết', 1200, 'Bạc'),
        ('0988888888', 'Vip User', 5000, 'Vàng')
      ON CONFLICT (phone) DO NOTHING;
    `);

    console.log('Enterprise Database ready.');
  } catch (err) {
    console.error('Error during DB init:', err);
  }
}

module.exports = { pool, initDB };
