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
        helm template portabase "$chart_dir" -f "$values_dir/$values_file" >"$rendered" 2>"$rendered.err" \
            || fail "$values_file" "helm template failed: $(cat "$rendered.err")"
    fi
    echo "$rendered"
}

document_of_kind() {
    awk -v kind="$2" '
        /^---/ { if (found) exit; buffer = ""; next }
        { buffer = buffer $0 "\n" }
        $0 == "kind: " kind { found = 1 }
        END { if (found) printf "%s", buffer }
    ' "$(render "$1")"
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
    if grep -qx "kind: $kind" "$(render "$values_file")"; then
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

echo "OK $checks checks"
