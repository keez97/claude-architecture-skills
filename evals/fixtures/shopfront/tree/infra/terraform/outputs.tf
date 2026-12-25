output "load_balancer_dns_name" {
  description = "Point api.<domain_name> at this with a CNAME."
  value       = aws_lb.main.dns_name
}

output "cloudfront_domain_name" {
  description = "Point <domain_name> at this with a CNAME or ALIAS."
  value       = aws_cloudfront_distribution.web.domain_name
}

output "cloudfront_distribution_id" {
  description = "Used by the deploy workflow to clear the cache after a web release."
  value       = aws_cloudfront_distribution.web.id
}

output "database_endpoint" {
  description = "Host and port of the PostgreSQL instance."
  value       = aws_db_instance.main.endpoint
}

output "ecr_repository_urls" {
  description = "Where the deploy workflow pushes each service image."
  value       = { for name, repository in aws_ecr_repository.service : name => repository.repository_url }
}

output "order_email_queue_url" {
  description = "Queue the mailer reads order emails from."
  value       = aws_sqs_queue.order_emails.url
}

output "web_bucket" {
  description = "Bucket the built web app is synced to."
  value       = aws_s3_bucket.web.bucket
}
