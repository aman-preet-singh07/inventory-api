# 01 Inventory Api

Inventory CRUD API with product categories, stock adjustments, low-stock reporting and validation.

## Setup
1. Install Node.js 20+ and MySQL 8+.
2. Create a database:
   ```sql
   CREATE DATABASE 01_inventory_api;
   ```
3. Import `schema.sql` into that database.
4. Copy `.env.example` to `.env` and update your MySQL password.
5. Install dependencies and start:
   ```bash
   npm install
   npm run dev
   ```
6. Test `GET http://localhost:3000/health`.

## API routes
app.get('/api/products', async (req,res) => {
  const [rows] = await db.query(`SELECT p.*, c.name AS category FROM products p LEFT JOIN categories c ON c.id=p.category_id ORDER BY p.id DESC`);
  res.json(rows);
});
app.get('/api/products/low-stock', async (req,res) => {
  const [rows] = await db.query('SELECT * FROM products WHERE quantity <= low_stock_at ORDER BY quantity');
  res.json(rows);
});
app.post('/api/products', async (req,res) => {
  const {name, sku, category_id=null, price=0, quantity=0, low_stock_at=5} = req.body;
  if (!name || !sku || Number(price)<0 || !Number.isInteger(Number(quantity)) || Number(quantity)<0)
    return res.status(400).json({error:'Provide name, SKU, non-negative price and whole-number quantity.'});
  const [r] = await db.execute('INSERT INTO products(name,sku,category_id,price,quantity,low_stock_at) VALUES(?,?,?,?,?,?)',[name,sku,category_id,price,quantity,low_stock_at]);
  res.status(201).json({id:r.insertId, message:'Product created'});
});
app.patch('/api/products/:id', async (req,res) => {
  const allowed = ['name','sku','category_id','price','low_stock_at'];
  const fields = allowed.filter(k => req.body[k] !== undefined);
  if (!fields.length) return res.status(400).json({error:'No editable fields supplied'});
  const values = fields.map(k=>req.body[k]);
  const [r] = await db.execute(`UPDATE products SET ${fields.map(k=>`${k}=?`).join(',')} WHERE id=?`,[...values,req.params.id]);
  if (!r.affectedRows) return res.status(404).json({error:'Product not found'});
  res.json({message:'Product updated'});
});
app.post('/api/products/:id/stock', async (req,res) => {
  const delta = Number(req.body.change);
  if (!Number.isInteger(delta) || delta===0) return res.status(400).json({error:'change must be a non-zero integer'});
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute('SELECT quantity FROM products WHERE id=? FOR UPDATE',[req.params.id]);
    if (!rows.length) { await conn.rollback(); return res.status(404).json({error:'Product not found'}); }
    const next = rows[0].quantity + delta;
    if (next < 0) { await conn.rollback(); return res.status(400).json({error:'Stock cannot become negative'}); }
    await conn.execute('UPDATE products SET quantity=? WHERE id=?',[next,req.params.id]);
    await conn.execute('INSERT INTO stock_movements(product_id,change_amount,note) VALUES(?,?,?)',[req.params.id,delta,req.body.note || null]);
    await conn.commit();
    res.json({product_id:Number(req.params.id), quantity:next});
  } catch(e) { await conn.rollback(); throw e; } finally { conn.release(); }
});
app.delete('/api/products/:id', async (req,res) => {
  const [r] = await db.execute('DELETE FROM products WHERE id=?',[req.params.id]);
  if (!r.affectedRows) return res.status(404).json({error:'Product not found'});
  res.status(204).end();
});

## Notes
- Send and receive JSON.
- SQL values are parameterized.
- Do not expose your `.env` file or commit secrets.
- This is a portfolio starter, not a production-ready system. Add authentication, role-based authorization, tests, rate limits, pagination and deployment before real customer use.
