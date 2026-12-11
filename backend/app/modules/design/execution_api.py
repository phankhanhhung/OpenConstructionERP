"""Execution-model endpoints for design estimate adjustments."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select

from app.dependencies import SessionDep

from . import estimate as est
from .auth import PrincipalDep, require_project
from .execution_model import ExecutionModelError, default_document, preview, validate_document
from .models import DesignExecutionModel


class ExecutionModelRequest(BaseModel):
    document: dict[str, Any]


class ExecutionModelResponse(BaseModel):
    project_id: str
    document: dict[str, Any]


def register(router, can_accept) -> None:
    async def manager(principal, project_id: uuid.UUID, session) -> None:
        from app.modules.projects.models import Project

        await require_project(principal, project_id, session)
        if principal.via_link:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "The execution model is managed in the ERP")
        project = await session.get(Project, project_id)
        if not await can_accept(session, principal.user_id, project):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only a project manager may change the execution model")

    @router.get("/projects/{project_id}/execution-model", response_model=ExecutionModelResponse)
    async def get_execution_model(project_id: uuid.UUID, principal: PrincipalDep, session: SessionDep):
        await require_project(principal, project_id, session)
        row = (
            await session.execute(select(DesignExecutionModel).where(DesignExecutionModel.project_id == project_id))
        ).scalar_one_or_none()
        doc = default_document() if row is None else validate_document(row.body or default_document())
        return ExecutionModelResponse(project_id=str(project_id), document=doc)

    @router.put("/projects/{project_id}/execution-model", response_model=ExecutionModelResponse)
    async def put_execution_model(
        project_id: uuid.UUID,
        body: ExecutionModelRequest,
        principal: PrincipalDep,
        session: SessionDep,
    ):
        await manager(principal, project_id, session)
        try:
            doc = validate_document(body.document)
        except ExecutionModelError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
        row = (
            await session.execute(select(DesignExecutionModel).where(DesignExecutionModel.project_id == project_id))
        ).scalar_one_or_none()
        if row is None:
            row = DesignExecutionModel(project_id=project_id, body=doc, updated_by=principal.user_id)
            session.add(row)
        else:
            row.body, row.updated_by = doc, principal.user_id
        await session.commit()
        return ExecutionModelResponse(project_id=str(project_id), document=doc)

    @router.post("/projects/{project_id}/estimate/execution-preview")
    async def execution_preview(project_id: uuid.UUID, principal: PrincipalDep, session: SessionDep):
        await require_project(principal, project_id, session)
        row = (
            await session.execute(select(DesignExecutionModel).where(DesignExecutionModel.project_id == project_id))
        ).scalar_one_or_none()
        doc = default_document() if row is None else validate_document(row.body or default_document())
        summary = await est.summary(session, project_id)
        if not summary.get("estimate"):
            return {"estimate": False, "preview": preview({"positions": []}, doc), "document": doc}
        return {"estimate": True, "preview": preview(summary, doc), "document": doc}
