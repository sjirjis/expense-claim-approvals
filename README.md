# Expense claim approvals

Staff expense claims with one status, one owner and a full history, instead of an email thread.

**[Try the live demo](https://plumline-claims-demo.steven-cc4.workers.dev)** (a two-minute narrated video is at the top of the page)

[![The demo's main screen](screenshots/desktop.png)](https://plumline-claims-demo.steven-cc4.workers.dev)

## The problem

A receipt gets emailed in, and then nobody is sure who has it.

## What it does

- Every claim shows its status and who has it now
- Claims over $500 need two approvals, and nobody can approve their own
- Flags missing receipts and receipts that were used before
- If email fails, the decision is still saved, and waiting messages are sent once when it comes back
- Keeps a history that can't be edited, plus a summary and a spreadsheet download

## What is real and what is simulated

The business is made up. Each visitor gets a private copy of the data, erased after about a day.

| Part | State |
|---|---|
| Claims, rules, roles, history, summary, CSV download | Real |
| Email | Simulated: an on-screen inbox, with a switch to make it fail |
| Payment | Simulated. No money moves |
| Sign-in | None. A role switch stands in for it, and the server still checks every action against that role |
| Receipts | Sample drawings. No uploads |

## How it is built

- `public/shared.js`: the rules and role checks, used by both the page and the server
- `src/worker.js`: the requests, with safe handling when two people act at once
- `schema.sql`: the database, which itself refuses edits to history rows

## Run it

Needs [Node.js](https://nodejs.org) 22 or newer.

```
npm install
npm start
```

Then open http://localhost:4360.

## Test it

The browser tests use Microsoft Edge. Stop the running copy first.

```
npm test
```

## More

[See my other demos](https://stevenjirjisportfolio-d30rdy6d3p.live-website.com/) or [find me on Upwork](https://www.upwork.com/freelancers/~01fefd062f114e8558).
