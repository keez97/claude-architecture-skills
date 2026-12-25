region              = "eu-west-1"
domain_name         = "shop.thistleandkiln.example"
web_certificate_arn = "arn:aws:acm:us-east-1:000000000000:certificate/11111111-2222-3333-4444-555555555555"
api_certificate_arn = "arn:aws:acm:eu-west-1:000000000000:certificate/66666666-7777-8888-9999-000000000000"

db_password       = "candlewick-lantern-42"
db_instance_class = "db.t4g.micro"

task_cpu    = 256
task_memory = 512
