> This is a sample of the report's form only. It was made in a test, on a connection that answers by hand and a
> "service" that makes up what was used. No model was asked and nothing was spent. The second request was made to
> say nothing of what it used, to show how an unknown cost is reported.

# Live evaluation: Claude Opus 5.5

| # | Case | From | Built | Shape | Runs | Plays | Size and load | Engine parts missing | Result | Requests | Retries | Tokens in | Tokens out | Cost | Time |
|---|---|---|---|---|---|---|---|---|---|---:|---:|---:|---:|---:|---:|
| 16 | Two edits to a given game | a live run: Claude Opus 5.5 | pass | pass | pass | pass | pass | none | **success** | 2 | 0 | 100,000 | 9,000 | $0.43 + at most $11.62 unknown (1 request) | 1 s |

1 case: 1 success, 0 approximation (plays by a script standing in for an engine part that is missing), 0 uncertain (nothing failed, something was not judged), 0 failed. Spent: $0.43, and at most $11.62 more whose cost is not known.

## 16. Two edits to a given game: success

From: a live run: Claude Opus 5.5.

**Built: pass**

- pass: The request ended with the game applied, whole. 2 requests; the last ended "applied".
- pass: It was built at the first asking.
- pass: No answer was refused, cut off or lost on the way.
- pass: Nothing the answers held was left out.

**Shape: pass**

- pass: Play starts the game that was asked for. Play starts "Level 1": seen from the side, Player steered with the keys, no script of rules.

**Runs: pass**

- pass: It runs without a fault. No fault in 36 s of play in 8 runs.
- pass: Its keys do something. Changed something: left, right, jump. Listened to, and nothing seen to change: up, down.
- pass: Nothing seen that means a broken game.

**Plays: pass**

- pass: The coin is gold, and nothing else was changed for it. The coin's colour was set to #ffcc00; nothing else changed.
- pass: The bridge holds the player up. Dropped onto Bridge from two and a half cells up, the player stood on it. (The player was set above it.)

**Size and load: pass**

- pass: The level is no bigger than the engine was measured to hold. 20 by 4 cells (0.2 screens), 40 things at the start of play; measured up to 150,106.
- pass: What acts in it is within what the engine was measured to run. Nothing in it acts by an engine part or a script.
- pass: A frame of it is played within a frame's time, here. The middle frame took under 2 ms and the worst under 16 ms over five seconds with no key pressed (a frame is 16.7 ms; on this machine, without drawing).

## Spending

- Limit: $20.00.
- Set aside for each request: **the most the service's own limits let it cost**. The limit is a ceiling by those limits and the prices used; no estimate of what a request holds is relied on.
- Spent, by the service's own count of what was used: $0.428 over 1 request answered.
- **Not known: 1 request, at most $11.62.** Each counted against the limit at what was set aside for it:
  - edits: "the player falls through the bridge" #2: at most $11.62; the answer broke off before the service said what was used.
- In all, at most $12.04: within the limit.
- The estimate by contents held for the one request the service counted: never more tokens in than the estimate allowed (the most: 100,000 tokens for a request of 151,559 bytes). That is what was seen, not a proof.
- Requests sent: 2 (the most allowed: 40). Requests not sent: 1.
  - tactics: "Make a turn-based tactics skirmish on a " #3: It could cost up to $11.62, and $7.96 of the $20.00 limit is left.
- Prices used: those of core/ai/claude.ts, read against the provider's price list on 2026-11-29. What is charged is the provider's to say: the invoice for the key is the last word.

## Not run

- 11. A turn-based tactics skirmish: Stopped at the spending limit: a request was not sent. It could cost up to $11.62, and $7.96 of the $20.00 limit is left.

## Each request, as charged

"By the service's limits": the most its published limits let the request cost. "By its contents": the estimate. The one set aside is in bold.

| Request | By the service's limits | By its contents (estimate) | Cost | Bytes | Tokens in | Tokens out | |
|---|---:|---:|---:|---:|---:|---:|---|
| edits: "make the coin gold" #1 | **$11.62** | $3.50 | $0.428 | 151,559 | 100,000 | 9,000 | claude-opus-5-5 |
| edits: "the player falls through the bridge" #2 | **$11.62** | $3.50 | unknown | 151,698 |  |  | the answer broke off before the service said what was used |
