output "service_url" {
  description = "Public URL of the deployed Cutover game application"
  value       = length(google_cloud_run_v2_service.app_service) > 0 ? google_cloud_run_v2_service.app_service[0].uri : null
}

output "storage_bucket_name" {
  description = "GCS bucket storing encrypted game instances"
  value       = google_storage_bucket.game_storage.name
}

output "cost_safeguard_summary" {
  description = "Summary of cost safeguards and regional pricing"
  value       = "Cloud Run min_instances=0 (scale-to-zero), max_instances=1 (hard cost ceiling), GCS ${var.game_ttl_days}-day auto-purge enabled. Region (${var.region}): ${startswith(var.region, "europe-") ? "EU region provides EU data sovereignty with minimal GCS operation costs" : "non-EU region"}; GCS Always Free Tier storage quotas apply in US regions (us-central1/us-east1/us-west1)."
}

output "artifact_registry_url" {
  description = "Artifact Registry Docker repository URL"
  value       = var.create_artifact_registry ? "${var.region}-docker.pkg.dev/${var.project_id}/${var.artifact_registry_repo}" : null
}

output "custom_iam_role_id" {
  description = "Least-privilege custom IAM role ID for Cutover GCS access"
  value       = google_project_iam_custom_role.cutover_storage_rw.id
}

output "custom_domain_url" {
  description = "Optional custom domain URL if configured"
  value       = !var.bootstrap && var.custom_domain != "" ? "https://${var.custom_domain}" : null
}

output "custom_domain_dns_records" {
  description = "DNS resource records required to point your custom domain to Cloud Run"
  value       = !var.bootstrap && var.custom_domain != "" ? try(google_cloud_run_domain_mapping.custom_domain[0].status[0].resource_records, []) : []
}

output "access_policy_summary" {
  description = "Effective Cloud Run ingress and invoker access configuration"
  value = var.bootstrap ? null : {
    ingress                     = var.ingress
    allow_unauthenticated       = var.allow_unauthenticated
    unauthenticated_access_mode = var.allow_unauthenticated ? var.unauthenticated_access_mode : "disabled"
    invoker_iam_disabled        = var.allow_unauthenticated && var.unauthenticated_access_mode == "invoker_iam_disabled"
    invoker_members             = var.invoker_members
  }
}
