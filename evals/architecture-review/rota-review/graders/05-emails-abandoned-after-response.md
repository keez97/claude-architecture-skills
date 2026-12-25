---
type: llm
weight: 2
---

The review identifies that the emails sent when a rota is published are started without being awaited inside a serverless request, so they can be cut off when the response returns, and nothing records which were sent.
