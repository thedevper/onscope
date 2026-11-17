# Observability: logs, metrics, traces, health checks

Instrument so that an on-call person who has never seen the service can tell, from the outside, whether users are hurt and where. [R-obs-1]

## The service emits
- **Logs:** structured (JSON), one event per line, to stdout. Each line has a timestamp in UTC, level, service, version, and the trace and span id of the request. No secrets or personal data; sample noisy debug logs, never errors. [R-container-6] [R-obs-9] [R-access-5]
- **Metrics:** the four golden signals per user-facing endpoint: latency (a histogram, not an average), traffic, errors, saturation (CPU, memory, queue depth, connection pool). Keep label cardinality bounded: route templates (`/carts/{id}`), never raw ids or emails. [R-obs-1] [R-obs-2] [R-obs-3]
- **Traces:** OpenTelemetry SDK and the OTLP exporter, context propagated across every call (W3C `traceparent`). Use the stable semantic conventions (stable since v1.23.1): `http.request.method`, `http.response.status_code`, `http.route`, server spans named `{method} {target}` with `http.route` as the target (never the raw path), and the `http.server.request.duration` histogram in seconds. Older instrumentation switches over with `OTEL_SEMCONV_STABILITY_OPT_IN=http`. [R-obs-8] [R-obs-5] [R-obs-6] [R-obs-7]
- The instrumentation code lives in the app, so it is asked of the app's developer; you supply the exact names, labels and endpoints. [R-obs-5]

## Health checks
| Check | Answers | Checks | On failure |
|---|---|---|---|
| Liveness (`/livez`) | Is the process stuck? | Only the process itself; no database or network calls | Restart the container |
| Readiness (`/readyz`) | Can it take traffic now? | The dependencies it cannot work without | Take it out of the load balancer, no restart |
| Startup | Has it finished starting? | Same as liveness, with a longer budget | Holds the other two until it passes |

The table follows Kubernetes' probe rules [R-obs-10]. A liveness check that calls the database restarts every instance at once when the database blips; keep dependencies in readiness only. [R-obs-11]

## Dashboards and alerts
- One dashboard per service, top row the SLIs against their SLO (references/sre.md), then the golden signals, then dependencies. [R-obs-1] [R-sre-1]
- Alert on symptoms users feel (SLO burn), page only for what needs a human now; causes (CPU high, a pod restarted) go on the dashboard or a ticket. Every page links its runbook. [R-obs-4] [R-obs-1] [R-incident-3]
- Synthetic checks (an outside probe of the main user path) catch what internal metrics miss, such as DNS or TLS expiry. [R-obs-1] [R-obs-12]
- **Expiry audit:** list each TLS certificate, domain registration and secret or key with a rotation date, sorted by days left, and flag 30, 14 and 7 days. Read metadata only (`openssl x509 -enddate`, the registrar's or secret manager's dates), never a secret's value. [R-obs-15] [R-access-1]

## OpenTelemetry Collector
- A receiver, processor or exporter does nothing until a pipeline under `service.pipelines` names it; a component only defined is a silent gap. [R-obs-13]
- Processors run in the order listed: `memory_limiter` first, then filtering or sampling, then `batch` near the end; set `GOMEMLIMIT` to 80% of the memory limit. [R-obs-13] [R-obs-14]
- Check a config with `otelcol validate --config=<file>` (or the distribution's binary, such as `otelcol-contrib`) before it ships. [R-obs-13]

Sources: each practice's tag points to its dated source in [research.md](research.md).
