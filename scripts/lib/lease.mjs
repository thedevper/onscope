// #962: the one `--force-with-lease` form onscope lets a worker's push carry, read by scripts/broker.mjs (LEASE, the
// worker's own lease that runs unasked) and skills/master/scripts/lib/approve.mjs (mergePush, the pushes an earlier
// merge order carries), so the two never read a lease differently. Bare, or `=<ref>:<object id>` (#914), where the ref
// must be the branch pushed (leaseNames): a lease of another ref leaves the pushed one unguarded. No bare `=<ref>`
// (its value is read from a remote-tracking ref the push may not match), no empty value (must not exist), no ref as
// the value. A file of its own: the broker runs on import, and approve.mjs is too heavy for the broker's start.
export const LEASE_FLAG = String.raw`--force-with-lease(?:=(?<lr>[\w./-]+):[0-9a-fA-F]{7,64})?`;
// True when a lease's ref (`lr`, undefined for a bare --force-with-lease) names `branch`.
export const leaseNames = (lr, branch) => lr === undefined || lr.replace(/^refs\/heads\//, '') === branch;
