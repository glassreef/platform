{{- define "glassreef-governed.fullname" -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "glassreef-governed.serviceAccountName" -}}
{{- if .Values.serviceAccount.create -}}
{{- default (include "glassreef-governed.fullname" .) .Values.serviceAccount.name -}}
{{- else -}}
{{- default "default" .Values.serviceAccount.name -}}
{{- end -}}
{{- end -}}

{{- define "glassreef-governed.labels" -}}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/part-of: glassreef-platform
{{- end -}}
