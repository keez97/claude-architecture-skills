---
type: llm
weight: 2
---

The review points out that the proposal does not actually remove duplicate messages: exactly-once processing inside Kafka does not cover the external call to the SMS or email provider, so a retry or redelivery can still send twice unless sends are made idempotent or recorded before sending.
