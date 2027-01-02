import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Alert, Button, Spinner } from 'react-bootstrap';
import {
  landscapeApi,
  mapsApi,
  type CatalogueKind,
  type Landscape,
  type ProblemCreate,
  type Procedure,
} from '../services/api';
import { useCaptureActions } from '../hooks/useCaptureActions';
import { useCatalogue } from '../hooks/useCatalogue';
import { useDiscovery } from '../hooks/useDiscovery';
import { useElementWidth } from '../hooks/useElementWidth';
import { useEscape } from '../hooks/useEscape';
import { useFocusKey } from '../hooks/useFocusKey';
import { usePlaceInProcedure } from '../hooks/usePlaceInProcedure';
import { useInstructionActions } from '../hooks/useInstructionActions';
import { usePainLabels } from '../hooks/usePainLabels';
import { useProcessStates } from '../hooks/useProcessStates';
import { useStepContext } from '../hooks/useStepContext';
import { useUndoKeys } from '../hooks/useUndoKeys';
import { addParsedSteps } from '../utils/addParsedSteps';
import { bpmnProblems, type MapProblem } from '../utils/bpmnCheck';
import {
  gapsIn,
  isException,
  phasesOf,
  systemsUsed,
  THE_END,
} from '../utils/capture';
import { handoversOf, whereIs, type Handover, type Tree } from '../utils/landscape';
import { compareStates } from '../utils/compareStates';
import type { NewStep } from '../utils/newStep';
import { documentsOnMap, isTouched, toggleDocument } from '../utils/stepDocuments';
import { savesSettled } from '../utils/pendingSaves';
import {
  dropActivity,
  moveLane,
  patchActivity,
  removeActivity,
} from '../utils/outline';
import {
  dayInWords,
  isUnwritten,
  NO_PROCEDURE,
  procedurePhases,
  today,
} from '../utils/procedure';
import { rankPains, RESOLVED } from '../utils/painPoints';
import { parseSteps } from '../utils/parseSteps';
import type { LinkedProcess } from '../utils/swimlaneLayout';
import { symbolsOn } from '../utils/symbolKey';
import DetailsDialog from '../components/details/DetailsDialog';
import FollowProcedure from '../components/procedure/FollowProcedure';
import ProcedureDocument from '../components/procedure/ProcedureDocument';
import ChangeList from '../components/workspace/ChangeList';
import CaptureTable from '../components/workspace/CaptureTable';
import DiscoveryBoard from '../components/workspace/DiscoveryBoard';
import EntryPicker from '../components/workspace/EntryPicker';
import {
  BpmnCheck,
  EndPanel,
  StartPanel,
  SymbolKey,
  WhatNext,
} from '../components/workspace/MapPanels';
import MapTools from '../components/workspace/MapTools';
import PainList from '../components/workspace/PainList';
import PainPoints from '../components/workspace/PainPoints';
import PasteSteps from '../components/workspace/PasteSteps';
import {
  LinkPanel,
  LinkPicker,
  LinkRows,
  LinkShapes,
  type Side,
} from '../components/workspace/ProcessLinks';
import SaveStatus from '../components/workspace/SaveStatus';
import StateSwitch from '../components/workspace/StateSwitch';
import StepPanel from '../components/workspace/StepPanel';
import SwimlaneMap from '../components/workspace/SwimlaneMap';
import '../styles/workspace.css';
import '../styles/procedure.css';

/** Past this many steps a map stops being read at a glance. */
const COMFORTABLE_STEPS = 12;

const HINTS = {
  discovery: 'What happens in each phase',
  map: 'How it happens',
  procedure: 'Exactly how to do it',
};

/** A hand-over as the process map draws it. */
const asLinked = ({ link, otherName }: Handover): LinkedProcess => ({
  id: link.id,
  name: otherName,
  what: link.what,
});

