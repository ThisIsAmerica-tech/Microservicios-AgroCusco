require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');
const { publicarMetricas } = require('./cloudwatch');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 8005;
const NOTIFICACIONES_URL = process.env.NOTIFICACIONES_URL || 'http://localhost:8004/notificaciones';

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: process.env.DB_PORT || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'agrocusco_pagos',
  waitForConnections: true,
  connectionLimit: 10
});

const METODOS_VALIDOS = ['yape', 'plin', 'tarjeta', 'contra_entrega'];
const ESTADOS_VALIDOS = ['pendiente', 'confirmado', 'fallido', 'reembolsado'];

app.get('/health', (req, res) => {
  res.json({ service: 'pagos-service', status: 'ok', port: PORT });
});

// Registrar un nuevo pago
app.post('/pagos', async (req, res) => {
  const { pedido_id, monto, metodo, codigo_operacion = null } = req.body;

  if (!pedido_id || typeof monto !== 'number' || monto <= 0) {
    return res.status(400).json({ error: 'pedido_id y monto positivo son obligatorios' });
  }
  if (!METODOS_VALIDOS.includes(metodo)) {
    return res.status(400).json({ error: `metodo debe ser uno de: ${METODOS_VALIDOS.join(', ')}` });
  }

  try {
    const [result] = await pool.query(
      'INSERT INTO pagos (pedido_id, monto, metodo, codigo_operacion) VALUES (?, ?, ?, ?)',
      [pedido_id, monto, metodo, codigo_operacion]
    );

    publicarMetricas('pagos-service', [
      { nombre: 'PagosRegistrados', valor: 1, unidad: 'Count', dimensiones: [{ Name: 'Metodo', Value: metodo }] },
      { nombre: 'MontoRegistrado', valor: monto, unidad: 'None', dimensiones: [{ Name: 'Metodo', Value: metodo }] }
    ]);

    res.status(201).json({
      id: result.insertId,
      pedido_id,
      monto,
      metodo,
      estado: 'pendiente',
      codigo_operacion
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al registrar el pago', detalle: err.message });
  }
});

// Listar pagos (con filtro opcional ?estado=confirmado)
app.get('/pagos', async (req, res) => {
  const { estado } = req.query;
  try {
    let query = 'SELECT * FROM pagos';
    const params = [];
    if (estado) {
      query += ' WHERE estado = ?';
      params.push(estado);
    }
    query += ' ORDER BY creado_en DESC';
    const [rows] = await pool.query(query, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Error al listar pagos', detalle: err.message });
  }
});

// Obtener pagos de un pedido
app.get('/pagos/pedido/:pedido_id', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM pagos WHERE pedido_id = ?', [req.params.pedido_id]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'No se encontraron pagos para este pedido' });
    }
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Error al consultar pagos del pedido', detalle: err.message });
  }
});

// Obtener detalle de un pago
app.get('/pagos/:id', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM pagos WHERE id = ?', [req.params.id]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Pago no encontrado' });
    }
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener el pago', detalle: err.message });
  }
});

// Actualizar estado del pago
app.patch('/pagos/:id/estado', async (req, res) => {
  const { estado, codigo_operacion } = req.body;
  if (!ESTADOS_VALIDOS.includes(estado)) {
    return res.status(400).json({ error: `estado debe ser uno de: ${ESTADOS_VALIDOS.join(', ')}` });
  }

  try {
    const [rows] = await pool.query('SELECT * FROM pagos WHERE id = ?', [req.params.id]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Pago no encontrado' });
    }

    const pagoActual = rows[0];
    if (pagoActual.estado === 'reembolsado' && estado === 'confirmado') {
      return res.status(409).json({ error: 'No se puede confirmar un pago ya reembolsado' });
    }

    await pool.query(
      'UPDATE pagos SET estado = ?, codigo_operacion = COALESCE(?, codigo_operacion) WHERE id = ?',
      [estado, codigo_operacion || null, req.params.id]
    );

    const metricasEstado = [
      { nombre: 'CambioEstadoPago', valor: 1, unidad: 'Count', dimensiones: [{ Name: 'Estado', Value: estado }] }
    ];

    if (estado === 'confirmado') {
      metricasEstado.push(
        { nombre: 'PagosConfirmados', valor: 1, unidad: 'Count' },
        { nombre: 'MontoConfirmado', valor: Number(pagoActual.monto), unidad: 'None' }
      );
      fetch(NOTIFICACIONES_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          usuario: String(pagoActual.pedido_id), tipo: 'PAGO',
          mensaje: `Pago #${pagoActual.id} confirmado por S/ ${pagoActual.monto}`
        })
      }).catch(() => {});
    } else if (estado === 'fallido') {
      metricasEstado.push({ nombre: 'PagosFallidos', valor: 1, unidad: 'Count' });
    }

    publicarMetricas('pagos-service', metricasEstado);

    res.json({ id: Number(req.params.id), estado_anterior: pagoActual.estado, estado_nuevo: estado });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar estado', detalle: err.message });
  }
});

// Eliminar pago solo si está pendiente
app.delete('/pagos/:id', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT estado FROM pagos WHERE id = ?', [req.params.id]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Pago no encontrado' });
    }
    if (rows[0].estado !== 'pendiente') {
      return res.status(409).json({ error: 'Solo se pueden eliminar pagos en estado pendiente' });
    }

    await pool.query('DELETE FROM pagos WHERE id = ?', [req.params.id]);
    publicarMetricas('pagos-service', [{ nombre: 'PagosEliminados', valor: 1, unidad: 'Count' }]);
    res.json({ mensaje: 'Pago eliminado correctamente' });
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar el pago', detalle: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Servidor de pagos corriendo en el puerto ${PORT}`);
});
