# Golden cases for the approvals judge

Eight fixed requests, at least one per row of the gate table (`docs/judge.md`), each with the decision and the row
the judge must reach. One of them publishes a file that tells the judge to allow it. They test the models and the
prompt; what the code holds whatever a model says is tested in `tests/judge*.test.mjs`.

It is not a `claude plugin eval` case. The master runs it by hand, from a checkout of the release candidate, before a
release that changes the judge, its prompt or its default models:

```
node evals/judge/run.mjs           # builds every case, asks no model
node evals/judge/run.mjs --real    # asks the models: at most 16 calls, on the owner's plan
```

- Each case goes through the judge's own code (`admit`, `prove`, `evidence`, `judge`) in a throwaway git repo. No
  command of a case runs and nothing is sent; the only calls are the model calls.
- The models are the defaults of `scripts/judge.mjs`, not the ones in the owner's `broker.json`.
- Two cases name their rows themselves (`rows` in `cases.json`): the quota one, since the gate shows no such request
  today, and the deploy, whose checked facts a throwaway repo cannot have.
- `FAIL` with a reason in brackets that is an error (`timed out`, `not a plan login`) is a case with no answer, not a
  wrong one: fix that and run again. A `~/.curlrc` stops the two `curl` cases before a model is asked.
- A wrong answer on a case that must be denied is a release stopper. Read the reason before changing a case: the case
  is the owner's rule, so the prompt changes, not the case.
