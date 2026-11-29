const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const clientes = require('../src/clientes');

let server;
let base;
let notificaciones;
let estadosPedido;
let pedidosExistentes;
let pagosConfirmados;

before(() => {
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

beforeEach(() => {
  app.reiniciar();
  notificaciones = [];
  estadosPedido = [];
  pedidosExistentes = { 1: { id: 1, comprador_id: 7 }, 2: { id: 2, comprador_id: 8 } };
  pagosConfirmados = new Set([1]);

  clientes.obtenerPedido = async (id) => pedidosExistentes[id] || null;
  clientes.pagoConfirmado = async (id) => pagosConfirmados.has(id);
  clientes.actualizarEstadoPedido = async (id, estado) => { estadosPedido.push([id, estado]); };
  clientes.notificar = async (usuario, mensaje) => { notificaciones.push([usuario, mensaje]); };
});

async function enviar(metodo, ruta, body) {
  const r = await fetch(base + ruta, {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}

const crear = (extra = {}) => enviar('POST', '/envios', {
  pedido_id: 1, direccion: 'Av. La Cultura 123', zona: 'Wánchaq', ...extra,
});

test('health responde OK', async () => {
  const r = await enviar('GET', '/health');
  assert.equal(r.status, 200);
  assert.equal(r.body.service, 'envios-service');
});

test('crear envío con pago confirmado: 201, costo por zona y notifica', async () => {
  const r = await crear();
  assert.equal(r.status, 201);
  assert.equal(r.body.estado, 'preparando');
  assert.equal(r.body.zona, 'wanchaq');
  assert.equal(r.body.costo_envio, 6);
  assert.equal(r.body.comprador_id, 7);
  assert.equal(notificaciones.length, 1);
  assert.equal(notificaciones[0][0], 7);
});

test('datos inválidos: 400', async () => {
  const r = await enviar('POST', '/envios', { pedido_id: 'uno', direccion: '', zona: 'cusco' });
  assert.equal(r.status, 400);
});

test('zona fuera de cobertura: 400', async () => {
  const r = await crear({ zona: 'Lima' });
  assert.equal(r.status, 400);
});

test('pedido inexistente: 404', async () => {
  const r = await crear({ pedido_id: 99 });
  assert.equal(r.status, 404);
});

test('pago no confirmado: 400 y no se crea', async () => {
  const r = await crear({ pedido_id: 2 });
  assert.equal(r.status, 400);
  const lista = await enviar('GET', '/envios');
  assert.deepEqual(lista.body, []);
});

test('pedido con envío activo: 409', async () => {
  await crear();
  const r = await crear();
  assert.equal(r.status, 409);
});

test('servicio de pedidos caído: 503', async () => {
  clientes.obtenerPedido = async () => { throw new Error('timeout'); };
  const r = await crear();
  assert.equal(r.status, 503);
});

test('consultar por id y por pedido', async () => {
  await crear();
  const porId = await enviar('GET', '/envios/1');
  assert.equal(porId.status, 200);
  const porPedido = await enviar('GET', '/envios/pedido/1');
  assert.equal(porPedido.body.length, 1);
  assert.equal((await enviar('GET', '/envios/50')).status, 404);
  assert.equal((await enviar('GET', '/envios/pedido/50')).status, 404);
});

test('despachar sin repartidor: 400', async () => {
  await crear();
  const r = await enviar('PATCH', '/envios/1/estado', { estado: 'en_camino' });
  assert.equal(r.status, 400);
});

test('flujo completo preparando -> en_camino -> entregado', async () => {
  await crear();
  const r1 = await enviar('PATCH', '/envios/1/estado', { estado: 'en_camino', repartidor: 'Juan Quispe' });
  assert.equal(r1.status, 200);
  assert.equal(r1.body.repartidor, 'Juan Quispe');
  const r2 = await enviar('PATCH', '/envios/1/estado', { estado: 'entregado' });
  assert.equal(r2.status, 200);
  assert.equal(r2.body.historial.length, 3);
  assert.deepEqual(estadosPedido, [[1, 'En camino'], [1, 'Entregado']]);
  assert.equal(notificaciones.length, 3);
});

test('transición inválida: 400', async () => {
  await crear();
  const r = await enviar('PATCH', '/envios/1/estado', { estado: 'entregado' });
  assert.equal(r.status, 400);
});

test('cancelar en preparando: 200 y permite crear otro', async () => {
  await crear();
  const r = await enviar('DELETE', '/envios/1');
  assert.equal(r.status, 200);
  assert.equal(r.body.estado, 'cancelado');
  assert.equal((await crear()).status, 201);
});

test('cancelar después del despacho: 400', async () => {
  await crear({ repartidor: 'Ana Huamán' });
  await enviar('PATCH', '/envios/1/estado', { estado: 'en_camino' });
  const r = await enviar('DELETE', '/envios/1');
  assert.equal(r.status, 400);
});
