# Keep historical replay off the live scan path

Every `/cbb` invocation rebuilt fresh inputs, ratings and errors, simulated the requested games, and then additionally ran roughly 6,000+ **historical** 4,000-draw simulations to populate validation metadata. The same work repeated for each date in the precomputed slate. It never affected any current game's forecast or recommendation. `cbb.learning` already performs this historical replay daily.

The live request now reads only the historical diagnostic metrics from the daily report, with explicit source timestamp and model-version matching. Missing, malformed or older-version diagnostics remain unavailable instead of blocking live predictions or pretending to validate the current version. There is no cache of predictions, ratings, residual pools, injury data, lineups or prices: these still refresh and rebuild for every command, and fresh current-game simulations remain mandatory. The daily holdout evaluation is unchanged.

This removes millions of unrelated historical draws from the critical path, giving late availability updates less time to become stale and reducing timeout risk. No wall-clock speedup factor, probability improvement or unchanged archive hash is claimed: new runs still have their actual timestamps and diagnostic provenance. The forecast snapshot's mathematical inputs and simulation protocol are unchanged. Betting rules, 300,000 fresh draws per game and prospective grading remain in place.

Tests cover matching diagnostics, source timestamps, rejection of older-version metrics, malformed/missing files and existing CBB/CFB/routing/delivery regressions. No Discord messages are sent by validation.
