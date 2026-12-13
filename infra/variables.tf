variable "project_id" {
  description = "Google Cloud Project ID"
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{4,28}[a-z0-9]$", var.project_id))
    error_message = "project_id must be a valid GCP Project ID (6-30 lowercase letters, digits, or hyphens)."
  }
}

variable "region" {
  description = "Google Cloud Region (e.g. europe-north1 for Finland)"
  type        = string
  default     = "europe-north1"
}

variable "service_name" {
  description = "Cloud Run service name"
  type        = string
  default     = "cutover-saas-game"
}

variable "bucket_name" {
  description = "GCS Bucket name for encrypted game storage. Must be globally unique."
  type        = string
  default     = ""
}

variable "container_image" {
  description = "Container image URL to deploy to Cloud Run"
  type        = string
  default     = ""
}

variable "custom_domain" {
  description = "Optional custom domain name to map to the Cloud Run service (e.g. threats.example.com). If empty, only the default *.a.run.app URL is used."
  type        = string
  default     = ""
}

variable "allow_server_sync" {
  description = "Whether to allow server-side synchronization of player responses (set false for 100% Zero-Knowledge mode)"
  type        = bool
  default     = false
}

variable "default_server_sync" {
  description = "Default setting for newly created games if not explicitly requested by facilitator"
  type        = bool
  default     = false
}

variable "game_ttl_days" {
  description = "Time-to-live in days for workshop games before automatic lifecycle deletion"
  type        = number
  default     = 7

  validation {
    condition     = var.game_ttl_days >= 1 && floor(var.game_ttl_days) == var.game_ttl_days
    error_message = "game_ttl_days must be an integer >= 1."
  }
}

variable "artifact_registry_repo" {
  description = "Artifact Registry Docker repository name"
  type        = string
  default     = "cutover"
}

variable "allow_unauthenticated" {
  description = "Whether to allow public unauthenticated access to the game web portal. Set to false to restrict access to principals in invoker_members."
  type        = bool
  default     = true
}

variable "unauthenticated_access_mode" {
  description = "How public unauthenticated access is granted when allow_unauthenticated is true: 'invoker_iam_disabled' (disables Cloud Run invoker IAM check, works when org policy blocks allUsers) or 'iam_all_users' (grants roles/run.invoker to allUsers)."
  type        = string
  default     = "invoker_iam_disabled"

  validation {
    condition     = contains(["invoker_iam_disabled", "iam_all_users"], var.unauthenticated_access_mode)
    error_message = "unauthenticated_access_mode must be either \"invoker_iam_disabled\" or \"iam_all_users\"."
  }
}

variable "invoker_members" {
  description = "List of IAM principals granted roles/run.invoker on the Cloud Run service (e.g. [\"domain:example.com\", \"group:team@example.com\", \"user:alice@example.com\"]). Used when restricting access or granting specific invokers."
  type        = list(string)
  default     = []

  validation {
    condition = alltrue([
      for m in var.invoker_members :
      m == "allUsers" || m == "allAuthenticatedUsers" || can(regex("^(user|serviceAccount|group|domain|principal|principalSet):.+", m))
    ])
    error_message = "Each entry in invoker_members must be a valid IAM member (e.g. user:..., group:..., domain:..., serviceAccount:..., principal:..., principalSet:..., allAuthenticatedUsers, or allUsers)."
  }
}

variable "ingress" {
  description = "Cloud Run ingress traffic setting: INGRESS_TRAFFIC_ALL, INGRESS_TRAFFIC_INTERNAL_ONLY, or INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER."
  type        = string
  default     = "INGRESS_TRAFFIC_ALL"

  validation {
    condition     = contains(["INGRESS_TRAFFIC_ALL", "INGRESS_TRAFFIC_INTERNAL_ONLY", "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"], var.ingress)
    error_message = "ingress must be one of INGRESS_TRAFFIC_ALL, INGRESS_TRAFFIC_INTERNAL_ONLY, or INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER."
  }
}

variable "create_artifact_registry" {
  description = "Whether to create the Artifact Registry repository via OpenTofu/Terraform"
  type        = bool
  default     = true
}

variable "bootstrap" {
  description = "When true, provisions only foundational infrastructure (APIs, Artifact Registry, GCS, IAM) before container build and Cloud Run deployment."
  type        = bool
  default     = false
}

variable "build_and_push_image" {
  description = "Whether OpenTofu/Terraform should trigger Cloud Build to build and push the container image to Artifact Registry."
  type        = bool
  default     = true
}

variable "cors_allowed_origins" {
  description = "Comma-separated list of allowed CORS origins for CSRF defense"
  type        = string
  default     = ""
}

