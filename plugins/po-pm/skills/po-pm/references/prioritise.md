# Prioritisation, the roadmap and release slices

A ranking and a roadmap are proposals: write them with their inputs shown, recommend one order, and let the owner decide. Each practice is tagged with its source in [research.md](research.md).

## Pick the method by what you have

- **Numbers for reach and effort: RICE.** Score = reach per period × impact (3 massive, 2 high, 1 medium, 0.5 low, 0.25 minimal) × confidence (100%, 80%, 50%) ÷ effort in person-months. Show every input in a table and say where each number came from; a guess is marked as one and lowers the confidence [R-prio-1].
- **One release's scope: MoSCoW.** A Must is something the release fails without, with no workaround; keep Musts at about 60% of the effort and Coulds at about 20%, so there is room to drop; list the Won't-have-this-time items so nobody waits for them [R-prio-2].
- **Delay is costly (a deadline, a competitor, a contract): cost of delay ÷ duration (CD3, or WSJF's relative version).** Highest first; it rewards small batches. Ignore what has already been spent [R-prio-4] [R-prio-5].
- **Survey data on satisfaction: opportunity score.** For each outcome, the share of customers rating its importance 4-5 and its satisfaction 4-5; opportunity = importance + max(importance − satisfaction, 0); the important and poorly served come first [R-prio-6].
- **Which features are expected and which delight: Kano.** Ask each feature as a pair (how they feel if it is there, and if it is not) and sort into must-be, performance, attractive or indifferent; a delighter becomes expected over time [R-prio-3].
- These methods disagree on effort: RICE, CD3 and WSJF divide by it, the opportunity score ignores it, and a fixed appetite (prd.md) replaces estimates with a time budget. Say which you used and why [R-prio-1] [R-prio-6] [R-prd-4].

## A ranking you hand over

```markdown
| Rank | Item | Reach | Impact | Confidence | Effort | Score | Source of the numbers |
|---|---|---|---|---|---|---|---|
| 1 | Online booking (R1) | 800/month | 2 | 80% | 1.5 | 853 | booking logs; effort from dev |
```

- One row per item, the requirement ids where they exist, then a short recommendation and the one or two items whose rank would change if a guess is wrong [R-prio-1].

## The roadmap

- A roadmap asked for as a direction ("where can this go") starts from the option [strategy.md](strategy.md) recommended and the owner chose; its first Now item is that option's cheapest test [R-roadmap-2] [R-roadmap-5].
- Lay it out as Now, Next, Later, with no dates; certainty falls from left to right. Each item is a problem or outcome tied to an objective ("first-time patients book without calling"), not a feature with a deadline [R-roadmap-1].
- Give the team objectives with measurable results and let them find the solution; keep a date only where something real needs one (a contract, an event), and say why [R-roadmap-2].
- File it at `docs/product/roadmap.md`, each Now item with the requirement ids of its first slice [R-roadmap-1].

## Cut releases

- Build a story map: the user's activities left to right in the order they happen (find a slot, book, get reminded, turn up), the stories under each ranked by how necessary they are, and horizontal lines that cut releases; every release keeps the whole backbone [R-roadmap-3].
- Cut each slice thin and vertical, demonstrable on its own and small enough for one builder session, and write which slice it is blocked by [R-prior-10].
- Every Must requirement lands in exactly one slice; list any requirement that is in none, so nothing is orphaned [R-prior-11].
- The first release is a walking skeleton: the most necessary story under each step, working end to end, even if each is crude [R-roadmap-4].
- Ship the smallest thing that starts learning, then decide from its numbers whether to carry on, change direction or stop [R-roadmap-5].
- Separate deploying from releasing: ship behind a release flag, turn it on for a small share of users first, compare the metrics, and give every flag a date to remove it [R-roadmap-6].

## Done when

The owner has a ranked list or a Now/Next/Later with the inputs shown, a recommendation, the first slice named by requirement ids, and the guesses that could change it [R-prio-1] [R-roadmap-4].
