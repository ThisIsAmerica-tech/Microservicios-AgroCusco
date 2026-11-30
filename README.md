# Microservicios AgroCusco — Observabilidad con Amazon CloudWatch

**Universidad Continental — Cloud Computing**  
**Integrantes:**
- Albert Levita Zea
- Andrea Hermoza Guevara
- Francys Raul Tejada Taco
- Beder Edison Achiri Sillo
- Wilder Ronald Ccasani Quispe

**Cusco — 2026**

---

## Informe Técnico de Integración en la Nube

**Instrumentación de `pagos-service` y `envios-service` en Node.js/Express con métricas personalizadas, dashboard operativo y flujo colaborativo en GitHub.**

| Resumen Rápido | Detalle |
| :--- | :--- |
| **2 Microservicios** | `pagos-service` y `envios-service` (Node.js + Express) |
| **12 Métricas Custom** | Espacio de nombres `AgroCusco` en Amazon CloudWatch |
| **Dashboard & PR** | `DashboardAgroCusco` en AWS y rama `feature/aws-cloudwatch` |

| Campo | Especificación |
| :--- | :--- |
| **Autor** | Grupo |
| **Proyecto Grupal** | `Microservicios-AgroCusco` (Comercio agrícola local — Cusco, Perú) |
| **Microservicios a Cargo** | `pagos-service` (Puerto 8005) y `envios-service` (Logística por zonas) |
| **Servicio AWS Integrado** | Amazon CloudWatch (Métricas personalizadas y Dashboard operativo) |
| **Entorno Cloud** | AWS Academy Learner Lab — Región `us-east-1` (Cuenta `058264291876`) |
| **Entorno Local** | Ubuntu (WSL), Node.js, Express, `@aws-sdk/client-cloudwatch`, AWS CLI |
| **Repositorio Principal** | https://github.com/ThisIsAmerica-tech/Microservicios-AgroCusco |
| **Fork y Rama de Trabajo** | https://github.com/pachiskt/Microservicios-AgroCusco (`feature/aws-cloudwatch`) |
| **Fecha** | Noviembre de 2026 |

---

## 1. Resumen Ejecutivo y Objetivos

El presente informe documenta el diseño, implementación y validación de la integración de **Amazon CloudWatch** en dos microservicios clave de la plataforma grupal **AgroCusco**: `pagos-service` y `envios-service`. El objetivo principal fue incorporar capacidades reales de observabilidad en la nube a una arquitectura de microservicios ejecutada en entorno local (Ubuntu/WSL), cumpliendo con las restricciones operativas de AWS Academy Learner Lab y las buenas prácticas de colaboración en GitHub.

Mediante el SDK oficial de AWS para JavaScript (`@aws-sdk/client-cloudwatch`), se creó un módulo desacoplado y resiliente (`src/cloudwatch.js`) capaz de publicar métricas de negocio en tiempo real hacia el espacio de nombres personalizado `AgroCusco`. Sobre estas métricas se aprovisionó automáticamente el panel `DashboardAgroCusco` vía AWS CLI, permitiendo monitorear pagos confirmados, montos procesados, métodos de pago más utilizados y volumen de envíos por distrito en Cusco.

### Alcance y Criterios de Calidad Alcanzados
- **Observabilidad no intrusiva:** La publicación de métricas se ejecuta de forma asíncrona con manejo de excepciones, evitando interrupciones ante vencimiento de credenciales temporales o ejecuciones de pruebas automatizadas.
- **Seguridad de credenciales:** Cero claves de acceso en el código fuente; el SDK lee automáticamente las credenciales temporales locales en `~/.aws/credentials`.
- **Colaboración segura en GitHub:** Desarrollo aislado en la rama `feature/aws-cloudwatch` publicada mediante Fork y lista para integración vía Pull Request hacia la rama `main`.

---

## 2. Arquitectura de los Microservicios Instrumentados

Ambos microservicios están desarrollados en Node.js con Express bajo el sistema de módulos CommonJS, encapsulados con su respectivo `Dockerfile` y diseñados para interactuar dentro del ecosistema distribuido de AgroCusco junto a `pedidos-service` y `notificaciones-service`.

### 2.1 Microservicio de Pagos (`pagos-service`)

Separa la lógica financiera del ciclo de vida del pedido. Se ejecuta en el puerto `8005` y persiste la información transaccional en una base de datos MySQL (`agrocusco_pagos`) a través de un pool de conexiones (`mysql2/promise`). Valida montos positivos, restringe los medios de pago a `yape`, `plin`, `tarjeta` y `contra_entrega`, y controla los estados `pendiente`, `confirmado`, `fallido` y `reembolsado`.

