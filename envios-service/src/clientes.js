// Clientes HTTP hacia los otros microservicios.
// Se exporta un solo objeto para que las pruebas puedan reemplazar cada función.

const PEDIDOS_URL = process.env.PEDIDOS_URL || 'http://pedidos:8000';
const PAGOS_URL = process.env.PAGOS_URL || 'http://pagos:8000';
const NOTIFICACIONES_URL = process.env.NOTIFICACIONES_URL || 'http://notificaciones:8000';
const TIMEOUT_MS = 5000;

const clientes = {
  // Devuelve el pedido ({ id, comprador_id, estado, ... }) o null si no existe.
  async obtenerPedido(id) {
    const r = await fetch(`${PEDIDOS_URL}/pedidos/${id}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`pedidos-service respondió ${r.status}`);
    return r.json();
  },

  // Devuelve true si el pedido tiene al menos un pago con estado "confirmado".
  async pagoConfirmado(pedido_id) {
    const r = await fetch(`${PAGOS_URL}/pagos/pedido/${pedido_id}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (r.status === 404) return false;
    if (!r.ok) throw new Error(`pagos-service respondió ${r.status}`);
    const data = await r.json();
    const pagos = Array.isArray(data) ? data : [data];
    return pagos.some((p) => p && String(p.estado).toLowerCase() === 'confirmado');
  },

  // Sincroniza el estado del pedido ("En camino" / "Entregado").
  // No lanza error: si falla, el envío sigue su curso.
  async actualizarEstadoPedido(pedido_id, estado) {
    try {
      const r = await fetch(`${PEDIDOS_URL}/pedidos/${pedido_id}/estado`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ estado }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!r.ok) console.warn(`No se pudo actualizar el pedido ${pedido_id}: ${r.status}`);
    } catch (e) {
      console.warn(`No se pudo actualizar el pedido ${pedido_id}: ${e.message}`);
    }
  },

  // Envía una notificación al comprador. Nunca lanza error.
  async notificar(usuario, mensaje) {
    try {
      const r = await fetch(`${NOTIFICACIONES_URL}/notificaciones`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario: String(usuario), mensaje, tipo: 'ENVIO' }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!r.ok) console.warn(`notificaciones-service respondió ${r.status}`);
    } catch (e) {
      console.warn(`No se pudo notificar: ${e.message}`);
    }
  },
};

module.exports = clientes;
