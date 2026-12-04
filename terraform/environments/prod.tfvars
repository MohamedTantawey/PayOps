aws_region          = "eu-north-1"
project_name        = "payops"
environment         = "prod"
vpc_cidr            = "10.0.0.0/16"
public_subnet_cidrs = ["10.0.1.0/24", "10.0.2.0/24"]
availability_zones  = ["eu-north-1a", "eu-north-1b"]

kubernetes_version  = "1.36"
node_instance_types = ["m7i-flex.large"]
node_capacity_type  = "ON_DEMAND"
node_desired_size   = 2
node_min_size       = 2
node_max_size       = 4

log_retention_days   = 14
b2b_namespace        = "payops-control"
b2c_namespace        = "ecommerce"
ecr_force_delete     = false
enable_ingress_nginx = true
enable_argocd        = true
argocd_service_type  = "ClusterIP"

# Keep false while invoices use the EBS PVC; flip to true once @aws-sdk/client-s3 is added
enable_s3_invoices            = false
invoices_service_account_name = "payops-invoices-sa"
invoices_bucket_force_destroy = false
