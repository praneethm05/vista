# Vista: how the rules work

The same rules are shown to employees on **My leave → The leave policy in plain words**, generated from the live settings.

## Counting days
- **Balance** uses working days. Weekends and public holidays for the employee's location are not counted.
- **The long-leave limit** (default 3) uses consecutive calendar days, so weekends and holidays inside the dates count. Friday to Tuesday is 5 consecutive days: two approvals and a document, but 3 days from the balance. The form says this for the exact dates chosen.
- **Half days** cost 0.5 and are for a single date.
- **Leave across New Year** is split: each year pays for its own days.
- **Restricted holidays** are working days unless the person uses one of their restricted-holiday days.
- A holiday added later changes new requests only. Requests already sent keep their day count.

## Approval
- Up to the limit: the manager. Above it: the manager, then the HOD. A manager's own leave goes to their HOD.
- An admin's own leave goes to another admin or, if there is none, to a system admin. Nobody can decide their own leave.
- Reject and "Ask a question" need a comment.
- **Editing** a waiting request starts the approval again.
- **Bulk approve** accepts only simple requests: enough balance, nobody else off, no document to read. Each one is checked again on the server.
- **Automatic approval** is off by default. If switched on (up to 5 days), it covers short earned and casual leave when nobody else is off. Sick, wellness, parental and bereavement leave always goes to a person.
- **Going away:** an approver can hand over decisions for a period. The log records who decided for whom.

## When nobody decides
Runs once a day (`GET /api/cron/daily`).
1. Approvers have 2 working days by default. Employees see the expected date and may send one reminder every 24 hours.
2. After that, a request waiting with a manager is escalated. The HOD may then **step in**: this is an explicit override, needs a comment and is marked as such in the audit log. Before that, the HOD cannot skip the manager.
3. Leave types that cannot be backdated **expire** when their start date passes. The days go back to the balance.

## Balances
- Calculated from requests and adjustments, never stored. Waiting requests reserve their days; rejecting, withdrawing and expiring release them.
- **Changing a yearly quota applies to the current year at once.** The confirmation lists what changes, how many people it affects and who would fall below zero. Approved leave stays approved. Requests already sent keep their approval route.
- Monthly earning, carry-over and lapse dates are optional per leave type and off by default.
- Comp-off, encashment and corrections are added by an admin with a reason, and appear in the person's balance explanation.

## Coverage
- A department can set how many people must be in. Approvers and the calendar warn when leave goes below it. It warns, it does not block.
- Blocked periods (release week, audit) stop planned leave. Sick, wellness, parental and bereavement leave is never blocked.

## Privacy
- The kind of leave is hidden for sick, wellness, parental and bereavement leave, except from the approvers of that request.
- The payroll file has paid and unpaid days, never the kind of leave.
- Comments and reasons in the audit log are visible only to the people involved.
- Other people's requests and documents answer "not found".
- Patterns such as "often ill on Mondays" are deliberately not flagged: that would be a guess about someone's health.

## The public demo
- Leave actions work. Company settings, people, holidays and departments are read-only.
- No email is sent; the notification centre shows a preview instead. Real people's addresses are never shown.
- A demo manager can still accept someone who asked to join their team.
- Everything resets each night with dates relative to that day.
- `DEMO_WRITES=allow` in a local `.env` switches the read-only rule off.

## Holidays
Built-in for India, current and next year. Festivals that depend on sighting the moon (Eid and Muharram, for example) are left out until HR adds the confirmed date.
