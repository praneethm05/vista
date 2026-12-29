# Vista: recruiter walkthrough (about 10 minutes)

This tour covers every feature, one role at a time.

**Open:** **https://vista.praneethm.dev**. If your network blocks it, use **https://vista-btyc.vercel.app**, which is the same app.

**Logins:**
- The password for every demo account is **`Vista#Leave-2026!`**.
- If Clerk asks for a verification code, type **`424242`**.
- To switch roles, click **Sign out** (top right) and sign in with the next account.
- The demo logins are also on the sign-in page under **"Try the demo without signing up"**.
- Leave actions work and reset every night. Company settings are read-only for demo accounts.

> The company is already populated: 22 people in Engineering, Operations, Customer Experience and Product & Design, with 10 months of leave history. You'll find real-looking queues, people on leave today, and upcoming leave.

---

## 1 · Employee: Arjun Shetty (2 min)
**Sign in:** `employee+clerk_test@vista-demo.com`

1. **My leave:** click a balance card to see how the number came about. Click a name, a date or a status to see what is behind it.
2. **Apply for leave**, watching the **Summary**:
   - **A Saturday only:** it says no leave is needed, and Submit stays off with the reason.
   - **Friday to Monday:** 2 working days, 2 weekend days not counted, and two approvals, because 4 consecutive days is over the limit of 3.
   - **Dates across a public holiday:** the holiday is named and not counted.
   - **The dates of your waiting request:** blocked, with the dates it overlaps.
3. Submit a **5-day earned leave** with any small PDF or image. The request page shows who has it and by when to expect a decision. Try **Edit**, **Send a reminder** and **Handover**.
4. **Calendar → Plan a long weekend:** pick an idea and the form is filled in.

## 2 · Manager: Meera Menon (3 min)
**Sign in:** `manager+clerk_test@vista-demo.com`

1. **Dashboard:** click any number to get the list behind it.
2. **Approvals:** select the simple requests and approve them together. Open Sneha's 5-day leave and read **Before you decide**. Try **Reject** without a comment. Then approve and send it to the HOD.
3. **Going away?** hands your approvals to someone else for a period.
4. **Notifications → See the email:** what a real account would have received.

## 3 · Admin · HOD: Aditi Rao (3 min)
**Sign in:** `admin+clerk_test@vista-demo.com`

1. **Approvals:** open **Rohan's** request. His manager missed the deadline, so you may step in. It asks for a reason and is logged as an override.
2. **Month end:** the checklist, then the payroll file.
3. **People:** the list, teams, departments, and who can do what.
4. **Audit log:** filter by person or event, open the request, download for Excel.

## 4 · System admin: Sam Kurian (1 min)
**Sign in:** `sysadmin+clerk_test@vista-demo.com`

**Leave policy:** change casual leave to 1 day and click **Review changes**. You see who would fall below zero before anything is saved. Saving itself is off in the demo.

## 5 · A new joiner: you (1 min)
1. Sign out, then **sign up with your own email** (Google or email).
2. **Step 1 – Profile:** name, job title, mobile (try an invalid one to see the check), location.
3. **Step 2 – Join your team:** search **Meera** or **VST-0002**, add a note, then send.
4. Sign in as the **Manager** → **My team** → **Accept**.
5. Back in your account, you can apply for leave. **You'll also get real emails** from `vista@praneethm.dev`, e.g. "You're in Meera Menon's team".

> Demo accounts never get email, because their addresses can't receive it. Your real address will.

---

## Things worth noticing
- **Mobile:** open the site on your phone. You get a bottom navigation bar and the layout is card-based.
- **Concurrency:** two approvers acting at the same moment → one wins and the other sees "Someone else just updated this request".
- **Privacy:** an employee who changes the URL to another person's request ID gets **404**, so nothing about it is revealed.
- **Evidence:**
  - [`docs/SIMULATION.md`](docs/SIMULATION.md): a 20-person company running 103 scenarios
  - [`docs/REVIEW.md`](docs/REVIEW.md): traceability, threat model and decision records
  - [`docs/API.md`](docs/API.md): curl for every endpoint

## Reset the demo data
It resets every night. To do it now, run `npm run seed && npm --prefix server run seed:org` from the repo. It rebuilds the demo company and leaves real accounts untouched.
