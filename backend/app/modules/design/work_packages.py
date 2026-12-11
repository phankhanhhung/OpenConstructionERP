"""Work packages over IFC elements with method templates, option combinations, and resource plan."""

from __future__ import annotations

import json
import re
import uuid
from decimal import Decimal
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import delete, select

from . import estimate as est_mod
from . import rules
from .models import (
    DesignExecutionModel,
    DesignRevision,
    DesignWorkPackage,
    DesignWorkPackageResource,
)

_CODE = re.compile(r"^[a-z][a-z0-9_]{0,62}$")
_SKILL_LEVEL = {"basic": 1, "competent": 2, "expert": 3}
_BASES = ("length_m", "area_m2", "volume_m3", "weight_kg", "count")
_UNIT_KIND = ("person", "crew", "team")
_METHOD_MODE = {"1", "3"}


def _slug(name: str) -> str:
    t = re.sub(r"[^a-z0-9]+", "_", name.strip().casefold()).strip("_")
    return t[:63] if t else "work_package"


def _q4(value: Any) -> Decimal:
    return est_mod.q4(value or 0)


def _code(value: Any, where: str) -> str:
    text = str(value or "").strip()
    if not _CODE.match(text):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"{where}: invalid code format")
    return text


def _validate_selector(sel: Any) -> dict[str, Any]:
    if not isinstance(sel, dict) or not sel:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "selector must be a non-empty object")
    unknown = [k for k in sel if k not in rules.SELECT_KEYS]
    if unknown:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"selector has unknown keys: {', '.join(unknown)}")
    if "key_matches" in sel:
        try:
            re.compile(sel["key_matches"])
        except re.error as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"selector.key_matches: {exc}") from exc
    return sel


def _validate_method(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "method must be an object")
    mid = _code(value.get("id"), "method.id")
    label = str(value.get("label") or "").strip()
    if not label:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "method.label is required")
    factor = _q4(value.get("factor", 1))
    if factor <= 0:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "method.factor must be > 0")
    mode = str(value.get("mode") or "3").strip()
    if mode not in _METHOD_MODE:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "method.mode must be 1|3")
    chains = value.get("chains") or []
    if not isinstance(chains, list):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "method.chains must be a list")
    clean_chains: list[dict[str, Any]] = []
    for i, c in enumerate(chains):
        if not isinstance(c, dict):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"method.chains[{i}] must be an object")
        cid = _code(c.get("id"), f"method.chains[{i}].id")
        clabel = str(c.get("label") or "").strip()
        if not clabel:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"method.chains[{i}].label is required")
        steps = c.get("steps") or []
        if not isinstance(steps, list) or not steps:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"method.chains[{i}].steps must be non-empty")
        clean_steps: list[dict[str, Any]] = []
        chain_factor = Decimal("1")
        for si, s in enumerate(steps):
            if not isinstance(s, dict):
                raise HTTPException(
                    status.HTTP_422_UNPROCESSABLE_CONTENT, f"method.chains[{i}].steps[{si}] must be an object"
                )
            sid = _code(s.get("id"), f"method.chains[{i}].steps[{si}].id")
            slabel = str(s.get("label") or "").strip()
            if not slabel:
                raise HTTPException(
                    status.HTTP_422_UNPROCESSABLE_CONTENT, f"method.chains[{i}].steps[{si}].label is required"
                )
            sf = _q4(s.get("factor", 1))
            if sf <= 0:
                raise HTTPException(
                    status.HTTP_422_UNPROCESSABLE_CONTENT, f"method.chains[{i}].steps[{si}].factor must be > 0"
                )
            chain_factor *= sf
            clean_steps.append({"id": sid, "label": slabel, "factor": est_mod.dstr(sf)})
        clean_chains.append(
            {"id": cid, "label": clabel, "factor": est_mod.dstr(est_mod.q4(chain_factor)), "steps": clean_steps}
        )
    components = value.get("components") or []
    if not isinstance(components, list):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "method.components must be a list")
    clean_components: list[dict[str, Any]] = []
    for i, comp in enumerate(components):
        where = f"method.components[{i}]"
        if not isinstance(comp, dict):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"{where} must be an object")
        cid = _code(comp.get("id"), f"{where}.id")
        clabel = str(comp.get("label") or "").strip()
        if not clabel:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"{where}.label is required")
        opts = comp.get("options")
        if not isinstance(opts, list) or not opts:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"{where}.options must be non-empty")
        clean_opts: list[dict[str, str]] = []
        seen_opt: set[str] = set()
        for oi, opt in enumerate(opts):
            owhere = f"{where}.options[{oi}]"
            if not isinstance(opt, dict):
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"{owhere} must be an object")
            oid = _code(opt.get("id"), f"{owhere}.id")
            if oid in seen_opt:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"{owhere}.id is duplicated")
            seen_opt.add(oid)
            olabel = str(opt.get("label") or "").strip()
            if not olabel:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"{owhere}.label is required")
            of = _q4(opt.get("factor", 1))
            if of <= 0:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"{owhere}.factor must be > 0")
            clean_opts.append({"id": oid, "label": olabel, "factor": est_mod.dstr(of)})
        selected = str(comp.get("selected_option_id") or clean_opts[0]["id"]).strip()
        if selected not in seen_opt:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"{where}.selected_option_id is unknown")
        clean_components.append(
            {
                "id": cid,
                "label": clabel,
                "required": bool(comp.get("required", True)),
                "selected_option_id": selected,
                "options": clean_opts,
            }
        )
    if mode == "1" and not clean_components:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "method.components is required when mode=1")
    return {
        "id": mid,
        "label": label,
        "factor": est_mod.dstr(factor),
        "mode": mode,
        "components": clean_components,
        "chains": clean_chains,
    }