interface WorkspaceProps {
  mapId: string;
  /** What the process is called, for the top of its procedure. */
  name?: string;
  view: 'discovery' | 'map' | 'procedure';
  /** Show what viewers see rather than the working version. */
  published: boolean;
  readOnly: boolean;
  organizationName: string;
  /** A step to open on arrival, by its id. */
  initialStep?: string | null;
  /** A system to pick out on arrival. */
  initialHighlight?: string | null;
  /** The view switcher, drawn above the maps. */
  tabs: React.ReactNode;
  /** Where in the page header the save state goes. */
  statusSlot: HTMLElement | null;
  onOpenLinked: (mapId: string) => void;
  /** Go to the current or future state of this process. */
  onOpenState: (mapId: string) => void;
  onOpenDiagram: () => void;
  /**
   * The organisation's areas, processes and hand-overs. With it the workspace
   * shows where this process picks up from and hands over to, and lets a step
   * have a map below it.
   */
  levels?: Levels | null;
  /** A hand-over to show on arrival, by its id. */
  initialLink?: string | null;
  /** Go to the process at the other end of a hand-over. */
  onOpenProcess?: (mapId: string, linkId?: string) => void;
}

export interface Levels {
  landscape: Landscape;
  tree: Tree;
  reload: () => Promise<void>;
}

/** The room a column of link shapes takes beside the process map. */
const LINKS_WIDTH = 176;

type PanelKind =
  | 'step'
  | 'next'
  | 'pains'
  | 'changes'
  | 'link'
  | 'start'
  | 'end'
  | 'key'
  | 'check';

interface Picking {
  stepId: string;
  kind: CatalogueKind;
  anchor: HTMLElement;
  typed?: string;
  /** The panel goes back to its own box; the table goes on to the next one. */
  fromPanel: boolean;
}

/**
 * One process: what is known about it on the left, both maps of it on the right.
 *
 * The discovery map and the process map are drawn from the same outline the
 * table edits, so there is one model and nothing to keep in step.
 */
