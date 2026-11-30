"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.recordRequest = recordRequest;
exports.renderMetrics = renderMetrics;
// Minimal Prometheus-format metrics (no extra dependency). Labels are low-cardinality route templates.
const counts = new Map();
const sums = new Map();
function recordRequest(method, route, status, seconds) {
    const k = `method="${method}",route="${route}",status="${status}"`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
    sums.set(k, (sums.get(k) ?? 0) + seconds);
}
function renderMetrics() {
    const lines = ["# TYPE http_requests_total counter"];
    for (const [k, v] of counts)
        lines.push(`http_requests_total{${k}} ${v}`);
    lines.push("# TYPE http_request_duration_seconds_sum counter");
    for (const [k, v] of sums)
        lines.push(`http_request_duration_seconds_sum{${k}} ${v.toFixed(6)}`);
    lines.push("# TYPE process_uptime_seconds gauge", `process_uptime_seconds ${Math.round(process.uptime())}`);
    return lines.join("\n") + "\n";
}