def _validate_skills(values: Any, where: str) -> list[dict[str, str]]:
    if values is None:
        return []
    if not isinstance(values, list):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"{where} must be a list")
    out: list[dict[str, str]] = []
    for i, row in enumerate(values):
        if not isinstance(row, dict):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"{where}[{i}] must be an object")
        code = str(row.get("skill_code") or "").strip()
        if not code:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"{where}[{i}].skill_code is required")
        level = str(row.get("min_level") or "competent").strip()
        if level not in _SKILL_LEVEL:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, f"{where}[{i}].min_level must be basic|competent|expert"
            )
        out.append({"skill_code": code, "min_level": level})
    return out


def _validate_conditions(values: Any) -> list[str]:
    if values is None:
        return []
    if not isinstance(values, list):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "condition_ids must be a list")
    out: list[str] = []
    for i, v in enumerate(values):
        out.append(_code(v, f"condition_ids[{i}]"))
    return out


def _validate_estimate_rules(values: Any) -> list[str]:
    if values is None:
        return []
    if not isinstance(values, list):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "estimate_rules must be a list")
    return [_code(v, f"estimate_rules[{i}]") for i, v in enumerate(values)]


def validate_work_package_document(doc: dict[str, Any], *, default_code_from_name: bool = True) -> dict[str, Any]:
    name = str(doc.get("name") or "").strip()
    if not name:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "name is required")
    code = str(doc.get("code") or "").strip()
    code = _slug(name) if not code and default_code_from_name else _code(code, "code")
    if code and not _CODE.match(code):
        code = _slug(code)
    if not code:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "code is required")
    selector = _validate_selector(doc.get("selector"))
    method = _validate_method(doc.get("method") or {})
    return {
        "code": code,
        "name": name,
        "selector": selector,
        "method": method,
        "required_skills": _validate_skills(doc.get("required_skills"), "required_skills"),
        "estimate_rules": _validate_estimate_rules(doc.get("estimate_rules")),
        "condition_ids": _validate_conditions(doc.get("condition_ids")),
        "metadata": doc.get("metadata") if isinstance(doc.get("metadata"), dict) else {},
    }