- **Reglas de integridad:** Impide confirmar pagos que ya se encuentren en estado `reembolsado` (HTTP 409) y solo permite eliminar registros en estado `pendiente`.
- **Integración entre servicios:** Al confirmarse un pago, dispara una notificación asíncrona hacia `notificaciones-service` informando el monto confirmado del pedido.

| Endpoint | Responsabilidad Funcional | Instrumentación CloudWatch |
| :--- | :--- | :--- |
| `GET /health` | Verificación de estado del servicio y puerto activo. | No |
| `POST /pagos` | Registra un pago pendiente validando `pedido_id`, `monto > 0` y método. | Sí (`PagosRegistrados`, `MontoRegistrado`) |
| `GET /pagos` | Lista pagos ordenados por fecha, con filtro opcional `?estado=`. | No |
| `GET /pagos/pedido/:pedido_id` | Obtiene todos los pagos asociados a un pedido específico. | No |
| `GET /pagos/:id` | Consulta el detalle individual de un pago. | No |
| `PATCH /pagos/:id/estado` | Actualiza estado, valida reglas y notifica al confirmar. | Sí (`CambioEstadoPago`, `PagosConfirmados`, `MontoConfirmado`, `PagosFallidos`) |
| `DELETE /pagos/:id` | Elimina un pago únicamente si permanece en estado `pendiente`. | Sí (`PagosEliminados`) |

### 2.2 Microservicio de Envíos y Logística (`envios-service`)

Gestiona el despacho y seguimiento de los productos agrícolas desde el productor hasta el comprador en la provincia de Cusco. Utiliza almacenamiento en memoria para agilidad en pruebas y se comunica mediante `src/clientes.js` con `pedidos-service` (para validar la existencia del pedido y replicar estados), `pagos-service` (para exigir pago confirmado previo al despacho) y `notificaciones-service` (para avisar cada cambio de estado al comprador).

- **Máquina de estados:** Sigue transiciones estrictas: `preparando` → `en_camino` → `entregado`. Solo permite cancelar envíos antes del despacho (en estado `preparando`), conservándolos en el historial.
- **Validaciones operativas:** Exige asignar un repartidor antes de pasar a `en_camino` y normaliza nombres de distritos eliminando tildes y mayúsculas.

| Endpoint | Responsabilidad Funcional | Instrumentación CloudWatch |
| :--- | :--- | :--- |
| `GET /health` | Verificación de salud del microservicio de envíos. | No |
| `GET /envios/zonas` | Devuelve el tarifario vigente por zona de cobertura en Cusco. | No |
| `POST /envios` | Crea el envío validando zona, existencia del pedido y pago confirmado. | Sí (`EnviosCreados`, `CostoEnvio`) |
| `GET /envios` | Lista todos los envíos con filtro opcional por estado. | No |
| `GET /envios/pedido/:pedido_id` | Consulta los envíos vinculados a un pedido. | No |
| `GET /envios/:id` | Obtiene el detalle e historial de un envío puntual. | No |
| `PATCH /envios/:id/estado` | Transiciona estado, asigna repartidor, actualiza pedido y notifica. | Sí (`CambioEstadoEnvio`, `EnviosEntregados`) |
| `DELETE /envios/:id` | Cancela un envío en estado `preparando` y notifica al comprador. | Sí (`EnviosCancelados`) |

#### Tarifario de Zonas (Provincia de Cusco)

| Zona / Distrito | Costo | Zona / Distrito | Costo |
| :--- | :--- | :--- | :--- |
| **Cusco** | S/ 5.00 | **San Jerónimo** | S/ 8.00 |
| **Wanchaq** | S/ 6.00 | **Poroy** | S/ 10.00 |
| **Santiago** | S/ 6.00 | **Saylla** | S/ 10.00 |
| **San Sebastián** | S/ 7.00 | **Ccorca** | S/ 15.00 |

---

## 3. Integración Técnica con Amazon CloudWatch

### 3.1 Módulo Compartido de Métricas (`src/cloudwatch.js`)

Para evitar duplicación de lógica y mantener una arquitectura limpia, se instaló el paquete `@aws-sdk/client-cloudwatch` en ambos microservicios y se incorporó el módulo `src/cloudwatch.js` en cada uno. Este módulo encapsula el cliente `CloudWatchClient` y el comando `PutMetricDataCommand`, adjuntando automáticamente la dimensión `Servicio` a cada métrica publicada.

Se incluyeron dos salvaguardas clave:
1. El envío se deshabilita automáticamente cuando `NODE_ENV === 'test'` o `CLOUDWATCH_ENABLED === 'false'`, garantizando que las pruebas unitarias de `envios-service` sigan pasando sin conexión a AWS.
2. Cualquier error de red o expiración del token temporal se registra únicamente como advertencia en consola sin afectar el código HTTP devuelto al cliente.

