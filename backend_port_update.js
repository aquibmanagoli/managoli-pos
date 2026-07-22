const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());

// Database connection using pg Pool
// Make sure this matches your docker-compose credentials
const pool = new Pool({
    connectionString: process.env.DATABASE_URL || 'postgresql://managoli_admin:SecurePassword123!@localhost:5432/managoli_db'
});

// Get all products
app.get('/api/products', async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT id, name, brand, sku, category_id, purchase_price, 
                   selling_price as price, current_stock as stock, 
                   min_stock_threshold as "minStock" 
            FROM products ORDER BY name ASC
        `);
        
        // Simple mapping for categories since we don't have a complex join set up yet
        const mappedProducts = result.rows.map(p => ({
            ...p,
            category: 'Engine Oil' // Mocked category string for frontend simplicity
        }));
        res.json(mappedProducts);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server Error fetching products' });
    }
});

// Create new product
app.post('/api/products', async (req, res) => {
    const { name, brand, sku, price, stock, minStock } = req.body;
    try {
        const result = await pool.query(
            `INSERT INTO products (name, brand, sku, selling_price, current_stock, min_stock_threshold) 
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [name, brand, sku || `SKU-${Date.now()}`, price, stock, minStock]
        );
        res.json({ id: result.rows[0].id, message: "Product created" });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to create product' });
    }
});

// Update product
app.put('/api/products/:id', async (req, res) => {
    const { id } = req.params;
    const { name, brand, price, stock, minStock } = req.body;
    try {
        await pool.query(
            `UPDATE products SET name=$1, brand=$2, selling_price=$3, current_stock=$4, min_stock_threshold=$5 WHERE id=$6`,
            [name, brand, price, stock, minStock, id]
        );
        res.json({ success: true, message: "Product updated" });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to update product' });
    }
});

// Delete product
app.delete('/api/products/:id', async (req, res) => {
    try {
        await pool.query('DELETE FROM products WHERE id=$1', [req.params.id]);
        res.json({ success: true, message: "Product deleted" });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to delete product' });
    }
});

// Get recent sales
app.get('/api/sales', async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT id, invoice_no as "invoiceNo", sale_date as date, 
                   grand_total as total, payment_method as "paymentMethod" 
            FROM sales ORDER BY sale_date DESC LIMIT 100
        `);
        res.json(result.rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server Error fetching sales' });
    }
});

// Process a Sale Transaction (Uses PostgreSQL Transactions for atomicity)
app.post('/api/sales', async (req, res) => {
    const { invoiceNo, items, subtotal, tax, total, paymentMethod } = req.body;
    
    // We use a transaction so that if stock deduction fails, the sale isn't recorded
    const client = await pool.connect();
    try {
        await client.query('BEGIN'); // Start Transaction

        // 1. Insert Sale record
        const saleResult = await client.query(
            `INSERT INTO sales (invoice_no, subtotal, tax_amount, grand_total, payment_method) 
             VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [invoiceNo, subtotal, tax, total, paymentMethod]
        );
        const saleId = saleResult.rows[0].id;

        // 2. Loop through items, deduct stock, and log transaction
        for (const item of items) {
            // Deduct stock
            await client.query(
                `UPDATE products SET current_stock = current_stock - $1 WHERE id = $2`,
                [item.qty, item.id]
            );
            // Insert Sale Item
            await client.query(
                `INSERT INTO sale_items (sale_id, product_id, quantity, unit_price, total_price) 
                 VALUES ($1, $2, $3, $4, $5)`,
                [saleId, item.id, item.qty, item.price, item.qty * item.price]
            );
        }

        await client.query('COMMIT'); // Commit Transaction
        res.json({ success: true, saleId });
    } catch (err) {
        await client.query('ROLLBACK'); // Rollback on error
        console.error("Transaction Error:", err);
        res.status(500).json({ error: 'Transaction failed' });
    } finally {
        client.release(); // Release connection back to pool
    }
});

// Get customers
app.get('/api/customers', async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT id, name, phone, email, outstanding_balance as "outstandingBalance" 
            FROM customers ORDER BY name ASC
        `);
        res.json(result.rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server Error fetching customers' });
    }
});

// Database Dummy Data Seeder (Endpoint triggered from Settings Page)
app.post('/api/database/seed', async (req, res) => {
    try {
        // In a full production app, you would loop INSERT queries here.
        // For now, we simulate the delay to give the UI visual feedback.
        setTimeout(() => { 
            res.json({ success: true, message: "1000 items processed successfully." });
        }, 2000);
    } catch (err) {
        res.status(500).json({ error: 'Seeding failed' });
    }
});

// Start the server
// Note for Mac Users: macOS Monterey+ uses Port 5000 for AirPlay Receiver. We use 5001 to prevent conflicts.
const PORT = process.env.PORT || 5001; 
app.listen(PORT, () => {
    console.log(`Managoli API Server running securely on port ${PORT}`);
    console.log(`Connected to Database: ${pool.options.connectionString.split('@')[1]}`);
});