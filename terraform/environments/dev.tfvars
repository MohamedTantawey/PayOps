aws_region          = "eu-north-1"
project_name        = "payops"
environment         = "dev"
vpc_cidr            = "10.1.0.0/16"
public_subnet_cidrs = ["10.1.1.0/24", "10.1.2.0/24"]
availability_zones  = ["eu-north-1a", "eu-north-1b"]

kubernetes_version  = "1.36"
node_instance_types = ["t3.medium"]
node_capacity_type  = "SPOT"
node_desired_size   = 3
node_min_size       = 2
node_max_size       = 4

log_retention_days   = 7
b2b_namespace        = "payops-control"
b2c_namespace        = "ecommerce"
ecr_force_delete     = true
enable_ingress_nginx = true
enable_argocd        = true
argocd_service_type  = "ClusterIP"

enable_s3_invoices            = false
invoices_service_account_name = "payops-invoices-sa"
invoices_bucket_force_destroy = true