```javascript
const { CloudWatchClient, PutMetricDataCommand } = require('@aws-sdk/client-cloudwatch');

const REGION = process.env.AWS_REGION || 'us-east-1';
const NAMESPACE = process.env.CLOUDWATCH_NAMESPACE || 'AgroCusco';
const ENABLED = process.env.CLOUDWATCH_ENABLED !== 'false' && process.env.NODE_ENV !== 'test';

const client = new CloudWatchClient({ region: REGION });

async function publicarMetricas(servicio, metricas) {
  if (!ENABLED) return;
  const metricData = metricas.map((m) => ({
    MetricName: m.nombre,
    Value: m.valor,
    Unit: m.unidad || 'Count',
    Timestamp: new Date(),
    Dimensions: [
      { Name: 'Servicio', Value: servicio },
      ...(m.dimensiones || []),
    ],
  }));

  try {
    await client.send(new PutMetricDataCommand({
      Namespace: NAMESPACE,
      MetricData: metricData,
    }));
  } catch (err) {
    console.warn(`[CloudWatch][${servicio}] No se pudo enviar métrica:`, err.message);
  }
}

module.exports = { publicarMetricas };
```

### 3.2 Catálogo de Métricas Personalizadas (`Namespace: AgroCusco`)

Todas las métricas se agrupan bajo el espacio de nombres personalizado `AgroCusco` en la región `us-east-1`, permitiendo filtrar tanto a nivel global de servicio como desagregado por método de pago, estado o distrito de entrega:

| Microservicio | Métrica | Unidad | Dimensiones | Propósito de Negocio |
| :--- | :--- | :--- | :--- | :--- |
| `pagos-service` | `PagosRegistrados` | `Count` | `Servicio`, `Metodo` | Contabiliza cada nuevo pago según medio (`yape`, `plin`, `tarjeta`, `contra_entrega`). |
| `pagos-service` | `MontoRegistrado` | `None` | `Servicio`, `Metodo` | Registra el monto en soles de cada pago creado. |
| `pagos-service` | `CambioEstadoPago` | `Count` | `Servicio`, `Estado` | Audita transiciones hacia `confirmado`, `fallido` o `reembolsado`. |
| `pagos-service` | `PagosConfirmados` | `Count` | `Servicio` | KPI principal de pagos aprobados con éxito. |
| `pagos-service` | `MontoConfirmado` | `None` | `Servicio` | Suma los ingresos efectivamente confirmados en soles (S/). |
| `pagos-service` | `PagosFallidos` | `Count` | `Servicio` | Permite detectar picos de rechazos o incidencias en cobros. |
| `pagos-service` | `PagosEliminados` | `Count` | `Servicio` | Registra anulaciones de pagos en estado `pendiente`. |
| `envios-service` | `EnviosCreados` | `Count` | `Servicio`, `Zona` | Mide la demanda logística por distrito de Cusco. |
| `envios-service` | `CostoEnvio` | `None` | `Servicio`, `Zona` | Registra el ingreso por tarifa de despacho según zona. |
| `envios-service` | `CambioEstadoEnvio` | `Count` | `Servicio`, `Estado` | Monitorea avances a `en_camino` y `entregado`. |
| `envios-service` | `EnviosEntregados` | `Count` | `Servicio` | KPI operativo de entregas completadas al comprador. |
| `envios-service` | `EnviosCancelados` | `Count` | `Servicio`, `Zona` | Identifica zonas con mayor tasa de cancelaciones previas al despacho. |

### 3.3 Aprovisionamiento del Panel Operativo (`DashboardAgroCusco`)

El panel `DashboardAgroCusco` se creó directamente mediante AWS CLI (`aws cloudwatch put-dashboard`) en la región `us-east-1`, estructurado en tres widgets con agregación `Sum` y periodo de 5 minutos (300 segundos):

| Título del Widget | Tipo Visual | Métricas Incluidas | Valor Analítico |
| :--- | :--- | :--- | :--- |
| **Resumen Operativo - AgroCusco** | Indicador numérico (`singleValue`) | `PagosConfirmados`, `MontoConfirmado` (S/) y `EnviosEntregados`. | Vista ejecutiva inmediata del volumen procesado. |
| **Pagos Registrados por Método** | Gráfico de barras (`bar`) | `PagosRegistrados` filtrado por Yape, Plin y Tarjeta. | Comparativa de preferencia de medios de pago. |
| **Envíos Creados por Zona en Cusco** | Gráfico de barras (`bar`) | `EnviosCreados` filtrado por Cusco, Wanchaq y San Jerónimo. | Identificación de zonas con mayor demanda logística. |

---

