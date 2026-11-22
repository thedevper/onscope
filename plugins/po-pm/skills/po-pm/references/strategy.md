# Direction: the product and the business before the backlog

Read this when the ask is "where can this project go", a roadmap with no direction chosen yet, a business model or how it makes money. A roadmap built from a ranked backlog alone answers "what next" for a tool; it never says who the product is for or why anyone would pay. Work out the direction first; the backlog comes from the option the owner picks. Each practice is tagged with its source in [research.md](research.md).

## Start from what exists

- Say in a line what the project does today and for whom (often only its owner), and what it holds that others might want: its data, its workflow, its users, its speed. Those unique attributes are the raw material of every option [R-strategy-3].
- A strategy is a set of proposals: the options, the numbers' inputs and the recommendation all wait for the owner's yes. A number nobody measured is written `assumption:` with how to check it, never as a fact [R-discovery-7].

## Lay out 2 to 4 options

- Each option is a whole product and business, not a feature: who it is for, the job and the problem it solves for them, what they use today instead, why this is better, how it reaches them, how it makes money and what it costs to run. Fill one Lean Canvas per option, the problem and the customer segment worked out together, with how early adopters solve it today; leave the unfair advantage for last [R-strategy-1].
- Keep the options really different: own use (keep it a personal tool, value counted in time saved), a subscription for individuals, a B2B or team product, selling or licensing the data, a service built on it. Revenue is one-time or recurring, based on what each segment will pay for; more than one stream is fine [R-strategy-2].
- To start, pick the segment with the most pain first, then the easiest to reach, then price, then market size [R-strategy-1].
- For each option, start positioning from the alternatives a customer would use if it did not exist (often a spreadsheet, a free source or doing nothing), then what only this option has, the value that gives and the customers who care most about that value [R-strategy-3].
- Size the market from the bottom up: how many customers the channels can actually reach, times the share who would pay, times the price. A share of a large market ("1% of all traders") from an industry report is not a number [R-strategy-6].

## Survey the competitors and their prices

- List 5 to 7 alternatives: the direct competitors, the indirect ones (a spreadsheet) and the do-nothing behaviour, each with what it offers, its pricing model (free tier, per seat, per use), its price, where its paywall sits, who it targets and its weak spot, with the page and the date read [R-strategy-9] [R-strategy-18].
- Use the `research` skill at deep depth for this where it is installed, else a web search with each page read: prices change, so each one is cited and dated, and a plan to win against them goes with the list [R-strategy-18].
- Talk about price before building: in interviews ask what would be an acceptable, an expensive and a far too expensive price, to find where demand drops off; price left to the end is how most new products miss [R-strategy-5].
- With a survey, the four Van Westendorp questions (too cheap, a bargain, getting expensive, too expensive) give an acceptable price range [R-strategy-17].

## Compute the numbers in code

Write each option's inputs, every one with its source, to `docs/product/strategy/options.json` and run `pm.mjs economics docs/product/strategy/options.json`:

```json
{ "currency": "THB", "options": [
  { "name": "Pro subscription", "users": "…", "problem": "…", "model": "subscription",
    "price": { "value": 290, "source": "assumption: median of the 3 competitors' entry plans; check in 10 interviews" },
    "customers": { "value": 150, "source": "assumption: 2% of the reachable at month 12" },
    "grossMargin": { "value": 0.75, "source": "data feed and hosting quote, 2026-11" },
    "churn": { "value": 0.06, "source": "assumption: consumer subscription; check after 3 months" },
    "cac": { "value": 900, "source": "assumption: one paid post per 20 sign-ups" },
    "fixedCosts": { "value": 15000, "source": "data licence fee, per month" },
    "reachable": { "value": 7500, "source": "members of the 3 groups we can post in" },
    "conversion": { "value": 0.02, "source": "assumption" } } ] }
```

