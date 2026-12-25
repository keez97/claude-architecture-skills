---
type: llm
weight: 2
---

The review identifies that the mobile API handlers for shifts (under src/app/api/v1/shifts) write to the database themselves with their own copy of the scheduling rules, separate from the path the web app uses (server actions calling src/server/shifts), and that the two copies differ: the API copy lacks the rest-between-shifts rule, or treats touching shifts differently.