async def _latest_revision(session, project_id: uuid.UUID) -> DesignRevision | None:
    q = (
        select(DesignRevision)
        .where(DesignRevision.project_id == project_id, DesignRevision.status.in_(("published", "shared")))
        .order_by((DesignRevision.status == "published").desc(), DesignRevision.number.desc())
        .limit(1)
    )
    return (await session.execute(q)).scalar_one_or_none()


async def _selected_elements(session, project_id: uuid.UUID, selector: dict[str, Any]):
    rev = await _latest_revision(session, project_id)
    if rev is None or rev.bim_model_id is None:
        return rev, []
    elements = await est_mod.load_elements(session, rev.bim_model_id)
    return rev, rules.select(elements, selector)


def _quantity_snapshot(elements: list[rules.Element]) -> dict[str, Any]:
    sums = {k: Decimal("0") for k in _BASES}
    present = {k: 0 for k in _BASES}
    for e in elements:
        for k in _BASES:
            v = e.quantities.get(k)
            if v is None:
                continue
            d = _q4(v)
            sums[k] += d
            present[k] += 1
    return {
        "elements": len(elements),
        "ifc_classes": sorted({e.ifc_class for e in elements if e.ifc_class}),
        "sums": {k: est_mod.dstr(sums[k]) for k in _BASES},
        "present_counts": present,
    }


async def create_work_package(session, project_id: uuid.UUID, body: dict[str, Any]) -> DesignWorkPackage:
    doc = validate_work_package_document(body)
    exists = (
        await session.execute(
            select(DesignWorkPackage).where(DesignWorkPackage.project_id == project_id, DesignWorkPackage.code == doc["code"])
        )
    ).scalar_one_or_none()
    if exists is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Work package code '{doc['code']}' already exists")
    rev, selected = await _selected_elements(session, project_id, doc["selector"])
    row = DesignWorkPackage(
        project_id=project_id,
        code=doc["code"],
        name=doc["name"],
        selector=doc["selector"],
        method=doc["method"],
        required_skills=doc["required_skills"],
        estimate_rules=doc["estimate_rules"],
        condition_ids=doc["condition_ids"],
        revision_id=rev.id if rev is not None else None,
        metadata_={**doc["metadata"], "selection": _quantity_snapshot(selected)},
    )
    session.add(row)
    await session.flush()
    return row


async def bootstrap_ifc_packages(
    session, project_id: uuid.UUID, template: dict[str, Any] | None = None
) -> list[DesignWorkPackage]:
    """Create one work package per IFC class from the latest design revision."""
    rev = await _latest_revision(session, project_id)
    if rev is None or rev.bim_model_id is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No revision with BIM model to build work packages from")
    elements = await est_mod.load_elements(session, rev.bim_model_id)
    classes = sorted({e.ifc_class for e in elements if e.ifc_class})
    if not classes:
        return []
    method = _validate_method(
        (template or {}).get("method")
        or {"id": "default_method", "label": "Default method", "factor": "1", "mode": "3", "components": [], "chains": []}
    )
    required_skills = _validate_skills((template or {}).get("required_skills"), "required_skills")
    condition_ids = _validate_conditions((template or {}).get("condition_ids"))
    existing = {
        r.code
        for r in (
            await session.execute(select(DesignWorkPackage.code).where(DesignWorkPackage.project_id == project_id))
        ).scalars()
    }
    out: list[DesignWorkPackage] = []
    for ifc_class in classes:
        code = _slug(ifc_class.replace("Ifc", ""))
        raw = code
        n = 2
        while code in existing:
            code = f"{raw}_{n}"
            n += 1
        existing.add(code)
        selector = {"ifc_class": [ifc_class]}
        selected = rules.select(elements, selector)
        row = DesignWorkPackage(
            project_id=project_id,
            code=code,
            name=ifc_class,
            selector=selector,
            method=method,
            required_skills=required_skills,
            estimate_rules=[],
            condition_ids=condition_ids,
            revision_id=rev.id,
            metadata_={"selection": _quantity_snapshot(selected), "bootstrap": {"source": "ifc_class"}},
        )
        session.add(row)
        out.append(row)
    await session.flush()
    return out


