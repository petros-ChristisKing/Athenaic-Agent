# Athenaic Agent

The AI agent that runs the front door of [athenaic.com](https://athenaic.com/agent/). Visitors ask it about Athenaic, and it answers only from approved material, takes enquiries, and books a fit call with Petros when a visitor meets the booking rules. It has been live since 19 October 2026.

It's the first part of Athenaic's own Company Agent and is built on the same three-part design Athenaic sells:

- **Spirit:** the rules it must never break. They're stored in the database (`spirit_rules`), enforced in code, and checked a second time against every reply before the visitor sees it.
- **Soul:** the model (Claude Sonnet). It reads the approved knowledge (`knowledge`) and its working instructions (`settings`), then decides what to say and which tool to use.
- **Body:** the actions it can take, each locked in code: checking free slots and booking calls (Cal.com), saving enquiries, and emailing notifications (Resend).

Every step is written to an append-only record (`events`), so each conversation can be replayed and audited later.

## What's in this repo

```
supabase/
  functions/
    agent/index.ts    Website chat endpoint: builds the prompt, runs the tools, checks replies against Spirit, records everything
    health/index.ts   Daily housekeeping on a schedule: model health check, enquiry reply reminders
  migrations/         Database schema: tables, row-level security, append-only record, 24-month data retention, test helper
```

## Stack

- Supabase (Postgres with row-level security, Deno Edge Functions, pg_cron)
- Anthropic API (Claude Sonnet answers; a smaller model runs the second Spirit check)
- Cal.com API for bookings, Resend for email
- The chat page itself is a WordPress page on athenaic.com that calls the `agent` function

## Notes

- Keys are never in the code. They're read from Supabase secrets: `ANTHROPIC_API_KEY`, `CALCOM_API_KEY`, `RESEND_API_KEY`.
- The rules, approved knowledge and conversation records live in the database and aren't part of this repo.
- Tested before launch with 39 test cases covering answer quality, the booking rules and attempts to break the rules.
