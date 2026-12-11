from __future__ import annotations

import pytest


def _doc():
    return {
        "name": "Exterior walls package",
        "selector": {"ifc_class": ["IfcWall"], "type_key_prefix": ["wall/ext"]},
        "method": {
            "id": "cast_wall",
            "label": "Cast in place wall",
            "factor": "1.1",
            "mode": "3",
            "components": [
                {
                    "id": "formwork_system",
                    "label": "Formwork system",
                    "required": True,
                    "selected_option_id": "steel_panel",
                    "options": [
                        {"id": "plywood", "label": "Plywood", "factor": "1.00"},
                        {"id": "steel_panel", "label": "Steel panel", "factor": "1.05"},
                    ],
                }
            ],
            "chains": [
                {
                    "id": "wall_chain",
                    "label": "Wall chain",
                    "steps": [
                        {"id": "formwork", "label": "Formwork", "factor": "1.03"},
                        {"id": "pour", "label": "Pour", "factor": "1.02"},
                    ],
                }
            ],
        },
        "required_skills": [{"skill_code": "scaffold_cert", "min_level": "competent"}],
        "estimate_rules": ["wall_ext", "finishes"],
        "condition_ids": ["night_shift"],
    }


def test_validate_work_package_document_normalizes_payload():
    from app.modules.design.work_packages import validate_work_package_document

    doc = validate_work_package_document(_doc())
    assert doc["code"] == "exterior_walls_package"
    assert doc["method"]["id"] == "cast_wall"
    assert doc["method"]["mode"] == "3"
    assert doc["required_skills"][0]["skill_code"] == "scaffold_cert"


def test_validate_work_package_document_rejects_bad_selector():
    from fastapi import HTTPException

    from app.modules.design.work_packages import validate_work_package_document

    bad = _doc()
    bad["selector"] = {"unknown": ["x"]}
    with pytest.raises(HTTPException):
        validate_work_package_document(bad)


def test_validate_work_package_document_accepts_key_in_selector():
    from app.modules.design.work_packages import validate_work_package_document

    doc = _doc()
    doc["selector"] = {"key_in": ["2fA81", "2fA82"]}
    out = validate_work_package_document(doc)
    assert out["selector"]["key_in"] == ["2fA81", "2fA82"]


def test_method_factor_multiplies_method_and_chain_steps():
    from app.modules.design.work_packages import _method_factor

    method = _doc()["method"]
    factor = _method_factor(method)
    assert str(factor) == "1.2134"


def test_validate_work_package_document_rejects_bad_method_mode():
    from fastapi import HTTPException
    from app.modules.design.work_packages import validate_work_package_document

    bad = _doc()
    bad["method"]["mode"] = "2"
    with pytest.raises(HTTPException):
        validate_work_package_document(bad)


def test_validate_work_package_document_requires_components_for_mode_1():
    from fastapi import HTTPException
    from app.modules.design.work_packages import validate_work_package_document

    bad = _doc()
    bad["method"]["mode"] = "1"
    bad["method"]["components"] = []
    with pytest.raises(HTTPException):
        validate_work_package_document(bad)


def test_extract_json_object_accepts_fenced_json():
    from app.modules.design.work_packages import _extract_json_object

    text = 'Here:\n```json\n{"method":{"id":"m1","label":"A","factor":1}}\n```'
    data = _extract_json_object(text)
    assert data is not None
    assert data["method"]["id"] == "m1"