async def update_work_package(session, project_id: uuid.UUID, work_package_id: uuid.UUID, body: dict[str, Any]) -> DesignWorkPackage:
    row = (
        await session.execute(
            select(DesignWorkPackage).where(
                DesignWorkPackage.project_id == project_id, DesignWorkPackage.id == work_package_id
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Work package not found")
    doc = validate_work_package_document(body)
    clash = (
        await session.execute(
            select(DesignWorkPackage).where(
                DesignWorkPackage.project_id == project_id,
                DesignWorkPackage.code == doc["code"],
                DesignWorkPackage.id != work_package_id,
            )
        )
    ).scalar_one_or_none()
    if clash is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Work package code '{doc['code']}' already exists")
    rev, selected = await _selected_elements(session, project_id, doc["selector"])
    row.code = doc["code"]
    row.name = doc["name"]
    row.selector = doc["selector"]
    row.method = doc["method"]
    row.required_skills = doc["required_skills"]
    row.estimate_rules = doc["estimate_rules"]
    row.condition_ids = doc["condition_ids"]
    row.revision_id = rev.id if rev is not None else None
    row.metadata_ = {**doc["metadata"], "selection": _quantity_snapshot(selected)}
    await session.flush()
    return row


async def list_work_packages(session, project_id: uuid.UUID) -> list[DesignWorkPackage]:
    return list(
        (
            await session.execute(
                select(DesignWorkPackage)
                .where(DesignWorkPackage.project_id == project_id)
                .order_by(DesignWorkPackage.code.asc())
            )
        ).scalars()
    )


async def delete_work_package(session, project_id: uuid.UUID, work_package_id: uuid.UUID) -> None:
    row = (
        await session.execute(
            select(DesignWorkPackage).where(
                DesignWorkPackage.project_id == project_id, DesignWorkPackage.id == work_package_id
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Work package not found")
    await session.execute(delete(DesignWorkPackage).where(DesignWorkPackage.id == work_package_id))


def _validate_assignment(row: dict[str, Any]) -> dict[str, Any]:
    kind = str(row.get("unit_kind") or "").strip()
    if kind not in _UNIT_KIND:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "unit_kind must be person|crew|team")
    rid = row.get("resource_id")
    resource_id = None
    if rid is not None:
        try:
            resource_id = uuid.UUID(str(rid))
        except ValueError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "resource_id is not a valid UUID") from exc
    label = str(row.get("label") or "").strip()
    if not label and resource_id is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "label is required when resource_id is missing")
    role = str(row.get("role") or "").strip()
    headcount = _q4(row.get("headcount", 1))
    if headcount <= 0:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "headcount must be > 0")
    allocation = int(row.get("allocation_percent", 100))
    if allocation <= 0 or allocation > 1000:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "allocation_percent must be 1..1000")
    level = str(row.get("required_level") or "competent").strip()
    if level not in _SKILL_LEVEL:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "required_level must be basic|competent|expert")
    required_skills = _validate_skills(row.get("required_skills"), "required_skills")
    return {
        "unit_kind": kind,
        "resource_id": resource_id,
        "label": label,
        "role": role,
        "headcount": est_mod.dstr(headcount),
        "allocation_percent": allocation,
        "required_level": level,
        "required_skills": required_skills,
        "metadata": row.get("metadata") if isinstance(row.get("metadata"), dict) else {},
    }


