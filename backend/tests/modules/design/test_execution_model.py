from __future__ import annotations

import pytest


def _doc():
    return {
        "schema": "ddc-execution-model/1",
        "conditions": [
            {"id": "night_shift", "label": "Night shift", "factor": "1.1", "applies_to": {"rules": ["wall_ext"]}},
            {"id": "tight_site", "label": "Tight site", "factor": "1.05"},
        ],
        "chains": [
            {
                "id": "cast_in_place",
                "label": "Cast in place",
                "steps": [
                    {"id": "formwork", "label": "Formwork", "factor": "1.03"},
                    {"id": "pour", "label": "Concrete pour", "factor": "1.02"},
                ],
            }
        ],
        "methods": [{"id": "wall_method", "label": "Wall method", "factor": "1.04", "chain_ids": ["cast_in_place"]}],
        "mappings": [{"rule": "wall_ext", "method_id": "wall_method", "condition_ids": ["night_shift"]}],
        "global_conditions": ["tight_site"],
        "policy": {"mode": "preview_only"},
    }


def test_validate_execution_model_accepts_well_formed_document():
    from app.modules.design.execution_model import validate_document

    doc = validate_document(_doc())
    assert doc["schema"] == "ddc-execution-model/1"
    assert len(doc["conditions"]) == 2
    assert len(doc["methods"]) == 1


def test_validate_execution_model_rejects_unknown_method_reference():
    from app.modules.design.execution_model import ExecutionModelError, validate_document

    bad = _doc()
    bad["mappings"][0]["method_id"] = "missing_method"
    with pytest.raises(ExecutionModelError):
        validate_document(bad)


def test_preview_applies_conditions_methods_and_chain_steps():
    from app.modules.design.execution_model import preview

    result = preview(
        {
            "positions": [
                {
                    "position_id": "p1",
                    "rule": "wall_ext",
                    "ordinal": "330.001",
                    "description": "Exterior walls",
                    "cost_group": "330",
                    "quantity": "10",
                    "unit_rate": "100",
                    "total": "1000",
                }
            ]
        },
        _doc(),
    )
    row = result["rows"][0]
    assert row["execution_factor"] == "1.2620"
    assert row["adjusted_unit_rate"] == "126.1981"
    assert row["adjusted_total"] == "1261.9810"
    assert result["totals"]["delta"] == "261.9810"
