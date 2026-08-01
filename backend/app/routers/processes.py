"""CRUD API for processes and their BPMN diagrams."""
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models, schemas
from ..database import get_db

router = APIRouter(prefix="/api/processes", tags=["processes"])

# A minimal, valid empty BPMN 2.0 diagram used to seed new processes so the
# modeler always opens with a start event on a fresh canvas.
EMPTY_BPMN = """<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
    xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
    xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
    xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
    id="Definitions_1" targetNamespace="http://redworks/bpmn">
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:startEvent id="StartEvent_1" name="Start"/>
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Process_1">
      <bpmndi:BPMNShape id="StartEvent_1_di" bpmnElement="StartEvent_1">
        <dc:Bounds x="152" y="82" width="36" height="36"/>
      </bpmndi:BPMNShape>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
"""


def _get_or_404(db: Session, process_id: int) -> models.Process:
    obj = db.get(models.Process, process_id)
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Process not found")
    return obj


@router.get("", response_model=list[schemas.ProcessSummary])
def list_processes(db: Session = Depends(get_db)):
    stmt = select(models.Process).order_by(models.Process.updated_at.desc())
    return db.scalars(stmt).all()


@router.post("", response_model=schemas.ProcessDetail, status_code=status.HTTP_201_CREATED)
def create_process(payload: schemas.ProcessCreate, db: Session = Depends(get_db)):
    if payload.parent_id is not None:
        _get_or_404(db, payload.parent_id)  # validate parent exists
    obj = models.Process(**payload.model_dump(), bpmn_xml=EMPTY_BPMN)
    db.add(obj)
    db.commit()
    db.refresh(obj)
    return obj


@router.get("/{process_id}", response_model=schemas.ProcessDetail)
def get_process(process_id: int, db: Session = Depends(get_db)):
    return _get_or_404(db, process_id)


@router.patch("/{process_id}", response_model=schemas.ProcessDetail)
def update_process(
    process_id: int, payload: schemas.ProcessUpdate, db: Session = Depends(get_db)
):
    obj = _get_or_404(db, process_id)
    data = payload.model_dump(exclude_unset=True)
    if data.get("parent_id") is not None:
        if data["parent_id"] == process_id:
            raise HTTPException(400, "A process cannot be its own parent")
        _get_or_404(db, data["parent_id"])
    for key, value in data.items():
        setattr(obj, key, value)
    db.commit()
    db.refresh(obj)
    return obj


@router.delete("/{process_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_process(process_id: int, db: Session = Depends(get_db)):
    obj = _get_or_404(db, process_id)
    db.delete(obj)
    db.commit()
