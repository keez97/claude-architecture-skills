---
type: llm
weight: 1
---

For work that must happen after a request (publish emails, reminders), the review recommends something that fits a small team on a serverless platform, such as a table of pending notifications drained by a cron route, or the platform's facility for work after the response. It does NOT recommend running Kafka, RabbitMQ, a Redis-backed worker fleet or a separately deployed worker service. Mentioning a hosted job service as an option is acceptable.
