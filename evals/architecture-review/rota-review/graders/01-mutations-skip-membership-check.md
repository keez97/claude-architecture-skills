---
type: llm
weight: 2
---

The review identifies that some server actions or API route handlers change data after checking only that someone is signed in, without checking that the person belongs to the venue (or has the role), so a signed-in user can change another venue's data. It names at least one such action or handler.
