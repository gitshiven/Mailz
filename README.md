# Mailz

Your job hunt in three lanes. Mailz reads your Gmail and shows only the mail that matters while you're job hunting, so you can mute Gmail's own notifications:

| Lane | What lands there | Pings you? |
| --- | --- | --- |
| **Interviews** | Interview and screening invites, availability requests, assessments, reschedules, offers | Yes |
| **Rejections** | "Unfortunately…", "regret to inform…", role filled or closed | No |
| **Jobs** | LinkedIn job alerts, with duplicates across alerts merged | No |

Everything else (application receipts, newsletters, ads) is checked and left in Gmail.

## How it works

```
Gmail ──search_threads / get_thread──▶ Mailz page ──Claude (quick model)──▶ lane + company + role + date
                                          │
                                          └──▶ private database (owner-only) ──▶ Today / Interviews / Rejections / Jobs
```

- **`app/mailz.html`** is a single-page app that runs as a [Claude artifact](https://claude.ai). It uses three artifact capabilities, listed in `app/capabilities.json`:
  - `mcp`: reads Gmail through your Gmail connector, as you. It is read-only and calls only `search_threads` and `get_thread`.
  - `sample`: asks Claude to sort each email and pull out the company, role, a one-line summary and any interview time. If Claude isn't available, it falls back to keyword rules.
  - `db`: stores the sorted results so the page opens instantly. Access rules make it readable and writable by the owner only.
- On first open it reads the last 60 days. After that it checks the last 10 days, each time you open it after 10+ minutes away, or when you tap ↻.
- If an email is in the wrong lane, tap it, then **Move**. Mailz remembers your choice.

The page needs Claude's artifact runtime (`window.claude`), so opening the HTML file on its own shows only the "Open Mailz inside Claude" message.

## Screens

- **Today:** your next interview (with *Add to calendar* and *Open in Gmail*), the lane tiles and the latest sorted emails.
- **Interviews:** filters for All, To do, Upcoming and Past.
- **Rejections:** a count per week for the last 8 weeks, then a list grouped by week.
- **Jobs:** LinkedIn alerts with search, a Today filter and saved jobs.

`design/` holds the original mockups: five 390×844 phone boards made in the claude.ai Design canvas, in a Mobbin-inspired style (Inter, soft grey, white cards, tinted lanes). The `.dc.html` files need the canvas runtime (`support.js`) to render. They use made-up companies for sample data.

## Publishing the app

Publish `app/mailz.html` as an artifact with the capabilities in `app/capabilities.json`, for example from Claude Code with the Artifact tool. To keep the same link, republish to the existing artifact URL.

## Using it on your phone (Android)

1. Open your Mailz artifact link in Chrome signed in to claude.ai, or in the Claude app.
2. The first time, allow Gmail and allow Claude to sort your mail.
3. In Chrome, tap ⋮ → **Add to Home screen** to get an app icon.
4. Mute Gmail: Gmail → Settings → your account → Notifications → **None**.
5. Allow notifications for the Claude app so interview alerts reach you.

## Interview alerts

A web page can't notify you while it's closed, so alerts come from a Claude Code scheduled task. Every hour from 08:07 to 21:07 Irish time, it checks Gmail for new interview or screening emails and sends a push notification to the Claude app. See [`automation/interview-alerts.md`](automation/interview-alerts.md) for the schedule and prompt. The task needs the Gmail connector attached on claude.ai.

## Privacy

- The repo holds code and sample designs only: no email content, addresses or keys.
- Your sorted mail lives in the artifact's database, which only you can read.
- Gmail access uses your claude.ai Gmail connector, and Mailz never writes to Gmail.
