# Google Cloud Deployment Guide (OpenTofu)

This guide walks a first-time self-hoster through deploying **Cutover: The SaaS Migration Threat Game** to Google Cloud Run and Google Cloud Storage (GCS) using **OpenTofu**.

---

## 1. Cost-Optimized Architecture Overview

Cutover is engineered to stay at or near **€0 / month** for typical workshop usage while preventing Denial-of-Wallet billing spikes:

- **Cloud Run Gen 1 (`256 MiB`, `1 vCPU`)**: `min_instance_count = 0` (scale-to-zero when idle) and `max_instance_count = 1` (hard cost ceiling, 40 concurrent requests).
- **Deterministic Image Tagging (`:sha-<12hex>`)**: OpenTofu computes a content hash over `app/`, `card_assets/images/`, `Dockerfile`, `.dockerignore`, `.gcloudignore`, `requirements.txt`, and `requirements-gcp.txt` so Cloud Run only rebuilds and rolls a new revision when runtime files change.
- **Google Cloud Storage (GCS)**: `public_access_prevention = "enforced"`, Uniform Bucket-Level Access (UBLA), **7-day lifecycle deletion (`age = 7`)**, and `soft_delete_policy = 0` (no lingering deleted snapshots).
- **Least-Privilege IAM**: Custom project role `cutover_storage_rw` scoped exclusively to `objects/games/` via an IAM CEL condition.
- **EU Sovereignty vs. US Always Free Tier**: Deploying to `europe-north1` (Hamina, Finland) keeps encrypted game data in the EU (~€0.01–0.05/month storage micro-charges). Deploying to `us-central1`, `us-east1`, or `us-west1` uses GCS Always Free Tier storage quotas (5 GB-months).

---

## 2. Prerequisites

Install and authenticate the required local CLI tools:

