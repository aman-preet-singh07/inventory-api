require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const mysql = require('mysql2/promise');

const app = express();
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '1mb' }));

const db = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  decimalNumbers: true
});

app.get('/health', async (req, res) => {
  try { await db.query('SELECT 1'); res.json({status:'ok', database:'connected'}); }
  catch (err) { res.status(503).json({status:'error', database:'unavailable'}); }
});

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

app.use((req,res) => res.status(404).json({error:'Route not found'}));
app.use((err,req,res,next) => {
  console.error(err);
  if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({error:'A record with this unique value already exists'});
  if (err.code === 'ER_NO_REFERENCED_ROW_2') return res.status(400).json({error:'Referenced record does not exist'});
  res.status(500).json({error:'Internal server error'});
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`API listening on http://localhost:${port}`));
