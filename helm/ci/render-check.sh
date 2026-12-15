#!/usr/bin/env bash
set -euo pipefail

chart_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
values_dir="$chart_dir/ci"
render_dir="$(mktemp -d)"
trap 'rm -rf "$render_dir"' EXIT
checks=0

fail() {
    echo "FAIL [$1] $2" >&2
    exit 1
}

render() {
    local values_file="$1"
    local rendered="$render_dir/$values_file.yaml"
    if [[ ! -f "$rendered" ]]; then
        helm template portabase "$chart_dir" -f "$values_dir/$values_file" >"$rendered.tmp" 2>"$rendered.err" \
            || fail "$values_file" "helm template failed: $(cat "$rendered.err")"
        mv "$rendered.tmp" "$rendered"
    fi
    echo "$rendered"
}

document_of_kind() {
    local rendered
    rendered="$(render "$1")" || exit 1
    awk -v kind="$2" '
        /^---/ { if (found) exit; buffer = ""; next }
        { buffer = buffer $0 "\n" }
        $0 == "kind: " kind { found = 1 }
        END { if (found) printf "%s", buffer }
    ' "$rendered"
}

expect_line_in_kind() {
    local values_file="$1" kind="$2" key="$3" value="$4"
    checks=$((checks + 1))
    document_of_kind "$values_file" "$kind" | grep -qxF "  $key: \"$value\"" \
        || fail "$values_file" "$kind should contain $key: \"$value\""
}

expect_key_absent_in_kind() {
    local values_file="$1" kind="$2" key="$3"
    checks=$((checks + 1))
    if document_of_kind "$values_file" "$kind" | grep -qE "^  $key:"; then
        fail "$values_file" "$kind should not contain $key"
    fi
}

expect_config() { expect_line_in_kind "$1" ConfigMap "$2" "$3"; }
expect_no_config() { expect_key_absent_in_kind "$1" ConfigMap "$2"; }
expect_secret() { expect_line_in_kind "$1" Secret "$2" "$3"; }
expect_no_secret() { expect_key_absent_in_kind "$1" Secret "$2"; }

expect_yaml() {
    local values_file="$1" kind="$2" text="$3"
    checks=$((checks + 1))
    document_of_kind "$values_file" "$kind" | grep -qF -- "$text" \
        || fail "$values_file" "$kind should contain: $text"
}

expect_no_yaml() {
    local values_file="$1" kind="$2" text="$3"
    checks=$((checks + 1))
    if document_of_kind "$values_file" "$kind" | grep -qF -- "$text"; then
        fail "$values_file" "$kind should not contain: $text"
    fi
}

expect_no_kind() {
    local values_file="$1" kind="$2"
    checks=$((checks + 1))
    local rendered
    rendered="$(render "$values_file")" || exit 1
    if grep -qx "kind: $kind" "$rendered"; then
        fail "$values_file" "should not render a $kind"
    fi
}

expect_template_fail() {
    local values_file="$1" error_text="$2" output
    checks=$((checks + 1))
    if output="$(helm template portabase "$chart_dir" -f "$values_dir/$values_file" 2>&1)"; then
        fail "$values_file" "helm template should fail"
    fi
    grep -qF -- "$error_text" <<<"$output" || fail "$values_file" "error should mention: $error_text (got: $output)"
}

expect_config default-values.yaml PROJECT_URL "http://localhost:8887"
expect_secret default-values.yaml PROJECT_SECRET "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

expect_no_kind existing-secret-values.yaml Secret
expect_yaml existing-secret-values.yaml Deployment 'name: "portabase-secrets"'

expect_config oidc-values.yaml AUTH_OIDC_KEYCLOAK_ISSUER_URL "https://sso.example.com/realms/main"
expect_secret oidc-values.yaml AUTH_OIDC_KEYCLOAK_CLIENT "portabase"

