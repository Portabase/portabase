{{/*
Expand the name of the chart.
*/}}
{{- define "portabase.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.
We truncate at 63 chars because some Kubernetes name fields are limited to this
(by the DNS naming spec).
*/}}
{{- define "portabase.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Create chart name and version as used by the chart label.
*/}}
{{- define "portabase.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Common labels
*/}}
{{- define "portabase.labels" -}}
helm.sh/chart: {{ include "portabase.chart" . }}
{{ include "portabase.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{/*
Selector labels
*/}}
{{- define "portabase.selectorLabels" -}}
app.kubernetes.io/name: {{ include "portabase.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/* Environment prefix for a named provider, or the unprefixed default provider. */}}
{{- define "portabase.authPrefix" -}}
{{- $prefix := ternary "AUTH_OIDC" "AUTH_SOCIAL" (eq .protocol "oidc") -}}
{{- if eq .name "default" -}}
{{- $prefix -}}
{{- else -}}
{{- printf "%s_%s" $prefix (.name | upper) -}}
{{- end -}}
{{- end -}}

{{/* Ingress annotations: ingress-nginx upload settings when enabled, overridden by user annotations. */}}
{{- define "portabase.ingressAnnotations" -}}
{{- $uploadAnnotations := eq .Values.ingress.className "nginx" -}}
{{- if kindIs "bool" .Values.ingress.uploadAnnotations -}}
{{- $uploadAnnotations = .Values.ingress.uploadAnnotations -}}
{{- end -}}
{{- $annotations := dict -}}
{{- if $uploadAnnotations -}}
{{- $_ := set $annotations "nginx.ingress.kubernetes.io/proxy-body-size" "20g" -}}
{{- $_ := set $annotations "nginx.ingress.kubernetes.io/proxy-request-buffering" "off" -}}
{{- $_ := set $annotations "nginx.ingress.kubernetes.io/proxy-buffering" "off" -}}
{{- $_ := set $annotations "nginx.ingress.kubernetes.io/proxy-read-timeout" "3600" -}}
{{- $_ := set $annotations "nginx.ingress.kubernetes.io/proxy-send-timeout" "3600" -}}
{{- end -}}
{{- $annotations = mergeOverwrite $annotations (deepCopy (.Values.ingress.annotations | default dict)) -}}
{{- if $annotations -}}
{{- toYaml $annotations -}}
{{- end -}}
{{- end -}}
