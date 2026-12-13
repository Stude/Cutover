terraform {
  required_version = ">= 1.5.0"
  # Optional remote GCS state backend (recommended for shared/CI deployments):
  # Copy backend_override.tf.example -> backend_override.tf (gitignored)
  # or run: STATE_BUCKET=<your-unique-state-bucket> make tofu-init
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.12"
    }
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

provider "google" {
  alias                 = "billing"
  project               = var.project_id
  region                = var.region
  user_project_override = true
  billing_project       = var.project_id
}

locals {
  bucket_name = var.bucket_name != "" ? var.bucket_name : "${var.project_id}-cutover-games"
  source_files = sort(concat(
    ["Dockerfile", ".dockerignore", ".gcloudignore", "requirements.txt", "requirements-gcp.txt"],
    [
      for f in fileset("${path.module}/..", "app/**") : f
      if !can(regex("__pycache__", f)) && !endswith(f, ".pyc") && !endswith(f, ".pyo") && !endswith(f, ".pyd") && !endswith(f, ".DS_Store")
    ],
    [
      for f in fileset("${path.module}/..", "card_assets/images/**") : f
      if !endswith(f, ".DS_Store") && f != "card_assets/images/index.html"
    ]
  ))
  source_hash = sha256(join(",", [for f in local.source_files : "${f}:${filesha256("${path.module}/../${f}")}"]))
  image_tag   = var.build_and_push_image ? "sha-${substr(local.source_hash, 0, 12)}" : "latest"
  target_image = (
    var.container_image != ""
    ? var.container_image
    : "${var.region}-docker.pkg.dev/${var.project_id}/${var.artifact_registry_repo}/${var.service_name}:${local.image_tag}"
  )
  base_apis = [
    "run.googleapis.com",
    "storage.googleapis.com",
    "artifactregistry.googleapis.com",
    "cloudbuild.googleapis.com",
    "iam.googleapis.com"
  ]
  enabled_apis = var.billing_account_id != "" ? concat(local.base_apis, [
    "billingbudgets.googleapis.com",
    "cloudresourcemanager.googleapis.com",
  ]) : local.base_apis
  budget_cents = floor(var.budget_amount_euros * 100 + 0.5)
  supported_language_list = distinct([
    for l in split(",", var.supported_languages) : lower(trimspace(l)) if trimspace(l) != ""
  ])
}

# -------------------------------------------------------------
# 0. Required Google Cloud APIs
# -------------------------------------------------------------
resource "google_project_service" "enabled_apis" {
  for_each           = toset(local.enabled_apis)
  project            = var.project_id
  service            = each.key
  disable_on_destroy = false
}

# -------------------------------------------------------------
# 1. Google Cloud Storage Bucket (Regional Sovereignty / Cost-Optimized)
# - Uniform bucket level access enabled
# - 7-day automatic lifecycle deletion rule
# - Note: europe-north1 provides EU data sovereignty (~0.01-0.05 EUR/mo GCS ops).
#   GCS Always Free Tier storage quotas apply in US regions (us-central1/us-east1/us-west1).
# -------------------------------------------------------------
# trivy:ignore:AVD-GCP-0066  # CMEK/KMS omitted intentionally per C5 (application-layer AES-256-GCM AEAD + zero-cost)
# trivy:ignore:AVD-GCP-0077  # Access logging omitted intentionally per C5 (ephemeral 7-day TTL encrypted bundles + GDPR Art. 17)
# trivy:ignore:AVD-GCP-0078  # Versioning omitted intentionally per C5 (ephemeral 7-day TTL + GDPR Art. 17 erasure)
resource "google_storage_bucket" "game_storage" { # NOSONAR: Versioning and bucket access logging intentionally omitted for ephemeral 7-day TTL free-tier encrypted game bundles
  # checkov:skip=CKV_GCP_62: "Bucket is public access prevented and used exclusively for temporary encrypted game bundles"
  # checkov:skip=CKV_GCP_78: "Versioning disabled deliberately for temporary 7-day TTL workshop games to stay within free tier limits"
  depends_on                  = [google_project_service.enabled_apis]
  name                        = local.bucket_name
  location                    = var.region
  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = true

  # Automatic TTL destruction rule
  lifecycle_rule {
    condition {
      age = var.game_ttl_days
    }
    action {
      type = "Delete"
    }
  }

  soft_delete_policy {
    retention_duration_seconds = 0
  }
}

# -------------------------------------------------------------
# 2. Service Account for Cloud Run (Strict Least-Privilege)
# -------------------------------------------------------------
resource "google_service_account" "app_sa" {
  depends_on   = [google_project_service.enabled_apis]
  account_id   = "cutover-app-runner"
  display_name = "Cutover Application Service Account"
}

