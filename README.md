# Hiring review chatbot

Reviews resumes for an Excel & Cost Accountant role at a metals distributor. AI reads out facts with citations. Fixed rules in code calculate every score, gate and rank. People make the decisions.

Built with Next.js, React and TypeScript, on Node.js and SQLite.

## Run it

Needs Node.js 24 or later and an account with one AI provider.

```sh
npm ci
cp .env.example .env        # then fill in the settings below
npm run build
npm start                   # or `npm run dev` while making changes
```

Open http://localhost:3000.

With Docker:

```sh
docker build -t hiring-review .
docker run -p 8000:8000 --env-file .env -v hiring-review:/data -e DATA_DIR=/data hiring-review
```

The container runs in production mode, so `APP_PASSWORD` is required and sign-in needs HTTPS (`localhost` also works in most browsers).

## Settings

| Variable | Needed | Purpose |
|---|---|---|
| `AI_PROVIDER` | No | `anthropic` (default), `bedrock` or `openai` |
| `AI_MODEL` | For OpenAI | Claude defaults to Opus 5.6. For OpenAI, name a model that supports structured outputs. |
| `ANTHROPIC_API_KEY` | For `anthropic` | |
| `OPENAI_API_KEY` | For `openai` | |
| `BEDROCK_REGION` | For `bedrock` | For example `us-east-1` |
| `AWS_BEARER_TOKEN_BEDROCK`, `BEDROCK_AWS_PROFILE` or `BEDROCK_USE_INSTANCE_ROLE=true` | One, for `bedrock` | The machine's default AWS profile is never used |
| `APP_PASSWORD` | When deployed | Password for the whole app |
| `AI_REQUESTS_PER_MINUTE` | If the account limit is low | New AWS accounts can allow as few as 10. Without it, the app waits and retries when told to slow down. |
| `DATA_DIR` | No | Database and uploads. Use a persistent volume when deployed. |
| `AI_CONCURRENCY`, `MAX_FILE_MB`, `MAX_FILES` | No | Limits: 6, 10 and 500 |

Claude Opus 5.6 requires the provider to keep requests for 30 days. On Bedrock, that retention must be turned on for the AWS account.

## How it works

```
PDF -> text -> AI extracts facts -> code checks quotes -> code scores -> ranking
       |                                                       |
       +-> could not be read (never scored)                    +-> Q&A, evidence, Excel export
```

| Folder | Job | Uses AI |
|---|---|---|
| `src/server/ingest` | Reads PDFs, finds hidden text, masks contact details | No |
| `src/server/extraction` | Asks for facts, then checks each quote against the resume | Yes |
| `src/server/scoring` | Tenure, ratings, points, gates, ranking | No |
| `src/server/qa` | Answers questions and checks citations | Yes |
| `src/app/api`, `src/server/http.ts` | API, sign-in and request checks | No |
| `src/app`, `src/components`, `src/client` | Pages | No |

`src/server/scoring` cannot import AI code; a test enforces this.

## Accuracy

- The AI's answer format has no field for points, ratings, gates or rank.
- A quote that is not in the resume is dropped and earns nothing. The candidate is flagged for review.
- "Physical products" and "services only" must each be shown by words in the same job. An employer's name or industry is not enough for either. Without such words, the rating is at most Maybe.
- Batch questions on a scored criterion are answered by code from every resume's verified facts. Other batch questions check each resume separately. Both state how many were reviewed and how many could not be assessed.

## Bias and safety

- Name, email, phone, address and stated personal details are removed before the extraction that feeds scoring. Pattern matching can miss an unusual format. Photos are never sent.
- A last name is used only to order ties, as the rules require.
- Questions that sort people by age, gender, nationality or similar traits are declined.
- Resume text is passed to the AI as data. Instruction-like, tiny, off-page and small white text is flagged for a person.

## Turning checks and gates off

The standard rules are the default. On the **Scoring** page a reviewer can turn off any of the three scored checks and the two gates, or go back to the standard rules in one click.

- A check that is off adds no points and a gate that is off no longer affects the order. Ratings and evidence stay visible.
- Everyone is scored again by code, without AI. The choice applies to every reviewer.
- The home page, ranking, candidate pages, ranking answers and Excel export all say when the rules have been changed.
- At least one scored check stays on. The 12-month minimum and the zero points for vendor AP are fixed.

## How unclear rules are applied

| Case | Treatment |
|---|---|
| Accounting degree not finished | Gate unverified |
| PivotTables or lookups, but not both | Gate unverified |
| Macros or VBA without saying what was built | Gate unverified |
| Year-only dates | Counts if the shortest possible tenure is 12 months, excluded if the longest is under 12, otherwise at most Maybe |
| Missing dates | At most Maybe |
| "Processed invoices" with no direction | No for customer invoicing, Maybe for vendor AP, flagged |
| Skill listed without a job | No points, flagged |
| Bachelor's in another field plus accounting study | Documented mismatch, flagged in the explanation |
| Vendor AP | Same 12-month rule as scored criteria |

## Large batches

- Every list loads 50 rows at a time. The ranking is stored in order in the database, so opening a page does not score everyone again.
- Search, filters and totals run on the server. Batch answers count everyone and name up to 200 people for each label.
- Each resume still needs its own AI call, so `MAX_FILES` is 500 by default. For very large use, move from SQLite and one server to PostgreSQL and separate workers.
- After a change to the scoring code, raise `SCORING_VERSION` in `src/server/reviews.ts`. Everyone is then scored again at the next start, without AI.

## Tests

No AI account is needed. Page tests use Chrome and the built app.

```sh
npm test                                  # rules, API, PDF reading and safety
npm run build && npm run test:e2e         # pages, layout and accessibility
npm run evaluate -- <resume folder> <answer key.json> --runs 2
```

The last command uses the real AI and compares it with a hand-checked answer key.

## Making a change

1. Work on a branch and add a test for the change.
2. Run `npm run types`, `npm run lint`, `npm run format` and the tests.
3. Open a pull request. `.github/workflows/checks.yml` repeats these checks, scans the dependencies and builds the image.

A change to a prompt or model also needs `npm run evaluate`, because the tests use a stand-in AI. Security notes are in [SECURITY.md](SECURITY.md).

## Limits

- Scanned resumes are listed as unreadable, and the original can be opened. There is no OCR.
- Small white text is only flagged, because it is often an ordinary heading on a dark background.
- The app runs as one process with one shared password. Shortlist, name and theme are kept in each reviewer's browser.

## Next

OCR marked as such, a larger hand-checked answer key, and separate reviewer accounts.
