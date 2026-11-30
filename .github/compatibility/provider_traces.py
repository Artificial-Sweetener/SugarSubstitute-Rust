"""Join reviewed source expressions to their suppliers and assertion-level host receipts."""

from collections import defaultdict


def checkpoint_receipts(checkpoint, cases, focused=()):
    """Keep a case result separate from evidence that the named checkpoint ran."""
    evidence = {}
    for name, case in cases.items():
        if case["contract"] != checkpoint["contract"]:
            continue
        sites = [
            site
            for site in case["current_assertion_sites"]
            if site["assertion"].startswith(checkpoint["assertion"])
        ]
        if len(sites) != 1:
            raise ValueError(f"Expected one matching assertion in {name}: {checkpoint}")
        site = sites[0]
        runs = {}
        for target, receipt in case["runs"].items():
            steps = [
                step
                for step in receipt.get("reached_assertions", ())
                if step["file"] == case["source"]
            ]
            hits = [
                step["result"]
                for step in steps
                if step.get("expression")
                and step["expression"]["assertion"] == site["assertion"]
                and step["expression"]["line"] == site["line"]
            ]
            identified = bool(hits) or all(step.get("expression") for step in steps)
            runs[target] = {
                "case_status": receipt["status"],
                "shard": receipt["shard"],
                "checkpoint_results": (
                    hits if "trace" in receipt and identified else None
                ),
            }
            if "trace" in receipt:
                runs[target]["trace"] = receipt["trace"]
        evidence[name] = {
            "source": case["source"],
            **site,
            "runs": runs,
            "focused_runs": focused_checkpoints(
                {"contract": checkpoint["contract"], "expression": site["assertion"]},
                (
                    run
                    for run in focused
                    if run["scenario"] == name and run["source"] == case["source"]
                ),
            ),
        }
    if not evidence:
        raise ValueError(f"No installed case for {checkpoint}")
    return evidence


def focused_checkpoints(checkpoint, runs):
    """Retain the trace and exact as-run expectation for each host that exercised this scenario."""
    evidence = []
    for run in runs:
        if run["contract"] != checkpoint["contract"]:
            continue
        steps = [
            step for step in run.get("assertions", ()) if step["file"] == run["source"]
        ]
        if "expression" in checkpoint:
            reached = [
                step
                for step in steps
                if step.get("expression")
                and step["expression"]["unique_in_file"]
                and step["expression"]["assertion"] == checkpoint["expression"]
            ]
            identified = bool(reached) or all(
                step.get("expression")
                and (
                    step["expression"]["assertion"] != checkpoint["expression"]
                    or step["expression"]["unique_in_file"]
                )
                for step in steps
            )
        else:
            reached = [
                step for step in steps if step["assertion"] == checkpoint["title"]
            ]
            identified = True
        evidence.append(
            {
                **{k: v for k, v in run.items() if k != "assertions"},
                "reached": reached if "trace" in run and identified else None,
            }
        )
    return evidence


def reviewed_sites(by_expression, source, kind, selection):
    """Select every original span, optionally splitting repeated syntax by qualified source line."""
    if isinstance(selection, str):
        return by_expression[source, kind, selection]
    expression = selection["expression"]
    required = set(selection["lines"])
    sites = [
        site
        for site in by_expression[source, kind, expression]
        if site["line"] in required
    ]
    if not required or {site["line"] for site in sites} != required:
        raise ValueError(
            f"Missing reviewed source lines: {source} {expression} {sorted(required)}"
        )
    return sites


def reconcile_providers(reviews, observations, cases, pending_statuses, focused=()):
    """Resolve exact observations and retain every original span and historical classification."""
    by_expression = defaultdict(list)
    for site in observations:
        by_expression[site["source"], site["kind"], site["expression"]].append(site)
    outcomes = {}
    for review in reviews:
        outcome = review["outcome"]
        if outcome in outcomes:
            raise ValueError(f"Duplicate provider review: {outcome}")
        outcomes[outcome] = dict(review)
        outcomes[outcome]["installed_evidence"] = [
            checkpoint_receipts(check, cases, focused)
            for check in review.get("checkpoints", ())
        ]
        for check in review.get("focused_assertions", ()):
            outcomes[outcome].setdefault("focused_evidence", {})[check["title"]] = (
                focused_checkpoints(check, focused)
            )
        for source, kinds in review["consumers"].items():
            for kind, expressions in kinds.items():
                for expression in expressions:
                    sites = reviewed_sites(by_expression, source, kind, expression)
                    if not sites:
                        raise ValueError(
                            f"Missing reviewed source: {source} {expression}"
                        )
                    for site in sites:
                        if site["provider_status"] not in pending_statuses:
                            raise ValueError(
                                f"Overlapping provider attribution: {site}"
                            )
                        site["original_provider_status"] = site["provider_status"]
                        site["provider_status"] = review["provider_status"]
                        site["investigation_key"] = outcome
                        site["evidence"] = review["supplier"]
                        site["reviewed_outcome"] = outcome
    return outcomes