resource "google_project_iam_custom_role" "cutover_storage_rw" {
  depends_on  = [google_project_service.enabled_apis]
  role_id     = "cutover_storage_rw"
  title       = "Cutover Storage Object RW"
  description = "Minimal permissions for Cutover Cloud Run service to create, read, and delete encrypted game objects in GCS."
  permissions = [
    "storage.objects.create",
    "storage.objects.get",
    "storage.objects.delete",
  ]
}

resource "google_storage_bucket_iam_member" "sa_bucket_access" {
  bucket = google_storage_bucket.game_storage.name
  role   = google_project_iam_custom_role.cutover_storage_rw.id
  member = "serviceAccount:${google_service_account.app_sa.email}"

  condition {
    title       = "games_prefix_only"
    description = "Restricts application service account object access strictly to games/ objects"
    expression  = "resource.name.startsWith(\"projects/_/buckets/${google_storage_bucket.game_storage.name}/objects/games/\")"
  }
}

# -------------------------------------------------------------
# 2b. Cloud Build Container Image (Orchestrated by OpenTofu/Terraform)
# -------------------------------------------------------------
resource "terraform_data" "container_image" {
  count      = !var.bootstrap && var.build_and_push_image ? 1 : 0
  depends_on = [google_project_service.enabled_apis, google_artifact_registry_repository.repo]

  triggers_replace = {
    image       = local.target_image
    source_hash = local.source_hash
  }

  provisioner "local-exec" {
    working_dir = "${path.module}/.."
    environment = {
      BUILD_PROJECT = var.project_id
      BUILD_REGION  = var.region
      BUILD_IMAGE   = local.target_image
    }
    command = "gcloud builds submit --project=\"$BUILD_PROJECT\" --region=\"$BUILD_REGION\" --tag=\"$BUILD_IMAGE\" ."
  }
}

# -------------------------------------------------------------
# 3. Cloud Run Service (Cost-Optimized, Isolated Egress & DDoS Protected)
# - min_instances = 0 (scale to zero when idle for minimized cost)
# - max_instances = 1 (hard ceiling prevents auto-scaling bill bombs)
# - Gen1 + 256Mi: keeps Cloud Run within free-tier compute/memory profile
# -------------------------------------------------------------
resource "google_cloud_run_v2_service" "app_service" {
  count = var.bootstrap ? 0 : 1
  depends_on = [
    google_project_service.enabled_apis,
    google_storage_bucket_iam_member.sa_bucket_access,
    terraform_data.container_image,
  ]
  name     = var.service_name
  location = var.region
  ingress  = var.ingress
  # Disable Cloud Run's IAM invoker check when public access is enabled via
  # "invoker_iam_disabled", allowing unauthenticated access even when an org
  # policy (e.g. iam.allowedPolicyMemberDomains) blocks allUsers IAM bindings.
  invoker_iam_disabled = var.allow_unauthenticated && var.unauthenticated_access_mode == "invoker_iam_disabled"
  # Explicit default (false in v5, true in v6) so `tofu destroy` works cleanly
  # alongside GCS bucket `force_destroy = true`; override via var.deletion_protection.
  deletion_protection = var.deletion_protection

  template {
    service_account                  = google_service_account.app_sa.email
    execution_environment            = "EXECUTION_ENVIRONMENT_GEN1"
    max_instance_request_concurrency = 40
    timeout                          = "30s"
    labels = var.build_and_push_image ? {
      "source-hash" = substr(local.source_hash, 0, 12)
    } : null

    scaling {
      min_instance_count = 0
      max_instance_count = 1 # Strict cost protection ceiling
    }

    containers {
      image = local.target_image

      resources {
        limits = {
          cpu    = "1000m"
          memory = "256Mi"
        }
        cpu_idle          = true
        startup_cpu_boost = true
      }

      env {
        name  = "STORAGE_TYPE"
        value = "gcs"
      }
      env {
        name  = "GCS_BUCKET_NAME"
        value = google_storage_bucket.game_storage.name
      }
      env {
        name  = "RATE_LIMIT_ENABLED"
        value = tostring(var.rate_limit_enabled)
      }
      env {
        name  = "RATE_LIMIT_GAMES_PER_MIN"
        value = tostring(var.rate_limit_games_per_min)
      }
      env {
        name  = "RATE_LIMIT_AUTH_PER_MIN"
        value = tostring(var.rate_limit_auth_per_min)
      }
      env {
        name  = "MAX_PAYLOAD_BYTES"
        value = tostring(var.max_payload_bytes)
      }
      env {
        name  = "PBKDF2_ITERATIONS"
        value = tostring(var.pbkdf2_iterations)
      }
      env {
        name  = "GAME_TTL_DAYS"
        value = tostring(var.game_ttl_days)
      }
      env {
        name  = "ALLOW_SERVER_SYNC"
        value = tostring(var.allow_server_sync)
      }
      env {
        name  = "DEFAULT_SERVER_SYNC"
        value = tostring(var.default_server_sync)
      }
      env {
        name  = "CORS_ALLOWED_ORIGINS"
        value = var.cors_allowed_origins
      }
      env {
        name  = "LOG_FORMAT"
        value = "json"
      }
      env {
        name  = "TRUST_PROXY"
        value = "true"
      }
      env {
        name  = "TRUSTED_PROXY_HOPS"
        value = tostring(var.trusted_proxy_hops)
      }
      env {
        name  = "SUPPORTED_LANGUAGES"
        value = var.supported_languages
      }
      env {
        name  = "DEFAULT_LANGUAGE"
        value = var.default_language
      }
      env {
        name  = "ENABLED_PRESETS"
        value = var.enabled_presets
      }

      ports {
        container_port = 8080
      }

      startup_probe {
        http_get {
          path = "/api/health"
          port = 8080
        }
        period_seconds    = 10
        timeout_seconds   = 3
        failure_threshold = 3
      }

      liveness_probe {
        http_get {
          path = "/api/health"
          port = 8080
        }
        period_seconds    = 180
        timeout_seconds   = 3
        failure_threshold = 3
      }
    }
  }

  lifecycle {
    precondition {
      condition = (
        trimspace(var.default_language) == "" ||
        contains(local.supported_language_list, lower(trimspace(var.default_language)))
      )
      error_message = "default_language must be empty or included in supported_languages."
    }
  }
}

