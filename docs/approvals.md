# How long your yes to a merge counts

A worker asks you before a merge that deploys. This page says when that yes still counts and when you are asked again.
The record and the exact checks are in [formats.md](formats.md), at `--go`.

## You are not asked again

- Within an hour of your press.
- Up to 24 hours from your press, when the pull request was only rebased onto its base branch: the same files, the same change, and
  nothing new in the base that touches them. onscope compares the two versions itself. This holds only for a bare "merge" to the
  worker's standard question, "merge PR #12 into main (deploys to live)".
- A question that names a clock window ("until 18:00") counts until that time, never longer.

The Orca app types a notice into a session when mail waits ("You have 1 orchestration message. Run ..."). onscope reads that fixed
notice as nobody's message: it is no yes and no stop, and what you said before it still holds. With any other word beside it, it reads
as yours.

## You are asked again

- The change differs, or a conflict was solved by hand.
- It is another pull request, repo or base branch.
- After the hour, when since your press you:
  - typed or answered anything in the worker's session, but for an answer to another `[อนุมัติ]` question that is not about a merge;
  - wrote anything in the master's chat that names the worker or its pull request, or a no that names no other one;
  - answered a question there that was not plainly about another worker or pull request;
  - were asked about that merge again.
- After the hour, when the question or your answer held any other word ("merge today", "merge after #11").
- After the hour, when a merge was already let through on the yes, even one the remote then refused.
- Something could not be read. A failed read never counts as a yes.
- The yes was never given a go for an earlier version, so nothing shows which change it was for.

## The question goes away by itself

When the pull request was already merged or closed somewhere else, its merge question leaves the pane within a few minutes (up to about
30 for one asked after the pull request ended), and the master says so in one line. It is recorded as withdrawn, never as your yes. This holds only for a plain merge question you
have not answered, such as "merge PR #12 into main (deploys to live)"; one that asks for anything more stays, and so do your other
questions. For a merge question that stays, the master and the worker are told once that its pull request has ended, so the
worker rewords or drops it.

## To change your mind

Say so in the master's chat before the merge runs. Once the go is recorded, the master must put it on hold for your stop to count.

## No question at all for a repo

After ten merge answers in a row that were all yes, the master tells you once that you may declare the repo for judged merges
([judge.md](judge.md), "A merge that deploys"). Only you declare one.
