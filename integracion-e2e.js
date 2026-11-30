const { spawn } = require('child_process');
const path = require('path');
const mockPath = path.resolve('mock-mysql.js');
const baseEnv = { ...process.env, USUARIOS_URL: 'http://localhost:8001', PRODUCTOS_URL: 'http://localhost:8002', PEDIDOS_URL: 'http://localhost:8003', NOTIFICACIONES_URL: 'http://localhost:8004', PAGOS_URL: 'http://localhost:8005', ENVIOS_URL: 'http://localhost:8006' };
const procs = [
  spawn('node', ['-r', mockPath, 'usuarios-service/src/server.js'], { env: { ...baseEnv, PORT: '8001' } }),
  spawn('node', ['-r', mockPath, 'productos-service/src/server.js'], { env: { ...baseEnv, PORT: '8002' } }),
  spawn('node', ['-r', mockPath, 'pedidos-service/src/server.js'], { env: { ...baseEnv, PORT: '8003' } }),
  spawn('python', ['-m', 'uvicorn', 'app.main:app', '--host', '0.0.0.0', '--port', '8004'], { cwd: 'notificaciones-service', env: baseEnv, stdio: ['ignore', 'pipe', 'inherit'] }),
  spawn('node', ['-r', mockPath, 'pagos-service/src/server.js'], { env: { ...baseEnv, PORT: '8005' } }),
  spawn('node', ['-r', mockPath, 'envios-service/src/server.js'], { env: { ...baseEnv, PORT: '8006' } })
];
process.on('exit', () => procs.forEach(p => p.kill()));
(async () => {
  await new Promise(r => setTimeout(r, 7000));
  
  for (const [n, u] of [['usuarios','8001'],['productos','8002'],['pedidos','8003'],['Notificaciones','8004'],['pagos','8005'],['envios','8006']]) {
    const res = await fetch(`http://localhost:${u}/health`);
    console.log(`[HEALTH] ${n} (${u}):`, res.status, await res.text());
  }
  const uRes = await fetch('http://localhost:8001/usuarios', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ nombre: 'Juan Quispe', email: 'juan@agrocusco.pe', clave: 'Cusco2026', rol: 'comprador', zona: 'Cusco' }) });
  const usr = await uRes.json(); console.log('[1] Usuario creado:', uRes.status, usr);
  const pRes = await fetch('http://localhost:8002/productos', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ nombre: 'Papa Nativa Huayro', categoria: 'Tuberculos', precio: 4.5, stock: 50, zona: 'Chinchero' }) });
  console.log('[2] Producto creado:', pRes.status, await pRes.json());
  const pedRes = await fetch('http://localhost:8003/pedidos', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ comprador_id: usr.id || 1, items: [{ producto_id: 1, cantidad: 5 }] }) });
  const ped = await pedRes.json(); console.log('[3] Pedido creado:', pedRes.status, ped);
  const pagRes = await fetch('http://localhost:8005/pagos', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ pedido_id: ped.id || 1, monto: 22.5, metodo: 'yape' }) });
  const pag = await pagRes.json(); console.log('[4] Pago registrado:', pagRes.status, pag);
  const confRes = await fetch(`http://localhost:8005/pagos/${pag.id || 1}/estado`, { method: 'PATCH', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ estado: 'confirmado', codigo_operacion: 'OP-998877' }) });
  console.log('[5] Pago confirmado:', confRes.status, await confRes.json());
  const envRes = await fetch('http://localhost:8006/envios', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ pedido_id: ped.id || 1, direccion: 'Av. El Sol 450, Cusco', zona: 'Cusco', repartidor: 'Carlos Mamani' }) });
  console.log('[6] Envio creado:', envRes.status, await envRes.json());
  const stRes = await fetch(`http://localhost:8002/productos/1`);
  console.log('[7] Stock actualizado (esperado 45):', await stRes.json());
  const notRes = await fetch('http://localhost:8004/notificaciones/1');
  console.log('[8] Notificaciones registradas:', await notRes.json());
  process.exit(0);
})();