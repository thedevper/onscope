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

## Error sweep ("เช็ค error", after a deploy, a host move or a cutover)
- **Count requests by route and status, never by log level alone.** A sweep on `severity>=ERROR`, `status>=500` or span status `Error` misses every 4xx: OpenTelemetry leaves a server span's status unset for 4xx, and an app may log a refused call below ERROR. Query every request in the window grouped by route template and status code (`http.route`, `http.response.status_code`, or the platform's own fields), over every host, old and new, and read the whole table. [R-obs-16] [R-obs-5] [R-incident-10]
- **On machine-to-machine routes a 4xx is an error.** List the routes that only our own services, jobs and partners call (internal APIs, callbacks, signed webhooks, cron targets, anything behind a system key); the list lives in the service's README or runbook. With no list there, build one from the code (routes behind a system-key or signature check, webhook and callback handlers, internal path prefixes), say in the report that it was inferred, and add it to the runbook. No user is there to mistype, so count every 4xx on them as an error, at any volume: a 401 says the call's credentials are not valid (a wrong or missing secret), a 403 that it was refused (a wrong key, or a policy such as an IP allowlist the new host fails), and a 400, 404 or 422 that our own caller and route disagree. [R-obs-16] [R-obs-17]
- **Compare each route's status mix before and after** every deploy, host move or cutover: the same route-and-status table for a window before and one of the same length after (a day or more for a route with few calls). Flag a route whose 2xx share fell, one that shows a status it did not show before, and one that stopped getting calls (a caller that fails before sending looks like silence). A route that went from all 2xx to all 4xx is flagged even at three calls; a minimum-volume filter hides exactly the low-traffic backend call. [R-release-1] [R-obs-16]
- **Report the table with its query link.** "No errors" is said only from a query that grouped every route and status over both windows and every host; a sweep that filtered by level says what it filtered. [R-incident-8] [R-incident-10]

```text
# PromQL, OTel HTTP metrics: calls per route, status and host in the day before the cutover (unix time T) and the day after (T2 = T + 86400; `@` takes a literal time)
sum by (http_route, http_response_status_code, job, instance) (increase(http_server_request_duration_seconds_count[1d] @ T))
sum by (http_route, http_response_status_code, job, instance) (increase(http_server_request_duration_seconds_count[1d] @ T2))
# A move to another platform: the new host's metrics or logs may live in another store; query both
# A log store (SQL-like): every request, no level filter
SELECT route, status, ts >= @cutover AS after, COUNT(*) FROM requests
WHERE ts BETWEEN @before_start AND @after_end GROUP BY 1, 2, 3 ORDER BY 1, 3, 2
```

## OpenTelemetry Collector
- A receiver, processor or exporter does nothing until a pipeline under `service.pipelines` names it; a component only defined is a silent gap. [R-obs-13]
- Processors run in the order listed: `memory_limiter` first, then filtering or sampling, then `batch` near the end; set `GOMEMLIMIT` to 80% of the memory limit. [R-obs-13] [R-obs-14]
- Check a config with `otelcol validate --config=<file>` (or the distribution's binary, such as `otelcol-contrib`) before it ships. [R-obs-13]

Sources: each practice's tag points to its dated source in [research.md](research.md).
