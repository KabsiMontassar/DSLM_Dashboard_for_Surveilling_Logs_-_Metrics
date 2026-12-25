const express = require('express');
const winston = require('winston');
const LokiTransport = require('winston-loki');
const promClient = require('prom-client');
const { context, trace, SpanKind, SpanStatusCode } = require('@opentelemetry/api');
const { Resource } = require('@opentelemetry/resources');
const { NodeTracerProvider } = require('@opentelemetry/sdk-trace-node');
const { SimpleSpanProcessor } = require('@opentelemetry/sdk-trace-base');
const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');

// -------------------- OpenTelemetry Setup -------------------- //

// Tracing
const tracerProvider = new NodeTracerProvider({
  resource: new Resource({ 'service.name': 'dslm-sample-app' })
});
const traceExporter = new OTLPTraceExporter({
  url: 'http://tempo:4318/v1/traces'
});
tracerProvider.addSpanProcessor(new SimpleSpanProcessor(traceExporter));
tracerProvider.register();

// Get tracer instance
const tracer = trace.getTracer('dslm-sample-app', '1.0.0');

// -------------------- Logging (Winston + Loki) -------------------- //

// Every log line carries the id of the request it belongs to
const withTrace = winston.format((info) => {
  const span = trace.getActiveSpan();
  if (span) info.trace_id = span.spanContext().traceId;
  return info;
});

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    withTrace(),
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json()
  ),
  transports: [
    new winston.transports.Console(),
    new LokiTransport({
      host: 'http://loki:3100',
      labels: { app: 'dslm-sample-app', job: 'sample-service' },
      json: true,
      format: winston.format.json(),
      replaceTimestamp: true,
      onConnectionError: (err) => console.error('Loki connection error:', err)
    })
  ]
});

// -------------------- Prometheus Metrics -------------------- //

const register = new promClient.Registry();
promClient.collectDefaultMetrics({ register });

const httpRequestsTotal = new promClient.Counter({
  name: 'http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status_code'],
  registers: [register]
});

const requestDuration = new promClient.Histogram({
  name: 'http_request_duration_seconds',
  help: 'Duration of HTTP requests in seconds',
  labelNames: ['method', 'route'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
  registers: [register]
});

const activeConnections = new promClient.Gauge({
  name: 'active_connections',
  help: 'Number of active connections',
  registers: [register]
});

// -------------------- Express Application -------------------- //

const app = express();
const PORT = process.env.PORT || 3001;

// These three come before the tracking: machines call them, not people
app.get('/metrics', async (req, res) => {
  try {
    const metrics = await register.metrics();
    res.set('Content-Type', register.contentType);
    res.end(metrics);
  } catch (ex) {
    res.status(500).end(ex.message);
  }
});

app.get('/api/health', (req, res) => res.json({ status: 'healthy', timestamp: new Date().toISOString() }));

// Alertmanager calls this when an alert starts or ends
app.post('/alerts', express.json(), (req, res) => {
  for (const { status, labels, annotations } of req.body?.alerts ?? []) {
    logger.warn(`Alert ${status}: ${labels?.alertname}`, { summary: annotations?.summary });
  }
  res.sendStatus(204);
});

// One span, one log line and two metrics for each request
app.use((req, res, next) => {
  const start = Date.now();
  activeConnections.inc();

  tracer.startActiveSpan(req.method, { kind: SpanKind.SERVER }, (span) => {
    res.on('close', () => {
      const duration = (Date.now() - start) / 1000;
      const route = req.route?.path || 'unknown'; // Not the path: anyone could create endless metrics
      httpRequestsTotal.inc({ method: req.method, route, status_code: res.statusCode });
      requestDuration.observe({ method: req.method, route }, duration);
      activeConnections.dec();

      span.updateName(`${req.method} ${route}`);
      span.setAttributes({ 'http.request.method': req.method, 'http.route': route, 'http.response.status_code': res.statusCode });
      if (res.statusCode >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
      span.end();

      logger.info('HTTP Request', {
        method: req.method,
        path: req.path,
        status: res.statusCode,
        duration,
        trace_id: span.spanContext().traceId
      });
    });
    next();
  });
});

// Routes
app.get('/', (req, res) => {
  const span = tracer.startSpan('handle_homepage');
  span.setAttribute('page.type', 'homepage');

  logger.info('Homepage accessed', {});

  setTimeout(() => {
    span.setStatus({ code: SpanStatusCode.OK });
    span.end();
    res.json({
      message: 'Welcome to DSLM Sample App!',
      timestamp: new Date().toISOString(),
      version: '1.0.0'
    });
  }, Math.random() * 100);
});

app.get('/api/work', (req, res) => {
  const span = tracer.startSpan('do_work');
  span.setAttribute('work.type', 'computation');
  span.setAttribute('work.complexity', 'medium');

  const workSpan = tracer.startSpan('computation', {}, trace.setSpan(context.active(), span));
  workSpan.setAttribute('operation', 'fibonacci');

  const result = fibonacci(25);

  workSpan.setAttribute('result.size', result.toString().length);
  workSpan.end();

  logger.info('Work completed', {
    operation: 'fibonacci',
    input: 25,
    result: result
  });

  span.end();
  res.json({
    operation: 'fibonacci',
    input: 25,
    result: result,
    timestamp: new Date().toISOString()
  });
});

app.get('/api/error', (req, res) => {
  const span = tracer.startSpan('simulate_error');
  span.setAttribute('error.type', 'simulated');
  span.setAttribute('error.severity', 'medium');

  const error = new Error('Simulated error for testing');
  logger.error('Simulated error occurred', {
    error: error.message,
    stack: error.stack,
    endpoint: '/api/error'
  });

  span.recordException(error);
  span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
  span.end();

  res.status(500).json({
    error: 'Internal Server Error',
    message: 'This is a simulated error for testing purposes',
    timestamp: new Date().toISOString()
  });
});

// Fibonacci function
function fibonacci(n) {
  if (n <= 1) return n;
  return fibonacci(n - 1) + fibonacci(n - 2);
}

// Send the last spans before stopping
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => tracerProvider.shutdown().finally(() => process.exit(0)));
}

// Start server
app.listen(PORT, () => {
  logger.info('DSLM Sample App started', {
    port: PORT,
    environment: process.env.NODE_ENV || 'development',
    version: '1.0.0'
  });

  console.log(`🚀 DSLM Sample App running on port ${PORT}`);
  console.log(`📊 Metrics available at http://localhost:${PORT}/metrics`);
  console.log(`🔍 Health check at http://localhost:${PORT}/api/health`);
  console.log(`🏠 Homepage at http://localhost:${PORT}/`);
});
