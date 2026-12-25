# Architecture principles: Tessera

Maintained by architecture-review. Edit freely; later reviews read this first.
Nothing here has been confirmed by a person yet: entries are inferred from
`README.md` and `docs/proposals/notifications-platform.md`, or assumed.

## Context
Appointment booking for about 1,100 independent clinics. Around 40,000
reminders a day (two thirds SMS, one third email) with a morning peak. Five
engineers, no dedicated operations role, shared on-call. One Django
application on one PostgreSQL database on a managed platform; background work
runs as scheduled management commands. Application code is in another
repository.

## Drivers (most important first)
1. A patient gets each reminder once, and never one they opted out of or for
   an appointment that no longer exists. (inferred: duplicate SMS is problem 1
   in the notifications proposal; the opt-out and cancellation part is assumed)
2. Clinics can see whether a patient was reminded. (inferred: proposal problem 2)
3. A provider outage does not stop reminders, and a new channel does not mean
   rewriting the sender. (inferred: proposal problem 3)
4. The system stays operable by five engineers with no operations role.
   (inferred: README)

## Principles
- New infrastructure has to be justified by a need the current stack cannot
  meet. Source: assumed, from team size and the managed-platform choice.
- Data that changes after a notification is planned (opt-outs, appointment
  time and status) is read from its owner at send time, not from a copy.
  Source: assumed; this is what `send_reminders` does today per the proposal.

## Accepted trade-offs
- None recorded.

## Not worth reviewing
- None recorded.

## Open questions
- Where does the 10 million notifications a day target come from? (assumed:
  aspiration, not a contract or forecast; current volume is 40,000)
- Will anything other than the Django application send notifications?
  (assumed no)
- How does `send_reminders` record that a reminder was sent, and when?
  (not visible from this repository)
- Which rules govern opt-outs in the markets Tessera serves? (assumed they
  must take effect promptly, not the next day)