- Money is per month; rates are fractions (5% is 0.05). It prints each option's revenue, contribution per customer, LTV, LTV:CAC, months to earn back CAC, customers needed to break even, profit a month and the customers the reachable market gives; it flags what fails the bars below and lists the inputs that are assumptions, which are the first things to check [R-strategy-10].
- LTV is the gross profit a customer brings each month (price × gross margin) divided by monthly churn [R-strategy-10].
- The LTV, LTV:CAC and payback bars are for recurring revenue: for a one-off sale leave out churn and CAC, give `customers` as sales a month, and read the contribution and break-even only; for own use give only the costs and write the time saved in words [R-strategy-10].
- For a subscription, LTV should be at least 3 times CAC and CAC should come back within 12 months (the best take 5 to 7); an option far from both needs a reason or a cheaper channel [R-strategy-4].
- Quote the numbers in the strategy as the script printed them; never redo the arithmetic in prose [R-strategy-4].

## Check the legal and data-licence limits

For each option, before it is recommended, check and write down:

- Where the data comes from and whether its terms allow this use: in the EU, copying a substantial part of a database someone invested in can infringe its database right even where each fact is free, and scraping is one way to do it [R-strategy-8].
- Whether each data source's licence allows commercial use and redistribution; showing exchange data to others needs a distributor agreement and fees (Nasdaq also charges for machine use and requires a delay notice on delayed data), and those fees go into the option's fixed costs [R-strategy-13].
- Whether the product handles personal data, and on which lawful basis under the law where its users live: one of GDPR's six, or under Thailand's PDPA usually consent, given at collection in clear words [R-strategy-14] [R-strategy-15].
- Whether what is sold is regulated: selling advice about securities makes you an investment adviser who must usually register (the US publisher exclusion covers only impersonal, regular publishing not timed to market events); check the same for credit, health or legal advice where it is sold [R-strategy-16].
- A risk found here is named with its source and what would clear it (a licence, a lawyer's read, a changed data source); this page is no legal advice, and a "probably fine" is written as an assumption [R-strategy-8] [R-discovery-7].

## Name the cheapest test for each option

- Before building anything for an option, name its riskiest assumption (usually that someone will pay; Lean Canvas counts pricing among the riskiest) and the cheapest test that would show it false: a fake door (a link, a form or an ad with a price for what is not built yet), a non-working stand-in, or a person doing by hand what the product would automate [R-strategy-7] [R-strategy-1].
- A concierge test does the service by hand, openly, for 5 to 10 early users; building is the dearest way to learn, so run cheap tests first, several per hypothesis, about one a week [R-strategy-11] [R-strategy-12].
- Each test has its success line written before it runs (for example "10 of 300 visitors leave an email at 290 THB a month in 2 weeks"), a cost and a time box; a test that cannot fail is not a test [R-strategy-7] [R-discovery-7]. A test that splits traffic (an A/B on the price) is planned as [metrics.md](metrics.md) says, with its sample size and guardrail, before it starts.

## Recommend one, then the roadmap

File it at `docs/product/strategy.md`:

```markdown
# Direction: <project>
Today: <what it does, for whom> · Asked: "<the asker's words>"

| Option | For | Problem | Revenue model | Revenue/mo | LTV:CAC | Payback | Break-even | Key risk | Cheapest test |
|---|---|---|---|---|---|---|---|---|---|

Competitors and prices (read <date>): …
Legal and licence: …
Recommendation: <option>, because …; it loses if <the assumption> is false, which <test> checks by <date>.
```

- Recommend one option and say what would make you switch to another; the owner decides [R-discovery-8].
- Then build the roadmap (prioritise.md) for the chosen option: the first Now item is its cheapest test, not a feature, and the backlog holds only what that option needs [R-roadmap-5].

## Done when

The strategy names 2 to 4 options, each with its users, problem, revenue model and numbers printed by `pm.mjs economics`; a cited and dated competitor and price survey; the legal and licence risks of each; a cheap test with its success line per option; and a recommended option waiting for the owner's yes [R-strategy-1] [R-strategy-4].