## 4. Flujo de Colaboración en GitHub (Fork & Pull Request)

Dado que el repositorio principal (`ThisIsAmerica-tech/Microservicios-AgroCusco`) pertenece a otro integrante del equipo, se aplicó un flujo de control de versiones orientado a proteger la rama `main` y facilitar la revisión de código:

1. **Aislamiento por rama:** Se clonó el repositorio en Ubuntu/WSL y se creó la rama dedicada `feature/aws-cloudwatch` para aislar todos los cambios de observabilidad.
2. **Commit estructurado:** Se instalaron las dependencias del SDK de AWS, se crearon los archivos `src/cloudwatch.js` y se instrumentaron `pagos-service/src/server.js` y `envios-service/src/app.js`, generando un commit atómico con 8 archivos modificados/creados.
3. **Resolución con Fork y PAT:** Al intentar realizar `git push` directo al repositorio principal sin permisos de escritura directos, se creó un Fork personal en `https://github.com/pachiskt/Microservicios-AgroCusco`, se registró el remoto `fork` y se autenticó mediante un Personal Access Token (PAT) clásico con alcance `repo`.
4. **Propuesta de integración (PR):** Con la rama publicada en el fork, quedó habilitado el enlace directo de Pull Request hacia `ThisIsAmerica-tech/Microservicios-AgroCusco` (`main`) para revisión y fusión (`Merge`) por parte del propietario del repositorio.

---

## 5. Evidencias de Implementación y Despliegue

Las siguientes capturas documentan el proceso completo desde la estructura del microservicio `envios-service` hasta la ejecución de pruebas, despliegue en contenedores Docker y publicación del Pull Request en GitHub.

![Estructura del microservicio envios-service](docs/img/estructura-envios.png)
*Figura 1. Estructura de directorios y archivos fuente del microservicio `envios-service` (`estructura-envios.png`).*

---

![Ejecución de pruebas unitarias](docs/img/npm-test-envios.png)
*Figura 2. Ejecución y validación exitosa de las pruebas automatizadas mediante `npm test` (`npm-test-envios.png`).*

---

![Construcción de imagen Docker](docs/img/docker-build-envios.png)
*Figura 3. Construcción de la imagen del contenedor Docker para `envios-service` (`docker-build-envios.png`).*

---

![Contenedor activo en Docker Desktop](docs/img/docker-desktop-envios.png)
*Figura 4. Verificación del contenedor en ejecución dentro de Docker Desktop (`docker-desktop-envios.png`).*

---

![Pull Request en GitHub](docs/img/pr-envios.png)
*Figura 5. Creación y publicación del Pull Request hacia el repositorio principal en GitHub (`pr-envios.png`).*

---

## 6. Restricciones del Entorno AWS Learner Lab y Conclusiones

### 6.1 Consideraciones de AWS Academy Learner Lab
- **Credenciales temporales de sesión:** Las credenciales de AWS CLI y del SDK (`aws_access_key_id`, `aws_secret_access_key` y `aws_session_token`) expiran al finalizar cada sesión del laboratorio, por lo que deben renovarse en `~/.aws/credentials` antes de ejecutar pruebas en vivo.
- **Políticas IAM y región autorizada:** El entorno restringe la creación o modificación de políticas IAM (como `iam:AttachRolePolicy`) y limita la operación a regiones autorizadas como `us-east-1`. Sin embargo, los permisos base asignados a la sesión permiten publicar métricas personalizadas (`cloudwatch:PutMetricData`) y crear dashboards (`cloudwatch:PutDashboard`) sin necesidad de alterar IAM.
- **Gestión de créditos:** El presupuesto del laboratorio es acotado, por lo que al concluir las pruebas y capturas se recomienda finalizar el entorno mediante *End Lab* para conservar los créditos disponibles.

### 6.2 Conclusiones
La integración de Amazon CloudWatch en `pagos-service` y `envios-service` demostró que es completamente viable dotar de observabilidad en la nube a una arquitectura de microservicios ejecutada en entorno local, obteniendo visibilidad en tiempo real sobre indicadores críticos de negocio (medios de pago, montos confirmados, entregas completadas y cobertura por zonas de Cusco) con un impacto mínimo en el código fuente.

El diseño desacoplado de `src/cloudwatch.js` asegura que el resto del equipo pueda ejecutar y probar el repositorio sin depender de una sesión activa de AWS, mientras que el flujo basado en Fork y Pull Request garantiza una integración ordenada y segura hacia el proyecto grupal. Como mejora futura, esta misma base permite extender la observabilidad hacia Amazon CloudWatch Logs (centralización de trazas de error) y CloudWatch Alarms (alertas automáticas ante picos de `PagosFallidos` o `EnviosCancelados`).