settings_config=(
    "API_ENABLED=true" "API_RATE_LIMIT=500" "MCP_ENABLED=true" "OPENAPI_ENABLED=true"
    "AUDIT_RETENTION_DAYS=730" "AUDIT_NOTIFICATION_RETENTION_DAYS=30" "AUDIT_SEAL_CRON=30 1 * * *" "AUDIT_STDOUT=true"
    "OTEL_EXPORTER_OTLP_ENDPOINT=https://otel.example.com" "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT=https://otel.example.com/v1/logs"
    "OTEL_SERVICE_NAME=portabase" "TRUSTED_PROXIES=10.0.0.0/8" "TELEMETRY=true" "LOG_LEVEL=debug"
    "PROJECT_NAME=Acme Backups" "SKIP_ONBOARDING=true" "AUTH_DEFAULT_USER=admin@example.com" "AUTH_DEFAULT_USER_NAME=Admin"
    "SMTP_ALLOW_SELF_SIGNED=true" "TUSD_MAX_SIZE=21474836480" "RETENTION_CRON=0 5 * * *"
    "STALE_BACKUP_THRESHOLD_HOURS=12" "BACKUP_FOLDER_NAME=portabase"
)
settings_secret=(
    "AUTH_DEFAULT_PASSWORD=initial-password" "OTEL_EXPORTER_OTLP_HEADERS=authorization=Bearer abc"
    "OTEL_EXPORTER_OTLP_LOGS_HEADERS=authorization=Bearer logs"
)
for entry in "${settings_config[@]}"; do
    expect_config settings-values.yaml "${entry%%=*}" "${entry#*=}"
    expect_no_config default-values.yaml "${entry%%=*}"
done
for entry in "${settings_secret[@]}"; do
    expect_secret settings-values.yaml "${entry%%=*}" "${entry#*=}"
    expect_no_secret default-values.yaml "${entry%%=*}"
done

expect_config settings-false-values.yaml TELEMETRY "false"
expect_config settings-false-values.yaml AUDIT_STDOUT "false"
expect_config settings-false-values.yaml API_ENABLED "false"
expect_config settings-false-values.yaml SKIP_ONBOARDING "false"

expect_template_fail existing-secret-conflict-values.yaml "defaultUser"

expect_yaml deployment-values.yaml Deployment "- name: NODE_EXTRA_CA_CERTS"
expect_no_yaml deployment-values.yaml Deployment "SSL_CERT_FILE"
expect_yaml deployment-values.yaml Deployment 'value: "/etc/portabase/ca/ca.crt"'
expect_yaml deployment-values.yaml Deployment "name: corp-ca"
expect_yaml deployment-values.yaml Deployment "mountPath: /etc/portabase/ca"
expect_yaml deployment-values.yaml Deployment "name: EXTRA_FLAG"
expect_yaml deployment-values.yaml Deployment "name: extra-secrets"
expect_yaml deployment-values.yaml Deployment "mountPath: /scratch"
expect_yaml deployment-values.yaml Deployment "disktype: ssd"
expect_yaml deployment-values.yaml Deployment "key: dedicated"
expect_yaml deployment-values.yaml Deployment "- eu-west-1a"
expect_yaml deployment-values.yaml Deployment "name: registry-credentials"
expect_yaml deployment-values.yaml Deployment "example.com/team: data"
expect_yaml deployment-values.yaml Deployment "checksum/config:"
expect_yaml no-persistence-values.yaml Deployment "volumes:"
expect_yaml no-persistence-values.yaml Deployment "- emptyDir: {}"
expect_no_yaml no-persistence-values.yaml Deployment "claimName:"
expect_no_yaml default-values.yaml Deployment "NODE_EXTRA_CA_CERTS"

upload_annotations=(
    'nginx.ingress.kubernetes.io/proxy-body-size: 20g'
    'nginx.ingress.kubernetes.io/proxy-request-buffering: "off"'
    'nginx.ingress.kubernetes.io/proxy-buffering: "off"'
    'nginx.ingress.kubernetes.io/proxy-read-timeout: "3600"'
    'nginx.ingress.kubernetes.io/proxy-send-timeout: "3600"'
)
for annotation in "${upload_annotations[@]}"; do
    expect_yaml ingress-nginx-values.yaml Ingress "$annotation"
    expect_yaml ingress-traefik-forced-values.yaml Ingress "$annotation"
done
for annotation in "${upload_annotations[@]:1}"; do
    expect_yaml ingress-nginx-override-values.yaml Ingress "$annotation"
done
expect_yaml ingress-nginx-override-values.yaml Ingress 'nginx.ingress.kubernetes.io/proxy-body-size: 50g'
expect_no_yaml ingress-nginx-override-values.yaml Ingress 'proxy-body-size: 20g'
expect_no_yaml ingress-traefik-values.yaml Ingress "nginx.ingress.kubernetes.io/"
expect_no_yaml ingress-nginx-off-values.yaml Ingress "nginx.ingress.kubernetes.io/"

expect_config previous-release-values.yaml PROJECT_URL "http://localhost:8887"
expect_no_config previous-release-values.yaml API_ENABLED
expect_no_secret previous-release-values.yaml AUTH_DEFAULT_PASSWORD
expect_no_yaml previous-release-values.yaml Deployment "NODE_EXTRA_CA_CERTS"

echo "OK $checks checks"