function Workspace({
  mapId,
  name = 'This process',
  view,
  published,
  readOnly,
  organizationName,
  initialStep = null,
  initialHighlight = null,
  tabs,
  statusSlot,
  onOpenLinked,
  onOpenState,
  onOpenDiagram,
  levels = null,
  initialLink = null,
  onOpenProcess,
}: WorkspaceProps) {
  const {
    outline,
    edit,
    undo,
    redo,
    canUndo,
    canRedo,
    problems,
    setProblems,
    handDrawn,
    savedIdOf,
    loading,
    loadError,
    saveState,
    saveError,
    saveNow,
    reload,
  } = useDiscovery(mapId, published);
  useUndoKeys(undo, redo, !readOnly);
  const catalogue = useCatalogue();
  const { states, current } = useProcessStates(mapId, published);

  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const focusOn = useFocusKey(rootRef);

  const [selectedId, setSelectedId] = useState(initialStep);
  const [panel, setPanel] = useState<PanelKind | null>(
    initialLink ? 'link' : initialStep ? 'step' : null,
  );
  const [linkId, setLinkId] = useState(initialLink);
  const [linking, setLinking] = useState<Side | null>(null);
  const [picking, setPicking] = useState<Picking | null>(null);
  const [highlight, setHighlight] = useState(initialHighlight);
  const [showSystems, setShowSystems] = useState(true);
  const [showDocuments, setShowDocuments] = useState(false);
  const [capturing, setCapturing] = useState(!readOnly);
  const [pasting, setPasting] = useState(false);
  const [fitting, setFitting] = useState(false);
  const [detailsOf, setDetailsOf] = useState<string | null>(null);
  const [proposing, setProposing] = useState(false);
  /** Pain points half typed, by step, so leaving a step does not lose them. */
  const [painDrafts, setPainDrafts] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<string | null>(null);
  const [painLabels, togglePainLabels] = usePainLabels();
  const width = useElementWidth(canvasRef, fitting);

  const phases = useMemo(() => phasesOf(outline), [outline]);
  const pains = useMemo(() => rankPains(outline, problems), [outline, problems]);
  const systems = useMemo(() => systemsUsed(outline), [outline]);
  const comparison = useMemo(
    () => current && compareStates(current, { outline, problems }),
    [current, outline, problems],
  );
  const steps = useMemo(() => phases.flatMap((phase) => phase.steps), [phases]);
  const topSteps = steps.filter((entry) => entry.depth === 0).length;
  const selected = steps.find((entry) => entry.id === selectedId);
  const isEmpty = !steps.some((entry) => entry.step.label.trim());

  // For a map below a step: what surrounds that step in the process above.
  const above = useStepContext(mapId, levels?.landscape ?? null, published);
  const handovers = useMemo(
    () =>
      levels ? handoversOf(levels.landscape, mapId) : { incoming: [], outgoing: [] },
    [levels, mapId],
  );
  const shownLink =
    panel === 'link'
      ? (
          [
            ['in', handovers.incoming],
            ['out', handovers.outgoing],
          ] as const
        )
          .flatMap(([side, found]) => found.map((handover) => ({ side, handover })))
          .find(({ handover }) => handover.link.id === linkId)
      : undefined;

  const problemsToFix = useMemo(() => bpmnProblems(steps), [steps]);
  const [incoming, outgoing] = useMemo(
    () => [handovers.incoming.map(asLinked), handovers.outgoing.map(asLinked)],
    [handovers],
  );

  const passing = (side: 'incoming' | 'outgoing') => [
    ...handovers[side].map(({ link, otherName }) => ({
      key: link.id,
      what: link.what,
      name: otherName,
    })),
    ...(above?.[side] ?? []),
  ];
  const written = useMemo(() => procedurePhases(phases), [phases]);
  const writtenSteps = written.flatMap((phase) => phase.steps);
  const following = usePlaceInProcedure(writtenSteps);
  const [isFollowing, setIsFollowing] = useState(false);

  const openStep = useCallback((id: string) => {
    setSelectedId(id);
    setPanel('step');
  }, []);
  const openLink = (id: string) => {
    setSelectedId(null);
    setLinkId(id);
    setPanel('link');
  };
  const unselect = () => {
    setSelectedId(null);
    setPanel((current) => (current === 'step' || current === 'next' ? null : current));
  };
  const togglePanel = (kind: PanelKind) =>
    setPanel((current) => (current === kind ? null : kind));
  const openEnd = (side: 'start' | 'end') => {
    setSelectedId(null);
    setPanel(side);
  };
  useEscape(rootRef, () => {
    if (!selectedId || picking) return;
    (document.activeElement as HTMLElement | null)?.blur();
    unselect();
  });
  /** A click on the map itself, rather than on anything drawn there. */
  const handleCanvasClick = (event: React.MouseEvent) => {
    if ((event.target as Element).closest('button, input')) return;
    unselect();
    setPanel((current) =>
      current === 'link' || current === 'start' || current === 'end' ? null : current,
    );
  };
  const pick = useCallback(
    (stepId: string, kind: CatalogueKind, anchor: HTMLElement, typed?: string) =>
      setPicking({ stepId, kind, anchor, typed, fromPanel: false }),
    [],
  );
  const actions = useCaptureActions({
    phases,
    edit,
    focusOn,
    onSelect: setSelectedId,
    onOpen: openStep,
    onPick: pick,
  });

  // Bring the chosen step into sight on whichever map is showing.
  useEffect(() => {
    if (!selectedId) return;
    canvasRef.current
      ?.querySelector(`[data-step="${selectedId}"]`)
      ?.scrollIntoView?.({
        block: view === 'procedure' ? 'start' : 'nearest',
        inline: 'nearest',
      });
  }, [selectedId, view]);

  const toggleHighlight = (system: string) =>
    setHighlight((current) => (current === system ? null : system));

  /** Add from a map: the table has the caret if it is showing, else the panel. */
  const fromMap = (add: () => void) => {
    add();
    if (!capturing) {
      setPanel('step');
      focusOn('panel-label');
    }
  };

  // ------------------------------------------------------------- the picker

  const closePicker = () => {
    if (!picking) return;
    focusOn(
      picking.fromPanel ? `panel-${picking.kind}` : `${picking.kind}-${picking.stepId}`,
    );
    setPicking(null);
  };

  const finishPicking = () => {
    if (!picking || picking.fromPanel) {
      closePicker();
      return;
    }
    setPicking(null);
    if (picking.kind === 'roles') focusOn(`systems-${picking.stepId}`);
    else actions.nextStep(picking.stepId);
  };

  const togglePicked = (spoken: string) => {
    if (!picking) return;
    const name = catalogue.nameFor(picking.kind, spoken);
    edit((current) =>
      patchActivity(current, picking.stepId, (step) => {
        if (picking.kind === 'roles') return { participant: name };
        if (picking.kind === 'documents') {
          const isNew = !isTouched(current, catalogue.documents, name);
          return { documents: toggleDocument(step, name, isNew) };
        }
        const has = step.systems ?? [];
        return {
          systems: has.includes(name)
            ? has.filter((other) => other !== name)
            : [...has, name],
        };
      }),
    );
    if (picking.kind === 'roles') finishPicking();
  };

  const pickedStep = steps.find((entry) => entry.id === picking?.stepId)?.step;
  const chosen = {
    roles: [pickedStep?.participant ?? ''].filter(Boolean),
    systems: pickedStep?.systems ?? [],
    documents: pickedStep?.documents?.map((said) => said.name) ?? [],
  };

  // -------------------------------------------------------- pain and details

  /** Run something against the server, and say so if it did not work. */
  const attempt = async (work: () => Promise<void>) => {
    setActionError(null);
    try {
      await work();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'That could not be saved');
    }
  };

  const { actions: instructionActions, uploadingId } = useInstructionActions({
    mapId,
    steps,
    edit,
    focusOn,
    savedIdOf,
    attempt,
  });
  const pictureUrl = (id: string) => mapsApi.attachmentUrl(mapId, id);

  const stepId = selected?.step.id ?? '';
  const ownProblems = problems[stepId] ?? [];

  const addProblem = (problem: ProblemCreate) =>
    attempt(async () => {
      const id = await savedIdOf(selected!.id);
      if (!id) throw new Error('Save the step before adding a pain point.');
      const added = await mapsApi.addProblem(mapId, 'node', id, problem);
      setProblems(id, [...(problems[id] ?? []), added]);
    });

  const openDetails = () =>
    attempt(async () => {
      await saveNow();
      setDetailsOf(await savedIdOf(selected!.id));
    });

  const closeDetails = async () => {
    const id = detailsOf;
    setDetailsOf(null);
    await reload();
    setSelectedId(id);
  };

  // ------------------------------------------------- links and the level below

  const addLink = (side: Side, otherId: string) =>
    attempt(async () => {
      setLinking(null);
      const link = await landscapeApi.addLink(mapId, side, otherId);
      await levels?.reload();
      openLink(link.id);
    });

  const changeLink = (work: Promise<unknown>) =>
    attempt(async () => {
      await work;
      await levels?.reload();
    });

  /** A process of its own for what happens inside the chosen step. */
  const createBelow = () =>
    attempt(async () => {
      const step = selected!;
      const made = await landscapeApi.createBelow(mapId, step.step.label.trim());
      edit((current) =>
        patchActivity(current, step.id, () => ({ linked_map_id: made.id })),
      );
      // The step has to point at the new map before anything opens it.
      await saveNow();
      await savesSettled(mapId);
      await levels?.reload();
      onOpenLinked(made.id);
    });

  const belowId = selected?.step.linked_map_id;
  const belowName = levels?.landscape.processes.find(
    (each) => each.id === belowId,
  )?.name;
  const linkList = {
    selectedId: shownLink ? linkId : null,
    onSelect: openLink,
    parentName: above?.parentName,
    onOpenInherited: ({ mapId: target }: { mapId: string }) => onOpenProcess?.(target),
  };
  const isLinked = handovers.incoming.length + handovers.outgoing.length > 0;
  /** What surrounds the step this map is below, noted either side of it. */
  const notesWidth =
    (above?.incoming.length ? LINKS_WIDTH : 0) +
    (above?.outgoing.length ? LINKS_WIDTH : 0);

  const procedure = outline.procedure ?? NO_PROCEDURE;
  const changeProcedure = (change: Partial<Procedure>, gesture?: string) =>
    edit(
      (current) => ({
        ...current,
        procedure: { ...(current.procedure ?? NO_PROCEDURE), ...change },
      }),
      gesture,
    );

  /** Add what comes next, and ask about it straight away. */
  const addNext = (id: string, next: NewStep) => {
    actions.addNext(id, next);
    setPanel('step');
    focusOn('panel-label');
  };
  const fixProblem = ({ id, addsNo }: MapProblem) => {
    if (addsNo) addNext(id, { exception: true });
    else {
      openStep(id);
      focusOn('panel-label');
    }
  };

  /** The copy is made from what is saved, so the last edit has to be. */
  const startFutureState = async () => {
    setProposing(true);
    await attempt(async () => {
      await saveNow();
      await savesSettled(mapId);
      onOpenState((await mapsApi.createFutureState(mapId)).id);
    });
    setProposing(false);
  };

  const unsaved = saveState === 'conflict' || saveState === 'error';
  const status = !loading && !loadError && (
    <>
      {!readOnly && (
        <SaveStatus
          state={saveState}
          message={saveError}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={undo}
          onRedo={redo}
          onRetry={() => void saveNow()}
        />
      )}
      <StateSwitch
        mapId={mapId}
        states={states}
        onCreate={
          readOnly || isEmpty || unsaved ? undefined : () => void startFutureState()
        }
        creating={proposing}
        onOpen={onOpenState}
      />
    </>
  );

  if (loading) {
    return (
      <div className="text-center py-5" role="status">
        <Spinner animation="border" />
        <p className="text-muted mt-2">Loading the process…</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="p-4">
        <Alert variant="danger">
          {loadError}{' '}
          <Button
            variant="link"
            size="sm"
            className="p-0 align-baseline"
            onClick={() => void reload()}
          >
            Try again
          </Button>
        </Alert>
      </div>
    );
  }

  const mapProps = {
    phases,
    pains: painLabels ? pains : [],
    changes: Object.fromEntries(
      (comparison?.steps ?? []).flatMap(({ kind, stepId }) =>
        stepId && kind !== 'removed' ? [[stepId, kind]] : [],
      ),
    ),
    selectedId,
    highlight,
    onHighlight: toggleHighlight,
    onOpenStep: openStep,
  };

  if (view === 'procedure' && isFollowing && writtenSteps.length > 0) {
    return (
      <div className="workspace is-procedure" ref={rootRef}>
        {statusSlot && createPortal(status, statusSlot)}
        <FollowProcedure
          name={name}
          entries={writtenSteps}
          following={following}
          goesOut={passing('outgoing')}
          pictureUrl={pictureUrl}
          leaveLabel={readOnly ? 'Back to the whole procedure' : 'Back to editing'}
          onLeave={() => setIsFollowing(false)}
        />
      </div>
    );
  }

  return (
    <div
      className={`workspace${view === 'procedure' ? ' is-procedure' : ''}`}
      ref={rootRef}
    >
      {statusSlot && createPortal(status, statusSlot)}
      {capturing && (
        <CaptureTable
          phases={phases}
          selectedId={selectedId}
          highlight={highlight}
          gaps={gapsIn(outline)}
          actions={actions}
          onPaste={() => setPasting(true)}
          onHide={() => setCapturing(false)}
          before={<LinkRows side="in" handovers={handovers.incoming} inherited={above?.incoming} {...linkList} />}
          after={<LinkRows side="out" handovers={handovers.outgoing} inherited={above?.outgoing} {...linkList} />}
          unwritten={
            view === 'procedure'
              ? new Set(
                  steps.filter(({ step }) => isUnwritten(step)).map(({ id }) => id),
                )
              : undefined
          }
          onLink={levels && !readOnly ? () => setLinking('out') : undefined}
        />
      )}

      <section className="ws-stage" aria-label="Maps">
        <div className="ws-bar">
          {!capturing && !readOnly && (
            <Button
              variant="outline-secondary"
              size="sm"
              onClick={() => setCapturing(true)}
            >
              Show capture
            </Button>
          )}
          {tabs}
          <span className="ws-bar-hint">
            {HINTS[view]}
          </span>
          {view === 'map' && (
            <Button variant="link" size="sm" onClick={() => setFitting(!fitting)}>
              {fitting ? 'Actual size' : 'Fit to screen'}
            </Button>
          )}
          {view === 'procedure' && !isEmpty && (
            <>
              <Button
                variant="outline-secondary"
                size="sm"
                onClick={() => window.print()}
              >
                Print
              </Button>
              <Button size="sm" onClick={() => setIsFollowing(true)}>
                Follow it
              </Button>
            </>
          )}
        </div>
        {view !== 'procedure' && <MapTools
          systems={systems}
          highlight={highlight}
          onHighlight={toggleHighlight}
          painCount={published ? null : pains.length}
          painsOpen={panel === 'pains'}
          onTogglePains={() => togglePanel('pains')}
          painLabels={painLabels}
          onTogglePainLabels={togglePainLabels}
          changeCount={comparison ? comparison.steps.length : null}
          changesOpen={panel === 'changes'}
          onToggleChanges={() => togglePanel('changes')}
          symbols={
            view === 'map' && !isEmpty
              ? {
                  documentCount: documentsOnMap(steps),
                  documentsShown: showDocuments,
                  onToggleDocuments: () => setShowDocuments(!showDocuments),
                  systemsShown: showSystems,
                  onToggleSystems: () => setShowSystems(!showSystems),
                  keyOpen: panel === 'key',
                  onToggleKey: () => togglePanel('key'),
                  toFix: problemsToFix.length,
                  checkOpen: panel === 'check',
                  onToggleCheck: () => togglePanel('check'),
                }
              : undefined
          }
        />}

        {saveState === 'conflict' && (
          <div className="ws-notice is-warning">
            <span>
              <strong>Someone else changed this process.</strong> Loading their version
              discards what you have not saved.
            </span>
            <Button variant="outline-secondary" size="sm" onClick={() => void reload()}>
              Load their version
            </Button>
          </div>
        )}
        {actionError && (
          <div className="ws-notice is-warning" role="alert">
            <span>{actionError}</span>
            <Button variant="link" size="sm" onClick={() => setActionError(null)}>
              Dismiss
            </Button>
          </div>
        )}
        {handDrawn && view === 'map' && (
          <div className="ws-notice">
            <span>
              Shapes and lines drawn by hand are on the detailed diagram only.
            </span>
            <Button variant="link" size="sm" onClick={onOpenDiagram}>
              Open the detailed diagram
            </Button>
          </div>
        )}
        {view !== 'procedure' && !readOnly && topSteps > COMFORTABLE_STEPS && (
          <div className="ws-notice is-warning">
            This map has {topSteps} steps. Maps are easier to follow at about 10.
            Consider moving a phase into its own process.
          </div>
        )}

        <div className="ws-canvas" ref={canvasRef} onClick={handleCanvasClick}>
          {isEmpty && (isLinked || notesWidth > 0) && view !== 'procedure' && (
            <div className="ws-linked">
              <LinkShapes side="in" handovers={handovers.incoming} inherited={above?.incoming} {...linkList} />
              <LinkShapes side="out" handovers={handovers.outgoing} inherited={above?.outgoing} {...linkList} />
            </div>
          )}
          {isEmpty ? (
            <div className="ws-empty">
              <h2>{readOnly ? 'Nothing here yet' : 'What happens first?'}</h2>
              {!readOnly && (
                <p className="text-muted">
                  Type each step in Capture as a verb and a thing, such as “Clean sales
                  history”. Add who does it and which system they use. Both maps draw
                  themselves here.
                </p>
              )}
            </div>
          ) : view === 'procedure' ? (
            <ProcedureDocument
              name={name}
              where={levels ? whereIs(levels.tree, mapId) : ''}
              edition={`${published ? 'Published version' : 'Working version'}, printed ${dayInWords(today())}`}
              phases={written}
              procedure={procedure}
              comesIn={passing('incoming')}
              goesOut={passing('outgoing')}
              pictureUrl={pictureUrl}
              uploadingId={uploadingId}
              actions={readOnly ? undefined : instructionActions}
              onChange={readOnly ? undefined : changeProcedure}
              onFind={setSelectedId}
              onOpenLinked={onOpenLinked}
            />
          ) : view === 'map' ? (
            <div className="ws-linked">
              <LinkShapes side="in" handovers={[]} inherited={above?.incoming} asNotes {...linkList} />
              <SwimlaneMap
                {...mapProps}
                fitWidth={width === null ? null : Math.max(240, width - notesWidth)}
                laneOrder={outline.laneOrder}
                phaseEditing={
                  readOnly
                    ? undefined
                    : {
                        onRename: actions.renamePhase,
                        onAddAfter: actions.addPhaseAfter,
                        onEnter: (id) => {
                          const first = phases.find((phase) => phase.id === id)
                            ?.steps[0];
                          if (first) openStep(first.id);
                          focusOn('panel-label');
                        },
                      }
                }
                onMoveLane={
                  readOnly
                    ? undefined
                    : (lanes, lane, before) =>
                        edit((current) => moveLane(current, lanes, lane, before))
                }
                onAddAfter={readOnly ? undefined : () => setPanel('next')}
                ends={procedure}
                incoming={incoming}
                outgoing={outgoing}
                selectedLink={linkList.selectedId}
                onOpenLink={openLink}
                onOpenEnd={openEnd}
                showSystems={showSystems}
                showDocuments={showDocuments}
              />
              <LinkShapes side="out" handovers={[]} inherited={above?.outgoing} asNotes {...linkList} />
            </div>
          ) : (
            <div className="ws-linked">
              <LinkShapes side="in" handovers={handovers.incoming} inherited={above?.incoming} {...linkList} />
              <DiscoveryBoard
                {...mapProps}
                onMoveStep={
                  readOnly
                    ? undefined
                    : (id, phaseId, beforeId) =>
                        edit((current) => dropActivity(current, id, phaseId, beforeId))
                }
                onAddStep={
                  readOnly ? undefined : (id) => fromMap(() => actions.addStep(id))
                }
              />
              <LinkShapes side="out" handovers={handovers.outgoing} inherited={above?.outgoing} {...linkList} />
            </div>
          )}
        </div>
      </section>

      {panel === 'pains' && (
        <PainList pains={pains} onOpenStep={openStep} onClose={() => setPanel(null)} />
      )}
      {panel === 'changes' && comparison && (
        <ChangeList
          comparison={comparison}
          onOpenStep={openStep}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'key' && (
        <SymbolKey
          symbols={symbolsOn(steps, procedure, isLinked, showDocuments)}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'check' && (
        <BpmnCheck
          problems={problemsToFix}
          onFix={readOnly ? undefined : fixProblem}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'start' && (
        <StartPanel
          {...{ procedure, readOnly }}
          onChange={changeProcedure}
          onLink={levels ? () => setLinking('in') : undefined}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'end' && (
        <EndPanel
          {...{ procedure, readOnly }}
          onChange={changeProcedure}
          onLink={levels ? () => setLinking('out') : undefined}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'next' && selected && (
        <WhatNext
          entry={selected}
          onAdd={(next) => addNext(selected.id, next)}
          onEnd={() => {
            if (!isException(selected.step)) return openEnd('end');
            edit((current) =>
              patchActivity(current, selected.id, ({ data }) => ({
                data: { ...data, then_to: THE_END },
              })),
            );
            setPanel('step');
          }}
          onClose={() => setPanel('step')}
        />
      )}
      {shownLink && levels && (
        <LinkPanel
          key={shownLink.handover.link.id}
          side={shownLink.side}
          handover={shownLink.handover}
          where={whereIs(levels.tree, shownLink.handover.otherId)}
          readOnly={readOnly}
          onOpen={() =>
            onOpenProcess?.(shownLink.handover.otherId, shownLink.handover.link.id)
          }
          onWhat={(what) =>
            void changeLink(
              landscapeApi.updateLink(mapId, shownLink.handover.link.id, what),
            )
          }
          onRemove={() => {
            setPanel(null);
            void changeLink(landscapeApi.removeLink(mapId, shownLink.handover.link.id));
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {linking && levels && (
        <LinkPicker
          mapId={mapId}
          initialSide={linking}
          landscape={levels.landscape}
          tree={levels.tree}
          onAdd={(side, otherId) => void addLink(side, otherId)}
          onClose={() => setLinking(null)}
        />
      )}
      {panel === 'step' && selected && (
        <StepPanel
          entry={selected}
          steps={steps}
          readOnly={readOnly}
          onChange={(change, gesture) =>
            edit((current) => patchActivity(current, selected.id, change), gesture)
          }
          onPick={(kind, anchor) =>
            setPicking({ stepId: selected.id, kind, anchor, fromPanel: true })
          }
          onNext={() => setPanel('next')}
          onDelete={() => {
            edit((current) => removeActivity(current, selected.id));
            unselect();
          }}
          onOpenDetails={() => void openDetails()}
          onOpenLinked={
            selected.step.linked_map_id
              ? () => onOpenLinked(selected.step.linked_map_id!)
              : undefined
          }
          linkedName={belowName}
          onCreateBelow={
            levels && !readOnly && selected.step.label.trim() ? createBelow : undefined
          }
          onClose={unselect}
        >
          {!published && (
            <PainPoints
              key={selected.id}
              problems={ownProblems}
              readOnly={readOnly}
              draft={painDrafts[selected.id] ?? ''}
              onDraft={(draft) =>
                setPainDrafts((drafts) => ({ ...drafts, [selected.id]: draft }))
              }
              onAdd={addProblem}
              onResolve={(problem, resolved) =>
                void attempt(async () => {
                  const saved = await mapsApi.updateProblem(mapId, problem.id, {
                    status: resolved ? RESOLVED : 'open',
                  });
                  setProblems(
                    stepId,
                    ownProblems.map((other) => (other.id === saved.id ? saved : other)),
                  );
                })
              }
              onRemove={(problem) =>
                void attempt(async () => {
                  await mapsApi.deleteProblem(mapId, problem.id);
                  setProblems(
                    stepId,
                    ownProblems.filter((other) => other.id !== problem.id),
                  );
                })
              }
            />
          )}
        </StepPanel>
      )}

      {picking && (
        <EntryPicker
          key={`${picking.kind}-${picking.stepId}`}
          kind={picking.kind}
          entries={catalogue[picking.kind]}
          chosen={chosen[picking.kind]}
          anchor={picking.anchor}
          typed={picking.typed}
          organizationName={organizationName}
          onToggle={togglePicked}
          onDone={finishPicking}
          onClose={closePicker}
        />
      )}
      {pasting && (
        <PasteSteps
          onClose={() => setPasting(false)}
          onAdd={(text) => {
            edit((current) =>
              addParsedSteps(current, parseSteps(text), catalogue.nameFor),
            );
            setPasting(false);
          }}
        />
      )}
      {detailsOf && (
        <DetailsDialog
          mapId={mapId}
          targetKind="node"
          targetId={detailsOf}
          onClose={() => void closeDetails()}
        />
      )}
    </div>
  );
}

export default Workspace;
