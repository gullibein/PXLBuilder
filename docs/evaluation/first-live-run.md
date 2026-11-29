# The first live evaluation run: setup, checks, and the run

**Not approved yet.** Nothing in this file has been done with a real key. Steps 1 to 6 spend nothing. Step 7
is the run, and it waits for an explicit go-ahead.

The settings given for it:

| Setting | Value | Where it is set |
| --- | --- | --- |
| Model | Claude Opus 5.5 (`claude-opus-5-5`) | The runner's default |
| Cases | The nine proposed (10 requests by a person's count) | The runner's default |
| Most that may be spent | $35 | `--limit=35` |
| Another model after a refusal | Off | The runner's default (on only with `--with-fallback`) |
| Figure set aside for each request | By the service's own limits: $11.62 for a request to Opus | The runner's default (the estimate only with `--reserve=contents`) |
| Where | Your own computer | |
| Second ceiling | A workspace made for this at Anthropic, with a $35 monthly spend limit and a key of its own | Steps 3 and 4 |

Two ceilings, each covering what the other cannot. The runner's: no request is sent that could take the run
past $35 by the provider's published limits and prices. The provider's: the workspace's own spend limit, which
the provider enforces whatever this program does. Neither is a reason to loosen the other.

What to expect: the runner sends a request to Opus only while $11.62 of the limit is left, so **at most about
$23.38 is really spent**, and by the builds on record that is six to nine of the nine cases. Cases the limit
does not reach are reported as not run. That is the intended behaviour, not a failure.

---

## 1. Get the code and install

    git fetch origin claude/trusting-carson-2kvonz
    git checkout claude/trusting-carson-2kvonz
    git pull
    npm install

Node 22 is what this was tested with. No build step is needed.

## 2. Rehearse (no key, no model, nothing spent)

    node scripts/evaluate-live.mjs --rehearse

The whole run, asked of a stand-in that the command starts on your machine. It needs no key (one in the
environment is not passed on). Expect:

- a line beginning `A REHEARSAL. No model is asked`;
- the check before the run: two lines saying each model "takes in at most 1,000,000 tokens";
- the nine cases, each with a running total;
- a last line like `The stand-in answered 30 requests (2 about a model, 28 for an answer). No model was asked.`

It writes `docs/evaluation/runs/rehearsal-<date>-claude-opus-5-5/` (the repository does not keep it). Open
`report.md` there to see the form the real report will have. The amounts in it are arithmetic on made-up
counts. If the rehearsal fails, stop here and send what it printed.

## 3. Make the workspace and set its limit (Anthropic's Console)

You need to be an admin of the organization: "Only organization admins can create workspaces."

1. Open `https://platform.claude.com/settings/workspaces`.
2. Click **Create workspace**. Give it a name that says what it is for (for example `pxlbuilder-evaluation`),
   pick a colour, and click **Create workspace** again to finish.
3. Open `https://platform.claude.com/settings/spend-limits`.
4. Under **Workspace limits**, choose the new workspace in the dropdown.
5. Next to **Monthly spend limit** click **Set limit**, enter `35`, and save.

Do not use the Default Workspace for this. Anthropic's page: "A spend limit on the default workspace might not
count or stop some usage in that workspace."

**Check before going on:**

- The Workspaces page lists the new workspace.
- The Spend limits page, with the new workspace chosen, shows a monthly spend limit of $35.
- If the organization pays with prepaid credit: open `https://platform.claude.com/settings/billing`. In
  **Credit balance**, the auto-reload button reads **Set up auto-reload** (it is off). If it reads **Manage
  auto-reload**, it is on: click it, then **Turn off**, then **Turn off** again. Turn it back on after the
  run if you want it.

What Anthropic's pages do not say, so that it is not assumed: the smallest limit that can be set; whether a
workspace's limit is counted by the calendar month; how promptly it acts once reached. A workspace made for
this has no earlier use, so the first two do not matter here. The third is why the workspace limit is a second
line and not the first.

## 4. Make the key

1. Open `https://platform.claude.com/settings/keys`.
2. Click **Create key**.
3. Name it (for example `pxlbuilder-evaluation-run-1`).
4. Expiration: choose **1 day**. The key then stops working by itself, whatever else happens.
5. Scope it to the new workspace. (Anthropic's page says a key can be scoped "to a specific workspace" when
   it is made; it does not give the control's label.)
6. Create it and copy the key. It is shown once.

Use this key for the run and for nothing else. Do not paste it into a chat, a file in the repository, or a
command line.

**Check before going on:** the API keys page lists the key against the new workspace, not the Default one.

## 5. Check the prices (two minutes, by eye)

Open `https://platform.claude.com/docs/en/about-claude/pricing` and compare with what the runner uses. Run
`node scripts/evaluate-live.mjs` (it prints the plan and sends nothing) and read its `Model:` line.

| | The runner uses (US$ per million tokens) |
| --- | --- |
| Claude Opus 5.5, input | 4 |
| Claude Opus 5.5, written to the five-minute cache | 5 (1.25 times input) |
| Claude Opus 5.5, written to the one-hour cache | 8 (twice input) |
| Claude Opus 5.5, read from cache | 0.20 |
| Claude Opus 5.5, output | 20 |
| Claude Haiku 5.5, prompt up to 100,000 tokens: input / output | 0.10 / 0.50 |
| Claude Haiku 5.5, prompt over 100,000 tokens: input / output | 0.50 / 2.50 |
| Run in the United States only | 1.1 times, on everything |

And on `https://platform.claude.com/docs/en/build-with-claude/context-windows`: Claude Opus 5.5 takes in
1,000,000 tokens and writes at most 128,000.

They agreed on 2026-11-29. **If any price on the page is higher than in the table, do not run**: say which,
and the price in the code is corrected first.

## 6. The check before the run (the key is used; no request for an answer; nothing spent)

In the terminal you will run from, put the key in the environment without it being kept in the shell's
history. In bash or zsh:

    read -s ANTHROPIC_API_KEY
    export ANTHROPIC_API_KEY

(Type or paste the key after the first line and press Enter. Nothing is shown.) In PowerShell 7:
`$env:ANTHROPIC_API_KEY = Read-Host -MaskInput`.

Then:

    node scripts/evaluate-live.mjs --preflight

This asks the service one question about each of the two models the run uses ("what do you say of this
model"). No model is run for it. Expect:

    Requests, and the key with them, go to https://api.anthropic.com and nowhere else.
    The check before the run (a question about each model; no model is run for it):
      Claude Opus 5.5: the key is accepted and may use it. The service says it takes in at most 1,000,000 tokens and writes at most 128,000: no more than the spending limit was worked out on (1,000,000).
      Claude Haiku 5.5: the key is accepted and may use it. The service says it takes in at most 1,000,000 tokens ...
    The check only: no request for an answer was sent, and nothing was spent.

It shows that the key is accepted, that the new workspace may use both models, and that the service itself
names the limit the $11.62 rests on. If the service named a larger figure the run would refuse to start.

One thing said plainly: Anthropic's pages do not state in words that this question is free. It runs no model,
and the price list has no price for it.

It cannot show that the workspace's spend limit works. Nothing can, without spending up to it.

## 7. The run — only after it has been approved

    node scripts/evaluate-live.mjs --limit=35 --go

It prints the plan, makes the same check as step 6, and then runs the cases in order. It takes a while: each
new game is two to four requests of up to several minutes each.

**While it runs**

- One request is in flight at a time. After each, a line gives the running total, for example
  `known $2.140 = at most $2.14 of the $35.00 limit`.
- A request whose cost cannot be known (the connection broke while it was being answered) is counted at what
  was set aside for it, $11.62, and shown as `unknown at most $11.62`. That is the runner being strict, not
  the amount charged.
- The quick model's few lines before each new game are given up after 25 seconds if they have not come. If
  that happens the request is counted as unknown at $1.10, though it will have cost a fraction of a cent.
- To stop it: Ctrl+C. A request in flight at that moment is still charged by the service. The report and the
  spending are kept after every case, so what was finished is on record.

**How it ends**

- All cases done, or: `Stopped at the spending limit: a request was not sent`, with the remaining cases under
  "Not run".
- If the workspace's own limit acts first: `Stopped: the provider's own spending limit has been reached`.
- Nothing is asked twice. A request that fails is reported as failed.

**What it writes**, in `docs/evaluation/runs/<date>-claude-opus-5-5/`:

- `report.md`: each case judged, then the spending: known, unknown, requests turned away without charge, cases
  not run, cases cut short, and every request with both figures and what it cost;
- `spending.json`: the same figures for a program;
- `<case>.with-history.pxlproj.json` for each case: the game and how it was made. It opens in the app.

None of them holds the key (each is searched for one before it is written).

## 8. Afterwards

1. Delete the key: `https://platform.claude.com/settings/keys`, **Delete** (permanent). `unset ANTHROPIC_API_KEY`
   and close the terminal.
2. Compare the report's total with the workspace's cost at `https://platform.claude.com/cost` (and
   `https://platform.claude.com/usage`). The provider's figures can lag by up to a day. The provider's figure
   is the last word; a difference is worth reporting.
3. Send back the folder from step 7 (or commit it to the branch). The review of the results comes before any
   further batch.

---

## What was confirmed about requests in flight

The question asked: does the runner send one request at a time, or set aside the most every concurrent request
can cost before any of them is sent? **Both.**

- **By the flow, one at a time.** The quick model's lines are waited for before the build is asked; each
  further round (an answer sent back with its problem, a game built in two parts) is asked after the one
  before it; the runner waits for every answer to be read to its end before the next request of a case, and
  runs cases one after another. The one overlap there can be: the quick model's lines given up after 25
  seconds while the service is still writing them. That request's $1.10 stays set aside (it is in flight, then
  unknown) while the build is asked.
- **By the meter, whatever the flow does.** A request's figure is set aside in the same step that decides
  whether it may leave; there is no moment between the two in which another request could be let through.
  Tested: five requests started at the same instant with a limit that covers two; two reach the network, three
  never do, and what is set aside never passes the limit. And a request given up by us while it is being
  answered counts at its figure.

## What the $35 rests on

In full in `docs/engine-architecture-proposal.md` §36.7. In short: the prices in the table above being the
provider's on the day; the provider enforcing its published limits (1,000,000 tokens in, `max_tokens` out); a
request it turns away with an error not being charged (its billing page says so); and what it reports as used
being what it charges. The workspace limit of step 3 is there for whatever those do not cover.
