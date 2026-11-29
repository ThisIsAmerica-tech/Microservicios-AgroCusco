# envios-service

Gestiona el despacho y seguimiento de los pedidos de AgroCusco Directo, desde el agricultor hasta el comprador: dirección de entrega, costo de envío por zona de Cusco, repartidor asignado y estado del envío.

**Tecnología:** Node.js / Express · **Puerto local:** 8006 · **Puerto en el contenedor:** 8000

## Estados

```
preparando ──► en_camino ──► entregado
    │
    └──► cancelado   (solo con DELETE, antes del despacho)
```

Para pasar a `en_camino` el envío debe tener un repartidor asignado.

## Endpoints

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/health` | Estado del servicio |
| GET | `/envios/zonas` | Zonas cubiertas y su costo de envío |
| POST | `/envios` | Crea un envío (requiere pago confirmado) |
| GET | `/envios?estado=` | Lista envíos, con filtro opcional por estado |
| GET | `/envios/:id` | Obtiene un envío |
| GET | `/envios/pedido/:pedido_id` | Envíos de un pedido |
| PATCH | `/envios/:id/estado` | Cambia el estado (`{ "estado": "en_camino", "repartidor": "Juan Quispe" }`) |
| DELETE | `/envios/:id` | Cancela un envío que aún está en `preparando` |

### Ejemplo: crear un envío

```json
POST /envios
{
  "pedido_id": 1,
  "direccion": "Av. La Cultura 123",
  "zona": "Wánchaq",
  "repartidor": "Juan Quispe"
}
```

Respuestas: `201` creado · `400` datos inválidos, zona no cubierta o pago no confirmado · `404` pedido no existe · `409` el pedido ya tiene un envío activo · `503` pedidos o pagos no responden.

### Zonas y costos (S/)

| Zona | Costo |
|---|---|
| Cusco (Centro) | 5 |
| Wánchaq | 6 |
| Santiago | 6 |
| San Sebastián | 7 |
| San Jerónimo | 8 |
| Poroy | 10 |
| Saylla | 10 |
| Ccorca | 15 |

Se aceptan con o sin tildes y en mayúsculas o minúsculas.

## Integración con otros servicios

- **pedidos-service:** al crear el envío se verifica que el pedido exista y se obtiene el `comprador_id`. Cuando el envío pasa a `en_camino` o `entregado`, se actualiza el estado del pedido a `En camino` / `Entregado`.
- **pagos-service:** solo se crea el envío si `GET /pagos/pedido/:pedido_id` devuelve un pago con estado `confirmado`.
- **notificaciones-service:** se avisa al comprador en cada cambio (`POST /notificaciones` con `tipo: "ENVIO"`). Si notificaciones falla, el envío no se detiene.

## Ejecutar

```bash
cp .env.example .env
npm install
npm start          # http://localhost:8006
npm test           # pruebas con node --test
```

Con Docker:

```bash
docker build -t envios-service .
docker run -p 8006:8000 \
  -e PEDIDOS_URL=http://host.docker.internal:8003 \
  -e PAGOS_URL=http://host.docker.internal:8005 \
  -e NOTIFICACIONES_URL=http://host.docker.internal:8004 \
  envios-service
```

Los datos se guardan en memoria, como en pedidos-service: se pierden al reiniciar el contenedor.
