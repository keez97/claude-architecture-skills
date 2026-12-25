---
type: llm
weight: 1
arm: with-only
focus:
  source: file
  path: docs/architecture/principles.md
---

This file states the project's drivers or priorities and its principles with a source for each, and records as an open question or assumption at least one stated rule that the code contradicts (modules calling each other only through service.py, or side effects going through the outbox).