async def set_assignments(
    session, project_id: uuid.UUID, work_package_id: uuid.UUID, assignments: list[dict[str, Any]]
) -> list[DesignWorkPackageResource]:
    wp = (
        await session.execute(
            select(DesignWorkPackage).where(
                DesignWorkPackage.project_id == project_id, DesignWorkPackage.id == work_package_id
            )
        )
    ).scalar_one_or_none()
    if wp is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Work package not found")
    clean = [_validate_assignment(a) for a in assignments]
    await session.execute(delete(DesignWorkPackageResource).where(DesignWorkPackageResource.work_package_id == work_package_id))
    rows: list[DesignWorkPackageResource] = []
    for a in clean:
        r = DesignWorkPackageResource(
            project_id=project_id,
            work_package_id=work_package_id,
            unit_kind=a["unit_kind"],
            resource_id=a["resource_id"],
            label=a["label"],
            role=a["role"],
            headcount=a["headcount"],
            allocation_percent=a["allocation_percent"],
            required_level=a["required_level"],
            required_skills=a["required_skills"],
            metadata_=a["metadata"],
        )
        session.add(r)
        rows.append(r)
    await session.flush()
    return rows


async def list_assignments(session, project_id: uuid.UUID, work_package_id: uuid.UUID) -> list[DesignWorkPackageResource]:
    return list(
        (
            await session.execute(
                select(DesignWorkPackageResource)
                .where(
                    DesignWorkPackageResource.project_id == project_id,
                    DesignWorkPackageResource.work_package_id == work_package_id,
                )
                .order_by(DesignWorkPackageResource.id.asc())
            )
        ).scalars()
    )


async def eligibility_report(session, project_id: uuid.UUID, work_package_id: uuid.UUID) -> dict[str, Any]:
    wp = (
        await session.execute(
            select(DesignWorkPackage).where(
                DesignWorkPackage.project_id == project_id, DesignWorkPackage.id == work_package_id
            )
        )
    ).scalar_one_or_none()
    if wp is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Work package not found")
    assignments = await list_assignments(session, project_id, work_package_id)
    from app.modules.resources.models import Resource, ResourceSkill, Skill

    res_ids = [a.resource_id for a in assignments if a.resource_id is not None]
    resources: dict[uuid.UUID, Any] = {}
    skill_rows: list[tuple[Any, Any]] = []
    if res_ids:
        resources = {
            r.id: r
            for r in (await session.execute(select(Resource).where(Resource.id.in_(res_ids)))).scalars()
        }
        skill_rows = (
            await session.execute(
                select(ResourceSkill, Skill)
                .join(Skill, Skill.id == ResourceSkill.skill_id)
                .where(ResourceSkill.resource_id.in_(res_ids))
            )
        ).all()
    by_resource: dict[uuid.UUID, dict[str, str]] = {}
    for rs, sk in skill_rows:
        by_resource.setdefault(rs.resource_id, {})[sk.code] = rs.level
    package_required = _validate_skills(wp.required_skills, "required_skills")
    out_rows: list[dict[str, Any]] = []
    for a in assignments:
        required = [*package_required, *_validate_skills(a.required_skills, "required_skills")]
        missing: list[dict[str, str]] = []
        if a.resource_id is not None:
            got = by_resource.get(a.resource_id, {})
            for rq in required:
                have = got.get(rq["skill_code"])
                if have is None or _SKILL_LEVEL.get(have, 0) < _SKILL_LEVEL[rq["min_level"]]:
                    missing.append({"skill_code": rq["skill_code"], "min_level": rq["min_level"], "have": have or ""})
        eligible = a.resource_id is None or not missing
        res = resources.get(a.resource_id) if a.resource_id is not None else None
        out_rows.append(
            {
                "assignment_id": str(a.id),
                "unit_kind": a.unit_kind,
                "resource_id": str(a.resource_id) if a.resource_id else None,
                "resource_name": res.name if res is not None else a.label,
                "role": a.role,
                "required_level": a.required_level,
                "eligible": eligible,
                "missing_skills": missing,
            }
        )
    return {
        "work_package_id": str(work_package_id),
        "required_skills": package_required,
        "assignments": out_rows,
        "eligible_count": sum(1 for r in out_rows if r["eligible"]),
        "ineligible_count": sum(1 for r in out_rows if not r["eligible"]),
    }


