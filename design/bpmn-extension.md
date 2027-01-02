# The Redworks BPMN Extension namespace

Namespace URI: `https://redworks.dev/schema/bpmn-extension/1.0` (prefix `rw`).

BPMN 2.0 has no vocabulary for several things a Redworks blueprint says —
milestones, documented properties, classification colours, custom numbers,
the lane-coupled participant, subprocess nesting. Rather than lose them on
export or invent private attributes, they ride inside standard
`bpmn:extensionElements`, which the BPMN spec requires other tools to ignore.
A Redworks → Redworks round trip is therefore lossless, and any conformant
tool opens the file untroubled.

## Elements

### `rw:milestone` (on the process's `extensionElements`)

One per milestone, in order.

| Attribute | Meaning |
|---|---|
| `id` | NCName of the milestone (`id_<uuid-hex>`) |
| `name` | The milestone's name |
| `color` | Optional `#rrggbb` |
| `orderIndex` | Position in the discovery map |

### `rw:display` (on a flow node's `extensionElements`)

At most one per node; only populated attributes are written.

| Attribute | Meaning |
|---|---|
| `color` | The classification colour the legend explains |
| `number` | The custom activity number ("3a", "2.1") |
| `milestoneRef` | NCName of the milestone the activity belongs to |
| `participant` | Who does the work (the lane-coupled column) |
| `parentRef` | NCName of the containing subprocess, for nested steps |
| `step` | The step's own kind (`check`, `wait`, `decision`, …), where the BPMN element does not say |
| `event` | `start_normal` or `end_normal`: a plain circle that the file draws as a message or a clock, because of what the process says sets it off or happens after it |
| `label` | What that circle is called on the detailed diagram |
| `order` | The step's place within its phase |
| `at` | `x y width height` on the detailed diagram, when the file draws the step somewhere else |
| `data` | The step's process map settings as JSON. Steps it names are NCNames |
| `implied` | `true` on a shape worked out from the steps around it. An import leaves it out |

### `rw:document` (on a step's `extensionElements`)

One for each thing the step does to a document: `name`, `action` (`create`,
`update`, `review`, `approve`, `use`, `archive` or `destroy`) and, when the step
records one, `status`.

### `rw:flow` (on the process's `extensionElements`)

One per stored line that the file draws another way, because a shape the steps
imply stands in the middle of it. An import reads these and skips the lines
that touch an implied shape.

| Attribute | Meaning |
|---|---|
| `id`, `sourceRef`, `targetRef`, `name` | As on a `sequenceFlow` |
| `type` | The line's type: `flow` for the main flow, `branch` beside it |

### `rw:line` (on a `sequenceFlow`'s `extensionElements`)

| Attribute | Meaning |
|---|---|
| `type` | The line's type, unless somebody drew it by hand |
| `implied` | `name` when the "Yes" or "No" was worked out from the other way out |

### `rw:property` (on a flow node's `extensionElements`)

One per stored property value row.

| Attribute | Meaning |
|---|---|
| `key` | The property definition's key (`cost`, `systems`, …) |
| `value` | The stored value, as text |
| `position` | List position for list properties; `0` otherwise |

## Schema (XSD)

```xml
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"
           targetNamespace="https://redworks.dev/schema/bpmn-extension/1.0"
           xmlns:rw="https://redworks.dev/schema/bpmn-extension/1.0"
           elementFormDefault="qualified">
  <xs:element name="milestone">
    <xs:complexType>
      <xs:attribute name="id" type="xs:NCName" use="required"/>
      <xs:attribute name="name" type="xs:string" use="required"/>
      <xs:attribute name="color" type="xs:string"/>
      <xs:attribute name="orderIndex" type="xs:integer"/>
    </xs:complexType>
  </xs:element>
  <xs:element name="display">
    <xs:complexType>
      <xs:attribute name="color" type="xs:string"/>
      <xs:attribute name="number" type="xs:string"/>
      <xs:attribute name="milestoneRef" type="xs:NCName"/>
      <xs:attribute name="participant" type="xs:string"/>
      <xs:attribute name="parentRef" type="xs:NCName"/>
      <xs:attribute name="step" type="xs:string"/>
      <xs:attribute name="event" type="xs:string"/>
      <xs:attribute name="label" type="xs:string"/>
      <xs:attribute name="order" type="xs:integer"/>
      <xs:attribute name="at" type="xs:string"/>
      <xs:attribute name="data" type="xs:string"/>
      <xs:attribute name="implied" type="xs:boolean"/>
    </xs:complexType>
  </xs:element>
  <xs:element name="flow">
    <xs:complexType>
      <xs:attribute name="id" type="xs:NCName" use="required"/>
      <xs:attribute name="sourceRef" type="xs:NCName" use="required"/>
      <xs:attribute name="targetRef" type="xs:NCName" use="required"/>
      <xs:attribute name="name" type="xs:string"/>
      <xs:attribute name="type" type="xs:string"/>
    </xs:complexType>
  </xs:element>
  <xs:element name="line">
    <xs:complexType>
      <xs:attribute name="type" type="xs:string"/>
      <xs:attribute name="implied" type="xs:string"/>
    </xs:complexType>
  </xs:element>
  <xs:element name="property">
    <xs:complexType>
      <xs:attribute name="key" type="xs:string" use="required"/>
      <xs:attribute name="value" type="xs:string" use="required"/>
      <xs:attribute name="position" type="xs:integer"/>
    </xs:complexType>
  </xs:element>
</xs:schema>
```

