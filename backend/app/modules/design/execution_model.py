"""Execution-model schema and estimate preview.

The model adds three layers on top of rule-driven quantities:
1) site conditions (factors),
2) construction methods (factors + task chains),
3) task chains (step factors).

It does not replace estimate quantities; it derives adjusted rates/totals as a
separate preview so existing BOQ flows remain intact until explicitly adopted.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Any

_CODE = re.compile(r"^[a-z][a-z0-9_]{0,62}$")
_SCHEMA = "ddc-execution-model/1"
_ONE = Decimal("1")
_ZERO = Decimal("0")
_MONEY_QUANTUM = Decimal("0.0001")


class ExecutionModelError(ValueError):
    pass


@dataclass(frozen=True)
class _Condition:
    id: str
    label: str
    factor: Decimal
    rules: set[str]
    groups: set[str]


@dataclass(frozen=True)
class _Chain:
    id: str
    label: str
    steps: tuple[dict[str, Any], ...]


@dataclass(frozen=True)
class _Method:
    id: str
    label: str
    factor: Decimal
    chain_ids: tuple[str, ...]


def _q4(value: Any) -> Decimal:
    try:
        d = Decimal(str(value))
    except Exception:  # noqa: BLE001 - malformed values default to zero in preview
        d = _ZERO
    if not d.is_finite():
        return _ZERO
    return d.quantize(_MONEY_QUANTUM, rounding=ROUND_HALF_EVEN)


def default_document() -> dict[str, Any]:
    return {
        "schema": _SCHEMA,
        "conditions": [],
        "chains": [],
        "methods": [],
        "mappings": [],
        "global_conditions": [],
        "policy": {"mode": "preview_only"},
    }


def _fail(where: str, message: str) -> ExecutionModelError:
    return ExecutionModelError(f"{where}: {message}")


def _as_decimal(value: Any, where: str) -> Decimal:
    try:
        out = Decimal(str(value))
    except Exception as exc:  # noqa: BLE001 - malformed numbers carry context via where
        raise _fail(where, f"invalid decimal '{value}'") from exc
    if out <= 0:
        raise _fail(where, "factor must be > 0")
    return out


def _code(value: Any, where: str) -> str:
    text = str(value or "").strip()
    if not _CODE.match(text):
        raise _fail(where, "must match ^[a-z][a-z0-9_]{0,62}$")
    return text


def _codes(values: Any, where: str) -> list[str]:
    if values is None:
        return []
    if not isinstance(values, list):
        raise _fail(where, "must be a list")
    return [_code(v, f"{where}[{i}]") for i, v in enumerate(values)]


def validate_document(doc: Any) -> dict[str, Any]:
    if not isinstance(doc, dict):
        raise ExecutionModelError("document must be an object")
    if doc.get("schema") != _SCHEMA:
        raise ExecutionModelError(f"schema must be {_SCHEMA}")
    conditions = doc.get("conditions", [])
    chains = doc.get("chains", [])
    methods = doc.get("methods", [])
    mappings = doc.get("mappings", [])
    global_conditions = doc.get("global_conditions", [])
    policy = doc.get("policy", {"mode": "preview_only"})
    if not isinstance(conditions, list):
        raise _fail("conditions", "must be a list")
    if not isinstance(chains, list):
        raise _fail("chains", "must be a list")
    if not isinstance(methods, list):
        raise _fail("methods", "must be a list")
    if not isinstance(mappings, list):
        raise _fail("mappings", "must be a list")
    if not isinstance(policy, dict):
        raise _fail("policy", "must be an object")
    mode = str(policy.get("mode") or "preview_only")
    if mode not in ("preview_only", "advisory"):
        raise _fail("policy.mode", "must be preview_only or advisory")

    condition_ids: set[str] = set()
    clean_conditions: list[dict[str, Any]] = []
    for i, row in enumerate(conditions):
        where = f"conditions[{i}]"
        if not isinstance(row, dict):
            raise _fail(where, "must be an object")
        cid = _code(row.get("id"), f"{where}.id")
        if cid in condition_ids:
            raise _fail(where, f"duplicate id '{cid}'")
        condition_ids.add(cid)
        label = str(row.get("label") or "").strip()
        if not label:
            raise _fail(f"{where}.label", "required")
        factor = _as_decimal(row.get("factor", 1), f"{where}.factor")
        applies = row.get("applies_to") or {}
        if applies is not None and not isinstance(applies, dict):
            raise _fail(f"{where}.applies_to", "must be an object")
        clean_conditions.append(
            {
                "id": cid,
                "label": label,
                "factor": format(factor, "f"),
                "applies_to": {
                    "rules": _codes(applies.get("rules"), f"{where}.applies_to.rules"),
                    "cost_groups": [str(v).strip() for v in (applies.get("cost_groups") or []) if str(v).strip()],
                },
            }
        )

    chain_ids: set[str] = set()
    clean_chains: list[dict[str, Any]] = []
    for i, row in enumerate(chains):
        where = f"chains[{i}]"
        if not isinstance(row, dict):
            raise _fail(where, "must be an object")
        cid = _code(row.get("id"), f"{where}.id")
        if cid in chain_ids:
            raise _fail(where, f"duplicate id '{cid}'")
        chain_ids.add(cid)
        label = str(row.get("label") or "").strip()
        if not label:
            raise _fail(f"{where}.label", "required")
        steps = row.get("steps")
        if not isinstance(steps, list) or not steps:
            raise _fail(f"{where}.steps", "must be a non-empty list")
        clean_steps: list[dict[str, Any]] = []
        for si, step in enumerate(steps):
            swhere = f"{where}.steps[{si}]"
            if not isinstance(step, dict):
                raise _fail(swhere, "must be an object")
            sid = _code(step.get("id"), f"{swhere}.id")
            slabel = str(step.get("label") or "").strip()
            if not slabel:
                raise _fail(f"{swhere}.label", "required")
            sf = _as_decimal(step.get("factor", 1), f"{swhere}.factor")
            clean_steps.append({"id": sid, "label": slabel, "factor": format(sf, "f")})
        clean_chains.append({"id": cid, "label": label, "steps": clean_steps})

    method_ids: set[str] = set()
    clean_methods: list[dict[str, Any]] = []
    for i, row in enumerate(methods):
        where = f"methods[{i}]"
        if not isinstance(row, dict):
            raise _fail(where, "must be an object")
        mid = _code(row.get("id"), f"{where}.id")
        if mid in method_ids:
            raise _fail(where, f"duplicate id '{mid}'")
        method_ids.add(mid)
        label = str(row.get("label") or "").strip()
        if not label:
            raise _fail(f"{where}.label", "required")
        mf = _as_decimal(row.get("factor", 1), f"{where}.factor")
        mids = _codes(row.get("chain_ids"), f"{where}.chain_ids")
        missing_chain = [c for c in mids if c not in chain_ids]
        if missing_chain:
            raise _fail(f"{where}.chain_ids", f"unknown chain ids: {', '.join(missing_chain)}")
        clean_methods.append({"id": mid, "label": label, "factor": format(mf, "f"), "chain_ids": mids})

    clean_mappings: list[dict[str, Any]] = []
    seen_rule: set[str] = set()
    for i, row in enumerate(mappings):
        where = f"mappings[{i}]"
        if not isinstance(row, dict):
            raise _fail(where, "must be an object")
        rule = _code(row.get("rule"), f"{where}.rule")
        if rule in seen_rule:
            raise _fail(where, f"duplicate rule mapping '{rule}'")
        seen_rule.add(rule)
        method_id = row.get("method_id")
        if method_id is not None:
            method_id = _code(method_id, f"{where}.method_id")
            if method_id not in method_ids:
                raise _fail(f"{where}.method_id", f"unknown method '{method_id}'")
        conds = _codes(row.get("condition_ids"), f"{where}.condition_ids")
        unknown = [c for c in conds if c not in condition_ids]
        if unknown:
            raise _fail(f"{where}.condition_ids", f"unknown condition ids: {', '.join(unknown)}")
        clean_mappings.append({"rule": rule, "method_id": method_id, "condition_ids": conds})

    clean_globals = _codes(global_conditions, "global_conditions")
    unknown_global = [c for c in clean_globals if c not in condition_ids]
    if unknown_global:
        raise _fail("global_conditions", f"unknown condition ids: {', '.join(unknown_global)}")

    return {
        "schema": _SCHEMA,
        "conditions": clean_conditions,
        "chains": clean_chains,
        "methods": clean_methods,
        "mappings": clean_mappings,
        "global_conditions": clean_globals,
        "policy": {"mode": mode},
    }


def _compiled(doc: dict[str, Any]) -> tuple[dict[str, _Condition], dict[str, _Chain], dict[str, _Method], dict[str, dict[str, Any]], set[str]]:
    conditions = {
        row["id"]: _Condition(
            id=row["id"],
            label=row["label"],
            factor=Decimal(str(row["factor"])),
            rules=set((row.get("applies_to") or {}).get("rules") or []),
            groups=set((row.get("applies_to") or {}).get("cost_groups") or []),
        )
        for row in doc.get("conditions") or []
    }
    chains = {
        row["id"]: _Chain(id=row["id"], label=row["label"], steps=tuple(row.get("steps") or []))
        for row in doc.get("chains") or []
    }
    methods = {
        row["id"]: _Method(
            id=row["id"],
            label=row["label"],
            factor=Decimal(str(row["factor"])),
            chain_ids=tuple(row.get("chain_ids") or ()),
        )
        for row in doc.get("methods") or []
    }
    mapping = {row["rule"]: row for row in (doc.get("mappings") or [])}
    global_conditions = set(doc.get("global_conditions") or [])
    return conditions, chains, methods, mapping, global_conditions


def _condition_applies(c: _Condition, *, rule: str, group: str) -> bool:
    if not c.rules and not c.groups:
        return True
    return (rule in c.rules) or (group in c.groups)


def _rule_factor(
    *,
    rule: str,
    cost_group: str,
    mapping: dict[str, Any] | None,
    conditions: dict[str, _Condition],
    chains: dict[str, _Chain],
    methods: dict[str, _Method],
    global_conditions: set[str],
) -> tuple[Decimal, dict[str, Any]]:
    factor = _ONE
    breakdown: dict[str, Any] = {"base": "1", "conditions": [], "method": None, "chains": []}
    condition_ids = set(global_conditions)
    if mapping:
        condition_ids |= set(mapping.get("condition_ids") or [])
    for cid in sorted(condition_ids):
        c = conditions.get(cid)
        if c is None or not _condition_applies(c, rule=rule, group=cost_group):
            continue
        factor *= c.factor
        breakdown["conditions"].append({"id": c.id, "label": c.label, "factor": format(c.factor, "f")})
    method_id = (mapping or {}).get("method_id")
    if method_id:
        m = methods.get(method_id)
        if m is not None:
            factor *= m.factor
            breakdown["method"] = {"id": m.id, "label": m.label, "factor": format(m.factor, "f")}
            for chain_id in m.chain_ids:
                ch = chains.get(chain_id)
                if ch is None:
                    continue
                chain_factor = _ONE
                steps: list[dict[str, Any]] = []
                for step in ch.steps:
                    sf = Decimal(str(step.get("factor", "1")))
                    chain_factor *= sf
                    steps.append({"id": step.get("id"), "label": step.get("label"), "factor": format(sf, "f")})
                factor *= chain_factor
                breakdown["chains"].append(
                    {"id": ch.id, "label": ch.label, "factor": format(chain_factor, "f"), "steps": steps}
                )
    breakdown["factor"] = format(_q4(factor), "f")
    return factor, breakdown


def preview(summary: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    """Apply the execution model to estimate summary rows as a non-destructive preview."""
    doc = validate_document(doc)
    conditions, chains, methods, mappings, global_conditions = _compiled(doc)
    rows = summary.get("positions") or []
    out_rows: list[dict[str, Any]] = []
    base_total = _ZERO
    adjusted_total = _ZERO
    for row in rows:
        qty = _q4(row.get("quantity") or 0)
        unit_rate = _q4(row.get("unit_rate") or 0)
        base_line = _q4(row.get("total") or (qty * unit_rate))
        base_total += base_line
        rule = str(row.get("rule") or "")
        cost_group = str(row.get("cost_group") or "")
        f, breakdown = _rule_factor(
            rule=rule,
            cost_group=cost_group,
            mapping=mappings.get(rule),
            conditions=conditions,
            chains=chains,
            methods=methods,
            global_conditions=global_conditions,
        )
        adjusted_rate = _q4(unit_rate * f) if unit_rate > 0 else _ZERO
        adjusted_line = _q4(qty * adjusted_rate) if adjusted_rate > 0 else _ZERO
        adjusted_total += adjusted_line
        out_rows.append(
            {
                "position_id": row.get("position_id"),
                "rule": rule,
                "ordinal": row.get("ordinal"),
                "description": row.get("description"),
                "quantity": format(qty, "f"),
                "unit_rate": format(unit_rate, "f"),
                "total": format(base_line, "f"),
                "execution_factor": format(_q4(f), "f"),
                "adjusted_unit_rate": format(adjusted_rate, "f"),
                "adjusted_total": format(adjusted_line, "f"),
                "breakdown": breakdown,
            }
        )
    delta = _q4(adjusted_total - base_total)
    return {
        "schema": "ddc-execution-preview/1",
        "policy": doc.get("policy") or {"mode": "preview_only"},
        "totals": {
            "base": format(base_total, "f"),
            "adjusted": format(adjusted_total, "f"),
            "delta": format(delta, "f"),
        },
        "rows": out_rows,
    }
