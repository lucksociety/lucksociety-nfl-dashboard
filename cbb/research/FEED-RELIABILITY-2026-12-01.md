# Expired release redirect repair

Production daily learning run 46690800901 failed while refreshing the current SportsDataverse college-basketball parquet: GitHub's release redirect returned `HTTP 618: jwt:expired`. The failure was in `sources.download_frame`, before evaluation or forecast collection; it was not a model-fit failure.

Release downloads now request a unique cache-busting URL with `Cache-Control: no-cache`. Bounded retries return to the original public GitHub release URL to obtain a new redirect for expired JWTs, throttling, transient server failures and network timeouts. A real 404 is still surfaced immediately so the existing current-archive-missing rule remains correct. Failed refreshes do not silently substitute an old current-season dataset. Parquet validation precedes an atomic cache-file replacement, preserving the previous validated cache after an invalid or failed download.

Four regressions cover the observed HTTP 618 then success, unique original retry URLs, 404 behavior, bounded failures/invalid parquet preserving the cache, and existing historical-cache reuse. The fix is transport-only; it changes no ratings, simulations, prices, model probabilities or betting rules.

Changes to the data-source module now trigger daily evaluation as well as precomputed forecast rebuilding. A live current-season download validated 3,288 rows and all nine requested columns after this repair. The production daily job must also pass before the failure is considered recovered.
