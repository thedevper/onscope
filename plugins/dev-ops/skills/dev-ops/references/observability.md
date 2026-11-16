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

Sources: each practice's tag points to its dated source in [research.md](research.md).
