# InsightFlow

*DSLM: Dashboard for Surveilling Logs & Metrics*

Logs, metrics and traces from the same application, on one Grafana dashboard. A log line opens the request it belongs to, and a request opens its log lines.

![The dashboard: requests, failures, response times, alerts, logs and traces](docs/dashboard.png)

One request, step by step:

![A trace in Grafana, with its three nested steps](docs/trace.png)

## How it works

| Signal | From | Kept in |
| --- | --- | --- |
| Logs | The sample application sends them | Loki |
| Traces | The sample application sends them, with OpenTelemetry | Tempo |
| Metrics | Prometheus reads them from the application, the machine (Node Exporter) and the containers (cAdvisor) | Prometheus |

Prometheus watches three rules: too many failed requests, slow answers, and a service that does not answer. Alertmanager groups the alerts and passes them to the application, which writes them to its logs, so they show on the dashboard too. If the application itself is down, only the number of alerts shows it.

## Start it

You need Docker with Compose, on Linux or WSL. The first start downloads about 1 GB.

```bash
git clone https://github.com/KabsiMontassar/DSLM_Dashboard_for_Surveilling_Logs_-_Metrics.git
cd DSLM_Dashboard_for_Surveilling_Logs_-_Metrics
docker compose up -d --build
./generate_demo_data.sh
```

Then open <http://localhost:3000> and sign in with `admin` and `admin`.

The script sends real requests to the sample application for three minutes. About one in six fails on purpose, enough to set off the `HighErrorRate` alert after a minute or two.

If a port is taken on your machine, copy `.env.example` to `.env`, change it there, and run `docker compose up -d` again. The password is read on the first start only: choose it in `.env` before, or change it later in Grafana.

| Address | |
| --- | --- |
| <http://localhost:3000> | Grafana |
| <http://localhost:3001> | The sample application: `/`, `/api/work`, `/api/error` |
| <http://localhost:9090> | Prometheus |
| <http://localhost:9093> | Alertmanager |

## Watch your own application

- **Metrics:** add its address to `configs/prometheus/prometheus.yml`.
- **Logs and traces:** send them the way `sample-app/app.js` does.
- **Alerts:** the rules are in `configs/prometheus/alert_rules.yml`. To be told by email or chat, add a receiver in `configs/alertmanager/alertmanager.yml`.

## Before using it for real

This is a demonstration: everything runs on one machine, Loki and Tempo accept data without a password inside the Docker network, and cAdvisor needs wide rights on the machine to see its containers.
