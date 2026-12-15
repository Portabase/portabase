# Portabase Helm chart

Deploys the Portabase dashboard (control plane) on Kubernetes. Agents run next to your databases and are not part of this chart: see [Kubernetes](https://portabase.io/docs/installation/kubernetes) for an example manifest.

## Install

```bash
helm install portabase oci://ghcr.io/portabase/charts/portabase \
  --set project.secret=$(openssl rand -hex 32) \
  --set project.url=https://portabase.example.com
```

`project.url` is the address users and agents reach the dashboard at. `project.secret` signs sessions and download links and encrypts stored secrets such as two-factor keys: keep it stable, changing it signs everyone out and breaks two-factor sign-in.

## Values

Every setting below is optional. Empty strings and `null` emit nothing, so the application's default applies.

| Value | Variable | Default |
|---|---|---|
| `project.name` | `PROJECT_NAME` | |
| `api.enabled` / `api.rateLimit` | `API_ENABLED` / `API_RATE_LIMIT` | false / 1000 |
| `api.mcpEnabled` / `api.openapiEnabled` | `MCP_ENABLED` / `OPENAPI_ENABLED` | false / false |
| `audit.retentionDays` / `audit.notificationRetentionDays` | `AUDIT_RETENTION_DAYS` / `AUDIT_NOTIFICATION_RETENTION_DAYS` | 365 / 90 |
| `audit.sealCron` / `audit.stdout` | `AUDIT_SEAL_CRON` / `AUDIT_STDOUT` | `15 0 * * *` / true |
| `audit.otlp.endpoint` / `audit.otlp.logsEndpoint` / `audit.otlp.serviceName` | `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` / `OTEL_SERVICE_NAME` | |
| `audit.otlp.headers` / `audit.otlp.logsHeaders` (Secret) | `OTEL_EXPORTER_OTLP_HEADERS` / `OTEL_EXPORTER_OTLP_LOGS_HEADERS` | |
| `trustedProxies` | `TRUSTED_PROXIES` | |
| `telemetry` | `TELEMETRY` | true |
| `logLevel` | `LOG_LEVEL` | info |
| `skipOnboarding` | `SKIP_ONBOARDING` | false |
| `defaultUser.email` / `defaultUser.name` / `defaultUser.password` (Secret) | `AUTH_DEFAULT_USER` / `AUTH_DEFAULT_USER_NAME` / `AUTH_DEFAULT_PASSWORD` | |
| `smtp.*` | `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_SECURE`, `SMTP_ALLOW_SELF_SIGNED`; `SMTP_USER`, `SMTP_PASSWORD` (Secret) | |
| `uploads.maxSize` | `TUSD_MAX_SIZE` (bytes) | 0, no limit |
| `retention.cron` | `RETENTION_CRON` | `0 7 * * *` |
| `backups.staleThresholdHours` / `backups.folderName` | `STALE_BACKUP_THRESHOLD_HOURS` / `BACKUP_FOLDER_NAME` | 6 / |
| `cleanup.*` | `CLEANING_*` | disabled |
| `auth.*` | `AUTH_*`, OIDC and OAuth2 providers | see `values.yaml` |
| `database.url` (Secret) | `DATABASE_URL` | internal database |

The full list, with comments, is in [`values.yaml`](values.yaml). The documentation explains each variable: [environment variables](https://portabase.io/docs/dashboard/configuration/environment).

## Ingress

```yaml
ingress:
  enabled: true
  className: nginx
  hosts:
    - host: portabase.example.com
      paths:
        - path: /
          pathType: Prefix
```

Imports, the System storage and PITR WAL archives send large request bodies. With `className: nginx` the chart adds these annotations for the community ingress-nginx controller:

```yaml
nginx.ingress.kubernetes.io/proxy-body-size: 20g
nginx.ingress.kubernetes.io/proxy-request-buffering: "off"
nginx.ingress.kubernetes.io/proxy-buffering: "off"
nginx.ingress.kubernetes.io/proxy-read-timeout: "3600"
nginx.ingress.kubernetes.io/proxy-send-timeout: "3600"
```

Your own `ingress.annotations` win on the same key. `ingress.uploadAnnotations: false` removes them; `true` adds them with another class name.

- **F5 NGINX Ingress Controller** also uses `className: nginx` but reads `nginx.org/*` annotations: set `nginx.org/client-max-body-size: 20g` and its proxy buffering and timeout options yourself, and set `ingress.uploadAnnotations: false`.
- **Traefik** has no body size limit by default; raise the read and write timeouts of its entrypoint for long uploads.

### Client IP behind the ingress

The audit log and rate limits read the client IP from `X-Forwarded-For` only when the request comes from a trusted proxy. Set `trustedProxies` to the addresses or CIDR ranges of your ingress controller pods, comma-separated, for example `10.244.0.0/16`.

## Secrets

Inline credentials (`project.secret`, `database.url`, `smtp.user`, `smtp.password`, `defaultUser.password`, `audit.otlp.headers`, `audit.otlp.logsHeaders`, provider `client` and `secret`) go into the chart's Secret. To manage them yourself, create a Secret and set `existingSecret` to its name; leave those values empty and set `project.secret` to an empty string, which otherwise has a placeholder default (`--set existingSecret=portabase-secrets --set project.secret=""`). Its keys:

`PROJECT_SECRET`, and when used `DATABASE_URL`, `SMTP_USER`, `SMTP_PASSWORD`, `AUTH_DEFAULT_PASSWORD`, `OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_EXPORTER_OTLP_LOGS_HEADERS`, `AUTH_OIDC_<NAME>_CLIENT`, `AUTH_OIDC_<NAME>_SECRET`, `AUTH_SOCIAL_<NAME>_CLIENT`, `AUTH_SOCIAL_<NAME>_SECRET` (without `_<NAME>` for the `default` provider).

## Custom certificate authority

For an OIDC or SMTP server signed by an internal CA, put the PEM file in a ConfigMap or Secret:

```yaml
customCA:
  configMap: corp-ca
  key: ca.crt
```

The chart mounts it at `/etc/portabase/ca/ca.crt` and sets `NODE_EXTRA_CA_CERTS`, which adds it to the trusted authorities.

## Other values

`extraEnv`, `extraEnvFrom`, `extraVolumes`, `extraVolumeMounts` add anything the values above do not cover. `nodeSelector`, `tolerations`, `affinity`, `podAnnotations` and `imagePullSecrets` work as in any chart. The deployment uses the `Recreate` strategy because the data volume is `ReadWriteOnce`.

## Development

Render checks, run before every change to the chart:

```bash
bash helm/ci/render-check.sh
helm lint helm --set project.secret=$(openssl rand -hex 32)
```

Install the local chart and reach it:

```bash
kubectl get nodes
helm install portabase ./helm --set project.secret=$(openssl rand -hex 32)
kubectl get pods
kubectl port-forward svc/portabase 8887:80
```
