variable "region" {
  description = "AWS region everything runs in."
  type        = string
  default     = "eu-west-1"
}

variable "domain_name" {
  description = "Hostname of the shop. The API is served from api.<domain_name>."
  type        = string
}

variable "web_certificate_arn" {
  description = "ACM certificate for domain_name. CloudFront needs it in us-east-1."
  type        = string
}

variable "api_certificate_arn" {
  description = "ACM certificate for api.<domain_name>, in the same region as the load balancer."
  type        = string
}

variable "db_password" {
  description = "Master password for the PostgreSQL instance."
  type        = string
  sensitive   = true
}

variable "db_instance_class" {
  description = "RDS instance size."
  type        = string
  default     = "db.t4g.micro"
}

variable "task_cpu" {
  description = "CPU units for each service task (256 = a quarter of a vCPU)."
  type        = number
  default     = 256
}

variable "task_memory" {
  description = "Memory in MiB for each service task."
  type        = number
  default     = 512
}

variable "payments_api_url" {
  description = "Base URL of the Tillpoint API."
  type        = string
  default     = "https://api.tillpoint.example"
}
