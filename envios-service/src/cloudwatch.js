const { CloudWatchClient, PutMetricDataCommand } = require('@aws-sdk/client-cloudwatch');

const REGION = process.env.AWS_REGION || 'us-east-1';
const NAMESPACE = process.env.CLOUDWATCH_NAMESPACE || 'AgroCusco';
const ENABLED = process.env.CLOUDWATCH_ENABLED !== 'false' && process.env.NODE_ENV !== 'test';

const client = new CloudWatchClient({ region: REGION });

/**
 * Envía una o varias métricas personalizadas a Amazon CloudWatch
 * sin bloquear ni interrumpir el flujo del microservicio.
 */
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
