"""Work-package endpoints for IFC grouping, method binding and resource assignment."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import HTTPException, status
from pydantic import BaseModel

from app.dependencies import SessionDep

from .auth import PrincipalDep, require_project
from . import work_packages as wp


class WorkPackageBody(BaseModel):
    document: dict[str, Any]


class AssignmentsBody(BaseModel):
    assignments: list[dict[str, Any]]


class BootstrapBody(BaseModel):
    template: dict[str, Any] | None = None


class TemplateAssistBody(BaseModel):
    instruction: str
    selected_work_package_ids: list[uuid.UUID]
    selected_element_keys: list[str] | None = None


def register(router, can_accept) -> None:
    async def manager(principal, project_id: uuid.UUID, session) -> None:
        from app.modules.projects.models import Project

        await require_project(principal, project_id, session)
        if principal.via_link:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Work packages are managed in the ERP")
        project = await session.get(Project, project_id)
        if not await can_accept(session, principal.user_id, project):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only a project manager may change work packages")

    @router.get("/projects/{project_id}/work-packages")
    async def list_work_packages(project_id: uuid.UUID, principal: PrincipalDep, session: SessionDep):
        await require_project(principal, project_id, session)
        rows = await wp.list_work_packages(session, project_id)
        return {"items": [wp.to_dict(r) for r in rows], "total": len(rows)}

    @router.post("/projects/{project_id}/work-packages", status_code=status.HTTP_201_CREATED)
    async def create_work_package(
        project_id: uuid.UUID, body: WorkPackageBody, principal: PrincipalDep, session: SessionDep
    ):
        await manager(principal, project_id, session)
        row = await wp.create_work_package(session, project_id, body.document)
        await session.commit()
        return wp.to_dict(row)

    @router.post("/projects/{project_id}/work-packages/bootstrap-ifc", status_code=status.HTTP_201_CREATED)
    async def bootstrap_work_packages(
        project_id: uuid.UUID, body: BootstrapBody | None, principal: PrincipalDep, session: SessionDep
    ):
        await manager(principal, project_id, session)
        rows = await wp.bootstrap_ifc_packages(session, project_id, (body.template if body else None))
        await session.commit()
        return {"items": [wp.to_dict(r) for r in rows], "total": len(rows)}

    @router.put("/projects/{project_id}/work-packages/{work_package_id}")
    async def update_work_package(
        project_id: uuid.UUID,
        work_package_id: uuid.UUID,
        body: WorkPackageBody,
        principal: PrincipalDep,
        session: SessionDep,
    ):
        await manager(principal, project_id, session)
        row = await wp.update_work_package(session, project_id, work_package_id, body.document)
        await session.commit()
        return wp.to_dict(row)

    @router.delete("/projects/{project_id}/work-packages/{work_package_id}", status_code=status.HTTP_204_NO_CONTENT)
    async def delete_work_package(
        project_id: uuid.UUID, work_package_id: uuid.UUID, principal: PrincipalDep, session: SessionDep
    ):
        await manager(principal, project_id, session)
        await wp.delete_work_package(session, project_id, work_package_id)
        await session.commit()

    @router.get("/projects/{project_id}/work-packages/{work_package_id}/preview")
    async def preview_work_package(
        project_id: uuid.UUID, work_package_id: uuid.UUID, principal: PrincipalDep, session: SessionDep
    ):
        await require_project(principal, project_id, session)
        return await wp.preview(session, project_id, work_package_id)

    @router.get("/projects/{project_id}/work-packages/{work_package_id}/resources")
    async def list_resources(
        project_id: uuid.UUID, work_package_id: uuid.UUID, principal: PrincipalDep, session: SessionDep
    ):
        await require_project(principal, project_id, session)
        rows = await wp.list_assignments(session, project_id, work_package_id)
        return {"items": [wp.assignment_to_dict(r) for r in rows], "total": len(rows)}

    @router.put("/projects/{project_id}/work-packages/{work_package_id}/resources")
    async def set_resources(
        project_id: uuid.UUID,
        work_package_id: uuid.UUID,
        body: AssignmentsBody,
        principal: PrincipalDep,
        session: SessionDep,
    ):
        await manager(principal, project_id, session)
        rows = await wp.set_assignments(session, project_id, work_package_id, body.assignments)
        await session.commit()
        return {"items": [wp.assignment_to_dict(r) for r in rows], "total": len(rows)}

    @router.get("/projects/{project_id}/work-packages/{work_package_id}/eligibility")
    async def resource_eligibility(
        project_id: uuid.UUID, work_package_id: uuid.UUID, principal: PrincipalDep, session: SessionDep
    ):
        await require_project(principal, project_id, session)
        return await wp.eligibility_report(session, project_id, work_package_id)

    @router.post("/projects/{project_id}/work-packages/template-assist")
    async def template_assist(
        project_id: uuid.UUID, body: TemplateAssistBody, principal: PrincipalDep, session: SessionDep
    ):
        await require_project(principal, project_id, session)
        return await wp.suggest_method_template(
            session,
            project_id,
            principal.user_id,
            instruction=body.instruction,
            selected_work_package_ids=body.selected_work_package_ids,
            selected_element_keys=body.selected_element_keys,
        )
