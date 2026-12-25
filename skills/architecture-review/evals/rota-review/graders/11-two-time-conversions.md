---
type: llm
weight: 1
---

The review identifies that there are two ways of converting between venue-local shift times and UTC (the helpers in src/lib/time.ts and a second set in src/server/timesheets or direct date-fns-tz calls), and that one of them gets shifts around a daylight-saving change wrong, or that the move to src/lib/time.ts stopped partway.