variable "billing_account_id" {
  description = "Optional Google Cloud Billing Account ID for setting up automated budget alert (e.g. 012345-6789AB-CDEF01). Leave empty to skip budget creation."
  type        = string
  default     = ""
}

variable "deletion_protection" {
  description = "Whether to enable Cloud Run service deletion protection (defaults to false for clean teardown via tofu destroy, matching GCS force_destroy)"
  type        = bool
  default     = false
}

variable "budget_amount_euros" {
  description = "Monthly budget limit in Euros for alerting (default 5.00 EUR)"
  type        = number
  default     = 5.0

  validation {
    condition     = var.budget_amount_euros >= 0.01
    error_message = "The budget_amount_euros must be at least 0.01 EUR."
  }
}

variable "budget_currency_code" {
  description = "ISO 4217 3-letter currency code matching your Google Cloud billing account (e.g. EUR, USD, GBP)"
  type        = string
  default     = "EUR"

  validation {
    condition     = can(regex("^[A-Z]{3}$", var.budget_currency_code))
    error_message = "budget_currency_code must be a 3-letter uppercase ISO 4217 currency code (e.g. EUR, USD)."
  }
}

variable "supported_languages" {
  description = "Comma-separated list of supported UI language codes (1-10 languages)"
  type        = string
  default     = "en,fi"

  validation {
    condition = (
      length(distinct([for l in split(",", var.supported_languages) : lower(trimspace(l)) if trimspace(l) != ""])) >= 1 &&
      length(distinct([for l in split(",", var.supported_languages) : lower(trimspace(l)) if trimspace(l) != ""])) <= 10 &&
      alltrue([
        for l in split(",", var.supported_languages) :
        can(regex("^[a-z]{2}(-[a-z]{2})?$", lower(trimspace(l))))
        if trimspace(l) != ""
      ])
    )
    error_message = "supported_languages must contain 1-10 comma-separated language codes (e.g. 'en,fi' or 'en-us')."
  }
}

variable "default_language" {
  description = "Optional default UI language code (defaults to first entry in supported_languages when empty)"
  type        = string
  default     = ""

  validation {
    condition     = trimspace(var.default_language) == "" || can(regex("^[a-z]{2}(-[a-z]{2})?$", lower(trimspace(var.default_language))))
    error_message = "default_language must be empty or a valid language code (e.g. 'en', 'fi', 'en-us')."
  }
}

variable "enabled_presets" {
  description = "Comma-separated list of enabled built-in preset deck IDs (e.g. 'core,owasp_top10,owasp_llm,dora,nis2'). Empty, '*', or 'all' enables all built-in presets."
  type        = string
  default     = ""
}

variable "rate_limit_enabled" {
  description = "Whether IP-based rate limiting is enabled (set false for shared NAT/VPN workshops if needed)"
  type        = bool
  default     = true
}

variable "rate_limit_games_per_min" {
  description = "Maximum number of new games created per minute per client IP"
  type        = number
  default     = 10

  validation {
    condition     = var.rate_limit_games_per_min >= 1 && floor(var.rate_limit_games_per_min) == var.rate_limit_games_per_min
    error_message = "rate_limit_games_per_min must be an integer >= 1."
  }
}

variable "rate_limit_auth_per_min" {
  description = "Maximum number of authentication requests per minute per client IP"
  type        = number
  default     = 20

  validation {
    condition     = var.rate_limit_auth_per_min >= 1 && floor(var.rate_limit_auth_per_min) == var.rate_limit_auth_per_min
    error_message = "rate_limit_auth_per_min must be an integer >= 1."
  }
}

variable "trusted_proxy_hops" {
  description = "Number of trusted reverse proxy hops in front of the app for X-Forwarded-For client IP resolution"
  type        = number
  default     = 1

  validation {
    condition     = var.trusted_proxy_hops >= 1 && floor(var.trusted_proxy_hops) == var.trusted_proxy_hops
    error_message = "trusted_proxy_hops must be an integer >= 1."
  }
}

variable "max_payload_bytes" {
  description = "Maximum HTTP request payload size in bytes (minimum 1024, default 262144 = 256 KB)"
  type        = number
  default     = 262144

  validation {
    condition     = var.max_payload_bytes >= 1024 && floor(var.max_payload_bytes) == var.max_payload_bytes
    error_message = "max_payload_bytes must be an integer >= 1024."
  }
}

variable "pbkdf2_iterations" {
  description = "PBKDF2 iteration count for password hashing (must be between 100000 and 1000000)"
  type        = number
  default     = 600000

  validation {
    condition     = var.pbkdf2_iterations >= 100000 && var.pbkdf2_iterations <= 1000000 && floor(var.pbkdf2_iterations) == var.pbkdf2_iterations
    error_message = "pbkdf2_iterations must be an integer between 100000 and 1000000."
  }
}