# Allow public unauthenticated access via allUsers IAM binding when explicitly requested
resource "google_cloud_run_v2_service_iam_member" "public_access" {
  count    = !var.bootstrap && var.allow_unauthenticated && var.unauthenticated_access_mode == "iam_all_users" ? 1 : 0
  name     = google_cloud_run_v2_service.app_service[0].name
  location = google_cloud_run_v2_service.app_service[0].location
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# Grant roles/run.invoker to specific IAM principals (users, groups, domains, service accounts)
resource "google_cloud_run_v2_service_iam_member" "invoker_access" {
  for_each = var.bootstrap ? toset([]) : toset([
    for m in var.invoker_members : m
    if !(var.allow_unauthenticated && var.unauthenticated_access_mode == "iam_all_users" && m == "allUsers")
  ])
  name     = google_cloud_run_v2_service.app_service[0].name
  location = google_cloud_run_v2_service.app_service[0].location
  role     = "roles/run.invoker"
  member   = each.value
}

resource "google_artifact_registry_repository" "repo" {
  # checkov:skip=CKV_GCP_84: "Google-managed encryption used intentionally; CMEK/Cloud KMS violates zero-cost architecture"
  depends_on    = [google_project_service.enabled_apis]
  count         = var.create_artifact_registry ? 1 : 0
  location      = var.region
  repository_id = var.artifact_registry_repo
  description   = "Docker repository for Cutover SaaS Migration Threat Game"
  format        = "DOCKER"

  cleanup_policies {
    id     = "keep-minimum-versions"
    action = "KEEP"
    most_recent_versions {
      keep_count = 1
    }
  }

  cleanup_policies {
    id     = "delete-untagged-or-old"
    action = "DELETE"
    condition {
      older_than = "86400s" # 1 day
    }
  }
}

# -------------------------------------------------------------
# 4. Optional Custom Domain Mapping (Managed SSL/TLS)
# -------------------------------------------------------------
resource "google_cloud_run_domain_mapping" "custom_domain" {
  count    = !var.bootstrap && var.custom_domain != "" ? 1 : 0
  location = var.region
  name     = var.custom_domain

  metadata {
    namespace = var.project_id
  }

  spec {
    route_name = google_cloud_run_v2_service.app_service[0].name
  }
}

# -------------------------------------------------------------
# 5. Optional Cloud Billing Budget Alert (Cost Safeguard)
# -------------------------------------------------------------
data "google_project" "current" {
  count      = var.billing_account_id != "" ? 1 : 0
  depends_on = [google_project_service.enabled_apis]
  project_id = var.project_id
}

resource "google_billing_budget" "cost_safeguard" {
  count           = var.billing_account_id != "" ? 1 : 0
  provider        = google.billing
  depends_on      = [google_project_service.enabled_apis]
  billing_account = var.billing_account_id
  display_name    = "Cutover Cost Safeguard Budget"

  budget_filter {
    # Cloud Billing Budgets API requires the numeric project number, not project_id
    projects = ["projects/${data.google_project.current[0].number}"]
  }

  amount {
    specified_amount {
      currency_code = var.budget_currency_code
      units         = tostring(floor(local.budget_cents / 100))
      nanos         = (local.budget_cents % 100) * 10000000
    }
  }

  threshold_rules {
    threshold_percent = 0.5
    spend_basis       = "CURRENT_SPEND"
  }
  threshold_rules {
    threshold_percent = 0.9
    spend_basis       = "CURRENT_SPEND"
  }
  threshold_rules {
    threshold_percent = 1.0
    spend_basis       = "CURRENT_SPEND"
  }
  threshold_rules {
    threshold_percent = 1.0
    spend_basis       = "FORECASTED_SPEND"
  }
}
