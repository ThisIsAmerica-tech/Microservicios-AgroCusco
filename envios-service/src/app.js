const express = require('express');
const clientes = require('./clientes');
const { publicarMetricas } = require('./cloudwatch');

const app = express();
app.use(express.json());

// Almacenamiento en memoria (se pierde al reiniciar el contenedor).
let envios = [];
let siguienteId = 1;
app.reiniciar = () => { envios = []; siguienteId = 1; };

// Costo de envío por zona de Cusco (en soles).
const ZONAS = {
  'cusco': 5,
  'wanchaq': 6,
  'santiago': 6,
  'san sebastian': 7,
  'san jeronimo': 8,
  'poroy': 10,
  'saylla': 10,
  'ccorca': 15,
};

// Flujo de estados del envío.
const TRANSICIONES = {
  'preparando': ['en_camino'],
  'en_camino': ['entregado'],
};

// Estado que se replica en pedidos-service.
const ESTADO_PEDIDO = {
  'en_camino': 'En camino',
  'entregado': 'Entregado',
};

const MENSAJES = {
  'preparando': 'se está preparando',
  'en_camino': 'va en camino',
  'entregado': 'fue entregado',
  'cancelado': 'fue cancelado',
};

const entero = (n) => Number.isInteger(n);
const texto = (s) => typeof s === 'string' && s.trim().length > 0;
const normalizarZona = (z) =>
  z.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const buscar = (id) => envios.find((e) => e.id === Number(id));

async function avisar(envio) {
  await clientes.notificar(
    envio.comprador_id,
    `Tu pedido #${envio.pedido_id} ${MENSAJES[envio.estado]}.`
  );
}

app.get('/health', (req, res) => {
  res.json({ status: 'OK', service: 'envios-service' });
});

app.get('/envios/zonas', (req, res) => {
  res.json(Object.entries(ZONAS).map(([zona, costo]) => ({ zona, costo })));
});

// Crear un envío (solo si el pedido existe y su pago está confirmado).
app.post('/envios', async (req, res) => {
  const { pedido_id, direccion, zona, repartidor } = req.body || {};

  if (!entero(pedido_id) || !texto(direccion) || !texto(zona)
      || (repartidor !== undefined && !texto(repartidor))) {
    return res.status(400).json({
      error: 'Se requiere pedido_id (entero), direccion y zona (texto); repartidor es opcional',
    });
  }

  const zonaNorm = normalizarZona(zona);
  if (!(zonaNorm in ZONAS)) {
    return res.status(400).json({ error: `Zona no cubierta: ${zona}` });
  }

  if (envios.some((e) => e.pedido_id === pedido_id && e.estado !== 'cancelado')) {
    return res.status(409).json({ error: `El pedido ${pedido_id} ya tiene un envío activo` });
  }

  let pedido;
  try {
    pedido = await clientes.obtenerPedido(pedido_id);
    if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });
    if (!(await clientes.pagoConfirmado(pedido_id))) {
      return res.status(400).json({ error: 'El pago del pedido aún no está confirmado' });
    }
  } catch (e) {
    return res.status(503).json({ error: `Servicio no disponible: ${e.message}` });
  }

  const ahora = new Date().toISOString();
  const envio = {
    id: siguienteId++,
    pedido_id,
    comprador_id: pedido.comprador_id,
    direccion: direccion.trim(),
    zona: zonaNorm,
    costo_envio: ZONAS[zonaNorm],
    repartidor: repartidor ? repartidor.trim() : null,
    estado: 'preparando',
    historial: [{ estado: 'preparando', fecha: ahora }],
    creado_en: ahora,
  };
  envios.push(envio);

  publicarMetricas('envios-service', [
    { nombre: 'EnviosCreados', valor: 1, unidad: 'Count', dimensiones: [{ Name: 'Zona', Value: zonaNorm }] },
    { nombre: 'CostoEnvio', valor: envio.costo_envio, unidad: 'None', dimensiones: [{ Name: 'Zona', Value: zonaNorm }] }
  ]);

  await avisar(envio);
  res.status(201).json(envio);
});

app.get('/envios', (req, res) => {
  const { estado } = req.query;
  res.json(estado ? envios.filter((e) => e.estado === estado) : envios);
});

app.get('/envios/pedido/:pedido_id', (req, res) => {
  const lista = envios.filter((e) => e.pedido_id === Number(req.params.pedido_id));
  if (lista.length === 0) {
    return res.status(404).json({ error: 'El pedido no tiene envíos' });
  }
  res.json(lista);
});

app.get('/envios/:id', (req, res) => {
  const envio = buscar(req.params.id);
  if (!envio) return res.status(404).json({ error: 'Envío no encontrado' });
  res.json(envio);
});

// Cambiar estado: preparando -> en_camino -> entregado.
app.patch('/envios/:id/estado', async (req, res) => {
  const envio = buscar(req.params.id);
  if (!envio) return res.status(404).json({ error: 'Envío no encontrado' });

  const { estado: nuevo, repartidor } = req.body || {};
  if (repartidor !== undefined && !texto(repartidor)) {
    return res.status(400).json({ error: 'repartidor debe ser texto' });
  }
  if (!(TRANSICIONES[envio.estado] || []).includes(nuevo)) {
    return res.status(400).json({ error: `No se puede pasar de ${envio.estado} a ${nuevo}` });
  }

  const asignado = repartidor ? repartidor.trim() : envio.repartidor;
  if (nuevo === 'en_camino' && !asignado) {
    return res.status(400).json({ error: 'Asigna un repartidor antes de despachar' });
  }

  envio.repartidor = asignado;
  envio.estado = nuevo;
  envio.historial.push({ estado: nuevo, fecha: new Date().toISOString() });

  const metricasEstado = [
    { nombre: 'CambioEstadoEnvio', valor: 1, unidad: 'Count', dimensiones: [{ Name: 'Estado', Value: nuevo }] }
  ];
  if (nuevo === 'entregado') {
    metricasEstado.push({ nombre: 'EnviosEntregados', valor: 1, unidad: 'Count' });
  }
  publicarMetricas('envios-service', metricasEstado);

  await clientes.actualizarEstadoPedido(envio.pedido_id, ESTADO_PEDIDO[nuevo]);
  await avisar(envio);
  res.json(envio);
});

// Cancelar un envío (solo antes del despacho). Se conserva en el historial.
app.delete('/envios/:id', async (req, res) => {
  const envio = buscar(req.params.id);
  if (!envio) return res.status(404).json({ error: 'Envío no encontrado' });
  if (envio.estado !== 'preparando') {
    return res.status(400).json({
      error: `Solo se puede cancelar un envío en preparando (estado actual: ${envio.estado})`,
    });
  }

  envio.estado = 'cancelado';
  envio.historial.push({ estado: 'cancelado', fecha: new Date().toISOString() });

  publicarMetricas('envios-service', [
    { nombre: 'EnviosCancelados', valor: 1, unidad: 'Count', dimensiones: [{ Name: 'Zona', Value: envio.zona }] }
  ]);

  await avisar(envio);
  res.json(envio);
});

module.exports = app;