## Vocabulary mapping

| Redworks | BPMN |
|---|---|
| activity / normal | `task` |
| activity / user | `userTask` |
| activity / service | `serviceTask` |
| activity / robot | `scriptTask` |
| activity / decision, or a step worded as a question | `exclusiveGateway` |
| activity / check | `task` (`rw:display step="check"`) |
| activity / wait | `intermediateCatchEvent` + `timerEventDefinition`, or `messageEventDefinition` when something has to arrive (`rw:display step="wait"`) |
| activity / message | `sendTask` |
| any activity with steps inside it | `subProcess` holding them, drawn shut with a `BPMNDiagram` of its own |
| activity / subprocess (linked map) | `callActivity` (`calledElement`) |
| gateway / exclusive, parallel, inclusive | `exclusiveGateway`, `parallelGateway`, `inclusiveGateway` |
| event / start_*, end_* | `startEvent`, `endEvent` (+ message/timer/error event definitions) |
| event / intermediate_* | `intermediateCatchEvent` |
| event / boundary_* | `boundaryEvent` (`attachedToRef`) |
| annotation | `textAnnotation` + `association` |
| swimlane | `laneSet`/`lane` with `flowNodeRef`s |
| positions & sizes | BPMNDI shapes and edge waypoints |
| the process | a `participant` (pool) in a `collaboration` |
| a hand-over to or from another process, and anybody outside who is written to or heard from | a `participant` with no process in it + `messageFlow` |
| optional step | `exclusiveGateway` asking when it is needed, with a "No" past the step |
| steps at the same time | `parallelGateway` either side, and an `exclusiveGateway` wherever one of them can arrive by two ways |
| repeated step | `standardLoopCharacteristics` or `multiInstanceLoopCharacteristics` |
| exception path from a step | `boundaryEvent` + error, timer or message definition; `cancelActivity="false"` when the step carries on |
| exception path from a wait | `eventBasedGateway` before it, leading to the wait or to another catch event |
| a document | `dataObject`, once in the process |
| what a step does to a document (`rw:document`) | `dataObjectReference` with a `dataState`, and a `dataInputAssociation` or `dataOutputAssociation`; a one-way `association` where the step is a gateway or an event, which take no data |

Everything from the optional step to the exception paths is worked out from the
steps by `services/bpmn_flow.py`, and documents are written by
`services/bpmn_documents.py`. Both are marked `implied`.

## Where things are drawn

A diagram somebody has arranged (a pinned step, a line or shape drawn by hand)
is exported as it stands. Any other is laid out for BPMN by
`services/bpmn_grid.py`: a column a step, as on the process map, which leaves
room for the shapes above. Lines go round what is in their way
(`services/bpmn_lines.py`).

## Import normalization (Blueworks parity)

Unsupported elements become the nearest supported ones, and every
transformation is listed in the per-import report: event/complex gateways,
data objects and stores, receive/manual tasks, transactions and ad-hoc
subprocesses, throw events, exotic event flavours, pools outside the process, lane-less files (an
Unassigned swimlane + single milestone), coordinate-less files (grid
positions). A file that imports silently changed would be a file that lied.

## External-tool check

Exported files target bpmn.io / Camunda Modeler compatibility (standard
namespaces, DI included, extensions inside `extensionElements`). A process map
with every symbol opened in bpmn-js (the library behind both) without warnings
on 2027-01-02, and `bpmnlint` found two things left on purpose: an event-based
gateway that several lines reach, which the standard allows but the linter's
recommended rules do not. Manual
verification in an external tool is tracked as a release checklist item —
see `design/deployment_tasks.md`.