1. **[Google Cloud CLI (`gcloud`)](https://cloud.google.com/sdk/docs/install)**
2. **[OpenTofu (`tofu` >= 1.8.4)](https://opentofu.org/docs/intro/install/)**
3. A Google Cloud project with an active billing account.

Authenticate and select your project:

```bash
gcloud auth login
gcloud auth application-default login
gcloud config set project my-gcp-project-id
gcloud billing projects describe my-gcp-project-id
```

---

## 3. Quickstart Deployment (3 Steps)

Copy the example variables file and fill in your `project_id`:

```bash
cp infra/terraform.tfvars.example infra/terraform.tfvars
```

Then initialize, bootstrap foundational APIs/registries, and deploy:

```bash
# 1. Initialize OpenTofu providers
make tofu-init

# 2. Bootstrap APIs, Artifact Registry, GCS bucket, and IAM
make tofu-bootstrap

# 3. Build container image (Cloud Build) and deploy Cloud Run
make tofu-apply
```

Retrieve your deployed HTTPS URL and effective access policy:

```bash
tofu -chdir=infra output service_url
tofu -chdir=infra output access_policy_summary
```

---

## 4. Remote OpenTofu State in GCS (Recommended for Teams)

By default OpenTofu stores state locally in `infra/terraform.tfstate`. For team deployments or CI/CD, store state in a dedicated GCS bucket (separate from the ephemeral game bucket):

```bash
# Create a state bucket with UBLA and versioning enabled
gcloud storage buckets create gs://my-gcp-project-id-tofu-state \
  --project=my-gcp-project-id \
  --location=europe-north1 \
  --uniform-bucket-level-access
gcloud storage buckets update gs://my-gcp-project-id-tofu-state --versioning

# Configure infra/backend_override.tf (gitignored) and migrate state
STATE_BUCKET=my-gcp-project-id-tofu-state make tofu-init
```

See [infra/backend_override.tf.example](../infra/backend_override.tf.example) for the generated block format.

---

## 5. Manual Container Build / CI-Driven Image Path

If you build and push the container image separately (for example from CI or `gcloud builds submit`), set `build_and_push_image = false` and pass your image tag:

```bash
# 1. Provision Artifact Registry & APIs
make tofu-bootstrap

# 2. Build and push container image
gcloud builds submit \
  --project="my-gcp-project-id" \
  --region="europe-north1" \
  --tag="europe-north1-docker.pkg.dev/my-gcp-project-id/cutover/cutover:v1.0.0" .

# 3. Deploy Cloud Run using the prebuilt image
CONTAINER_IMAGE="europe-north1-docker.pkg.dev/my-gcp-project-id/cutover/cutover:v1.0.0" make tofu-apply
```

---

## 6. Configuration Recipes (Copy-Paste Examples)

### A. Public Workshop (`invoker_iam_disabled` vs. `iam_all_users`)

Many corporate GCP organizations block `allUsers` IAM bindings via Organization Policy (`iam.allowedPolicyMemberDomains`). Cutover defaults to `invoker_iam_disabled`, which disables the Cloud Run invoker check without creating an `allUsers` IAM binding:

```hcl
allow_unauthenticated       = true
unauthenticated_access_mode = "invoker_iam_disabled"
```

If your organization permits public IAM bindings and you prefer explicit IAM:

```hcl
allow_unauthenticated       = true
unauthenticated_access_mode = "iam_all_users"
```

### B. Organization-Restricted Access (`invoker_members`)

Restrict access to Google Workspace domains, groups, or specific users:

```hcl
allow_unauthenticated = false
invoker_members = [
  "domain:example.com",
  "group:secops@example.com",
]
ingress = "INGRESS_TRAFFIC_ALL"
```

### C. Zero-Knowledge (Default) vs. Opt-In E2EE Cloud Sync

By default (`allow_server_sync = false`), all participant triage answers stay exclusively in browser storage:

```hcl
allow_server_sync   = false
default_server_sync = false
```

To allow facilitators to opt in to client-side E2EE cloud sync per workshop:

```hcl
allow_server_sync   = true
default_server_sync = false
```

### D. Custom Domain + Google-Managed TLS

Map a custom domain and retrieve the DNS records required by Cloud Run:

```hcl
custom_domain        = "threats.example.com"
cors_allowed_origins = "https://threats.example.com"
```

```bash
make tofu-apply
tofu -chdir=infra output custom_domain_dns_records
```

Add the returned `A`, `AAAA`, or `CNAME` records at your DNS provider. Google-managed TLS certificates provision automatically once DNS propagates.

### E. Monthly Budget Alert (EUR / USD)

Set `billing_account_id` and match `budget_currency_code` to your Cloud Billing account currency:

```hcl
billing_account_id   = "012345-6789AB-CDEF01"
budget_amount_euros  = 5.0
budget_currency_code = "EUR" # or "USD", "GBP", etc.
```

### F. Language Matrix & Preset Subsets

Restrict active UI languages or built-in decks for a focused workshop:

```hcl
supported_languages = "en,fi,la"
default_language    = "fi"
enabled_presets     = "core,owasp_llm"
```

Leave `default_language = ""` to automatically select the first entry in `supported_languages`.

---

## 7. Updating a Running Deployment

After pulling updates or editing `app/` or `card_assets/images/`, run:

```bash
make tofu-apply
```

OpenTofu recomputes `sha-<12hex>`, triggers Cloud Build only if runtime assets changed, and rolls out a new Cloud Run revision with zero manual tag bumping.

---

## 8. Accessing the Game After Deployment

Once deployed, open `service_url` (or `custom_domain_url`) in a desktop browser and follow the 4-stage workflow in the [Facilitator's Guide](FACILITATOR_GUIDE.md). Players connect via tokenized `#player:<game_id>:<token>` links without GCP accounts or VPNs.

---

## 9. Complete Teardown (`tofu destroy`)

By default `deletion_protection = false` and GCS `force_destroy = true`, so tearing down all provisioned resources is clean:

```bash
tofu -chdir=infra destroy
```

If you set `deletion_protection = true` in production, change it back to `false` and run `make tofu-apply` before `tofu -chdir=infra destroy`.

---

## 10. Troubleshooting

| Symptom | Cause | Resolution |
|---|---|---|
| `Error 403: Permission denied` or API not enabled on first apply | Newly enabled GCP APIs take 30–60s to propagate | Run `make tofu-bootstrap` first, wait ~30s, then run `make tofu-apply`. |
| `FAILED_PRECONDITION: One or more users named in the policy do not belong to a permitted customer` | Org Policy blocks `allUsers` | Keep `unauthenticated_access_mode = "invoker_iam_disabled"` (default) or switch to `allow_unauthenticated = false` + `invoker_members`. |
| `could not find default credentials` | Missing Application Default Credentials | Run `gcloud auth application-default login` and retry. |
| `Error creating Budget: caller does not have permission` | Missing `roles/billing.costsManager` or `billing.budgets.create` on billing account | Grant billing budget permissions or leave `billing_account_id = ""`. |
| `google_cloud_run_domain_mapping` fails in region | Cloud Run domain mappings are not available in every region | Use a supported mapping region or omit `custom_domain` and use `*.a.run.app`. |