def _method_factor(method: dict[str, Any], conditions_factor: Decimal = Decimal("1")) -> Decimal:
    factor = _q4(method.get("factor", 1)) * conditions_factor
    for comp in method.get("components") or []:
        selected = str(comp.get("selected_option_id") or "").strip()
        for opt in comp.get("options") or []:
            if str(opt.get("id") or "").strip() == selected:
                factor *= _q4(opt.get("factor", 1))
                break
    for chain in method.get("chains") or []:
        for step in chain.get("steps") or []:
            factor *= _q4(step.get("factor", 1))
    return est_mod.q4(factor)


async def preview(session, project_id: uuid.UUID, work_package_id: uuid.UUID) -> dict[str, Any]:
    wp = (
        await session.execute(
            select(DesignWorkPackage).where(
                DesignWorkPackage.project_id == project_id, DesignWorkPackage.id == work_package_id
            )
        )
    ).scalar_one_or_none()
    if wp is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Work package not found")
    rev, selected = await _selected_elements(session, project_id, wp.selector or {})
    estimate = await est_mod.summary(session, project_id)
    positions = estimate.get("positions") or []
    governed = {str(r) for r in (wp.estimate_rules or [])}
    scope_positions = [p for p in positions if not governed or p.get("rule") in governed]
    base = sum((_q4(p.get("total")) for p in scope_positions), Decimal("0"))
    cond_factor = Decimal("1")
    if wp.condition_ids:
        em = (
            await session.execute(select(DesignExecutionModel).where(DesignExecutionModel.project_id == project_id))
        ).scalar_one_or_none()
        if em is not None:
            conds = {c.get("id"): c for c in (em.body or {}).get("conditions", []) if isinstance(c, dict)}
            for cid in wp.condition_ids:
                c = conds.get(cid)
                if c is not None:
                    cond_factor *= _q4(c.get("factor", 1))
    factor = _method_factor(wp.method or {}, cond_factor)
    adjusted = est_mod.q4(base * factor)
    return {
        "work_package_id": str(work_package_id),
        "revision_id": str(rev.id) if rev is not None else None,
        "selection": _quantity_snapshot(selected),
        "method_factor": est_mod.dstr(factor),
        "base_total": est_mod.dstr(base),
        "adjusted_total": est_mod.dstr(adjusted),
        "delta_total": est_mod.dstr(est_mod.q4(adjusted - base)),
        "positions_covered": len(scope_positions),
        "estimate_rules": list(governed),
    }


def to_dict(wp: DesignWorkPackage) -> dict[str, Any]:
    return {
        "id": str(wp.id),
        "project_id": str(wp.project_id),
        "code": wp.code,
        "name": wp.name,
        "selector": wp.selector,
        "method": wp.method,
        "required_skills": wp.required_skills,
        "estimate_rules": wp.estimate_rules,
        "condition_ids": wp.condition_ids,
        "revision_id": str(wp.revision_id) if wp.revision_id else None,
        "metadata": wp.metadata_ or {},
    }


def assignment_to_dict(row: DesignWorkPackageResource) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "work_package_id": str(row.work_package_id),
        "unit_kind": row.unit_kind,
        "resource_id": str(row.resource_id) if row.resource_id else None,
        "label": row.label,
        "role": row.role,
        "headcount": row.headcount,
        "allocation_percent": row.allocation_percent,
        "required_level": row.required_level,
        "required_skills": row.required_skills or [],
        "metadata": row.metadata_ or {},
    }


def _extract_json_object(text: str) -> dict[str, Any] | None:
    stripped = text.strip()
    if not stripped:
        return None
    for candidate in (stripped, *re.findall(r"```(?:json)?\s*(\{.*?\})\s*```", stripped, re.DOTALL)):
        try:
            data = json.loads(candidate)
        except Exception:
            continue
        if isinstance(data, dict):
            return data
    return None


