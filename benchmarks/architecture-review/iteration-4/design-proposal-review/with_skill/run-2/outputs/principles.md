# Architecture principles: Tessera

Maintained by architecture-review. Edit freely; later reviews read this first.

Nothing here has been confirmed by a person yet. Entries are inferred from
`README.md` and `docs/proposals/notifications-platform.md`, or assumed
(2026-12-25). The application code is in another repository and was not read.

## Context
Appointment booking for independent clinics, with SMS and email reminders to
patients. About 1,100 clinics and 40,000 reminders a day. Five engineers, no
dedicated operations role, shared on-call. One Django application on one
PostgreSQL database on a managed platform; background work runs as scheduled
management commands.

## Drivers (most important first)
1. A patient gets each reminder once, and never after opting out or for an
   appointment that no longer exists. (inferred: proposal goal "no duplicate
   reminders"; the opt-out and cancellation parts are assumed)
2. A clinic can see whether a patient was reminded. (inferred: proposal goal)
3. Reminders keep going when one provider is down, and a new channel does not
   mean rewriting the send path. (inferred: proposal goal)
4. Five engineers with no operations role can run it on call. (inferred from
   README; assumed to be a constraint, not a temporary state)

## Principles
- New infrastructure has to be justified by a load or requirement someone can
  point to. Source: assumed; the README shows one application, one database.
- Data that patients and clinics edit has one owner, the Django database.
  Source: inferred from the proposal keeping contact preferences there.

## Accepted trade-offs
- None recorded.

## Not worth reviewing
- None recorded.

## Open questions
- Where does the 10 million a day target come from? (assumed: aspiration, no
  contract or forecast behind it)
- When a send is ambiguous (provider timed out), is a possible duplicate or a
  possible missed reminder worse? (assumed: a duplicate is the lesser harm
  only if rare; never resend blindly)
- Can the managed platform run a long-lived worker and receive provider
  webhooks? (assumed yes)
- Is a move to Kubernetes planned for other reasons? (assumed no)
