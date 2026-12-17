# Athenaic Agent

The AI agent that runs the front door of [athenaic.com](https://athenaic.com/agent/). Visitors ask it about Athenaic, and it answers only from approved material, takes enquiries, and books a fit call with Petros when a visitor meets the booking rules. It has been live since 19 October 2026.

It's the first part of Athenaic's own Company Agent, built on the same three-part design Athenaic sells:

| Part | What it is | Where |
|---|---|---|
| **Spirit** | The rules it must never break. Stored in the database, enforced in code, and checked a second time against every reply before the visitor sees it. | `spirit.ts`, `spirit_rules` table |
| **Soul** | The model (Claude Sonnet). It reads the approved knowledge and its working instructions, then decides what to say and which tool to use. | `prompt.ts`, `knowledge` and `settings` tables |
| **Body** | The actions it can take, each locked in code: checking free slots and booking calls (Cal.com), saving enquiries, emailing notifications (Resend). | `tools.ts` |

Every step is written to an append-only record (`events`). A database trigger blocks changes and deletes, so each conversation can be replayed and audited later.

## How one message is handled

1. **Gate:** checks the origin, rate limits per visitor, the conversation length limit and the Saturday rest day.
2. **Prompt:** builds the system prompt from the database (Spirit rules, Soul instructions, approved knowledge, cached).
3. **Loop:** calls the model. When it asks for a tool, `tools.ts` runs it and enforces the rules in code: no booking without a clear fit, a daily booking cap, and confirmation only in a new message.
4. **Check:** the reply passes a code check (no money figures) and a second model check against the rules. A reply that fails gets one rewrite. If the rewrite also fails, the visitor gets a plain, true fallback.
5. **Record:** every message, tool call, check and cost goes to the record. Failures email Petros, at most once an hour.

## Repo layout

```
supabase/
  functions/
    agent/              Website chat endpoint
      index.ts          Request handling: the five steps above
      config.ts         Environment, database client, settings and record helpers
      prompt.ts         System prompt and tool definitions
      tools.ts          What each tool does, with the rules enforced in code
      spirit.ts         Reply checks and the safe fallback
      model.ts          Anthropic API calls with retries, cost logging and credit warnings
      history.ts        Conversation history for the model and the chat page
      notify.ts         Email notifications
      util.ts           Time, hashing and HTTP helpers
    health/index.ts     Daily scheduled job: model health check and reply-due reminders
    deno.json           Format and lint settings
  migrations/           Database schema: tables, row-level security, append-only record,
                        24-month data retention, test helper
```

## Stack

- Supabase: Postgres with row-level security, Deno Edge Functions, pg_cron
- Anthropic API: Claude Sonnet writes the replies, and Claude Haiku runs the second rule check
- Cal.com API for bookings, Resend for email
- The chat page itself is a WordPress page on athenaic.com that calls the `agent` function

## Running checks

```
cd supabase/functions
deno fmt --check && deno lint && deno check agent/index.ts health/index.ts
```

The same checks run on every push (`.github/workflows/check.yml`).

## Notes

- Keys are never in the code. They're read from Supabase secrets: `ANTHROPIC_API_KEY`, `CALCOM_API_KEY`, `RESEND_API_KEY`.
- All tables have row-level security turned on with no public policies. Only the functions, using the server key, can read or write.
- The rules, approved knowledge and conversation records live in the database and aren't part of this repo.
- Tested before launch with 39 test cases covering answer quality, the booking rules and attempts to break the rules. Test messages use a separate `test` channel, so they never book or send anything for real.