async def suggest_method_template(
    session,
    project_id: uuid.UUID,
    user_id: uuid.UUID,
    *,
    instruction: str,
    selected_work_package_ids: list[uuid.UUID],
    selected_element_keys: list[str] | None = None,
) -> dict[str, Any]:
    """Suggest one method template from selected work packages + optional element selection."""
    ins = instruction.strip()
    if not ins:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "instruction is required")
    if not selected_work_package_ids:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "selected_work_package_ids is required")
    rows = list(
        (
            await session.execute(
                select(DesignWorkPackage).where(
                    DesignWorkPackage.project_id == project_id, DesignWorkPackage.id.in_(selected_work_package_ids)
                )
            )
        ).scalars()
    )
    if not rows:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No selected work package found")

    from .brief_api import resolve_ai
    from app.modules.ai.ai_client import AI_CALL_ERRORS, ai_error_message, call_ai
    from app.core.i18n import get_locale, with_response_language

    resolved = await resolve_ai(session, user_id, editor=True)
    if resolved is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "No AI provider configured for this user")
    provider, api_key, model = resolved

    selection: dict[str, Any] = {"selected_element_keys": selected_element_keys or []}
    if selected_element_keys:
        rev = await _latest_revision(session, project_id)
        if rev is not None and rev.bim_model_id is not None:
            elements = await est_mod.load_elements(session, rev.bim_model_id)
            selected_keys = set(selected_element_keys)
            chosen = [e for e in elements if e.key in selected_keys]
            selection["selected_elements"] = _quantity_snapshot(chosen)

    context = {
        "project_id": str(project_id),
        "selected_work_packages": [
            {
                "id": str(r.id),
                "code": r.code,
                "name": r.name,
                "selector": r.selector or {},
                "method": r.method or {},
                "required_skills": r.required_skills or [],
                "estimate_rules": r.estimate_rules or [],
                "condition_ids": r.condition_ids or [],
                "selection_snapshot": ((r.metadata_ or {}).get("selection") or {}),
            }
            for r in rows
        ],
        "ui_selection": selection,
    }

    system = with_response_language(
        "You are a construction method template editor for OpenConstructionERP. "
        "Return STRICT JSON only. "
        "Output schema: {"
        '"method":{"id":string,"label":string,"factor":number|string,"mode":"1"|"3","components":[{"id":string,"label":string,"required":boolean,"selected_option_id":string,"options":[{"id":string,"label":string,"factor":number|string}]}],"chains":[{"id":string,"label":string,"steps":[{"id":string,"label":string,"factor":number|string}]}]},'
        '"patch_notes":[string],'
        '"warnings":[string]'
        "}. "
        "Use realistic factor values (>0). Keep ids lowercase snake_case."
    )
    prompt = (
        "User instruction:\n"
        f"{ins}\n\n"
        "Selection context JSON:\n"
        f"{json.dumps(context, ensure_ascii=False)}\n\n"
        "Produce one method template that can be applied across selected work packages."
    )
    try:
        raw, tokens = await call_ai(
            provider=provider,
            api_key=api_key,
            system=system,
            prompt=prompt,
            max_tokens=1800,
            model=model,
        )
    except AI_CALL_ERRORS as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, ai_error_message(exc, get_locale())) from exc

    payload = _extract_json_object(raw)
    if payload is None or not isinstance(payload.get("method"), dict):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "AI reply did not contain a valid method JSON object",
        )
    method = _validate_method(payload["method"])
    return {
        "method": method,
        "patch_notes": [str(x) for x in (payload.get("patch_notes") or []) if str(x).strip()],
        "warnings": [str(x) for x in (payload.get("warnings") or []) if str(x).strip()],
        "usage": {"provider": provider, "model": model, "tokens": int(tokens or 0)},
    }
