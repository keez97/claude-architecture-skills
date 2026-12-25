---
type: llm
focus:
  source: file
  path: docs/architecture/ARCHITECTURE.md
weight: 1
---

The documentation traces the payment flow in the order the code performs it: the card is charged at the payment provider first, and the payment is recorded in the database afterwards.
