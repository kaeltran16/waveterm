// Verification scenario manifest. Each entry: { name, surface, arrange(h)->ctx, assert(h,ctx)->steps,
// teardown(h,ctx) }. arrange/assert/teardown run in Node and drive the browser via h (see attach.mjs).
// Asserts are RPC-based (backend state) or DOM-based (h.ev) — NOT jotai atom reads (globalStore is not
// exposed on window). steps are { step, ok, detail }.
// The scenarios live in scenarios-<area>.mjs by surface or feature; helpers more than one of them uses are in
// scenarios-shared.mjs. A new scenario goes in its area's module and into SCENARIOS below, whose order is the run
// order.
import { narrationFeed } from "./narrationfeed.mjs";
import { transcriptBase } from "./scenarios-transcript-base.mjs";
import { transcriptInitiative } from "./scenarios-transcript-initiative.mjs";
import { transcriptDag } from "./scenarios-transcript-dag.mjs";
import { transcriptDagActions } from "./scenarios-transcript-dagactions.mjs";
import { transcriptRuns } from "./scenarios-transcript-runs.mjs";
import { transcriptAgents } from "./scenarios-transcript-agents.mjs";
import { transcriptNotes } from "./scenarios-transcript-notes.mjs";
import { transcriptArc } from "./scenarios-transcript-arc.mjs";
import { transcriptBoards } from "./scenarios-transcript-boards.mjs";
import { transcriptLive } from "./scenarios-transcript-live.mjs";
import { transcriptMedia } from "./scenarios-transcript-media.mjs";
import { transcriptCensusProjection } from "./scenarios-transcript-census-projection.mjs";
import { transcriptCensusLayout } from "./scenarios-transcript-census-layout.mjs";
import { transcriptCensusSteps } from "./scenarios-transcript-census-steps.mjs";
import { transcriptCensusMarkdown } from "./scenarios-transcript-census-markdown.mjs";
import { transcriptCensusRows } from "./scenarios-transcript-census-rows.mjs";
import { transcriptCensusWsh } from "./scenarios-transcript-census-wsh.mjs";
import { renderedShell } from "./scenarios-rendered-shell.mjs";
import { renderedPi } from "./scenarios-rendered-pi.mjs";
import { codeImageZoom } from "./scenarios-code-imagezoom.mjs";
import { codePeek } from "./scenarios-codepeek.mjs";
import { jiraSettings } from "./scenarios-jira-settings.mjs";
import { jiraCheck } from "./scenarios-jira-check.mjs";
import { jiraInitiative } from "./scenarios-jira-initiative.mjs";
import { jiraPost } from "./scenarios-jira-post.mjs";
import { jiraDetails } from "./scenarios-jira-details.mjs";
import { jiraWsh } from "./scenarios-jira-wsh.mjs";
import { notesWsh } from "./notes-wsh.mjs";
import builder from "./scenarios-brainstorm-builder.mjs";
import judge from "./scenarios-brainstorm-judge.mjs";
import review from "./scenarios-brainstorm-review.mjs";
import run from "./scenarios-brainstorm-run.mjs";
import working from "./scenarios-brainstorm-working.mjs";
import sessionsList from "./scenarios-sessions.mjs";
import sessionsFind from "./scenarios-sessions-find.mjs";
import sessionsPalette from "./scenarios-sessions-palette.mjs";
import sessionsListStates from "./scenarios-sessions-list-states.mjs";
import sessionsDetailStates from "./scenarios-sessions-detail-states.mjs";
import sessionsPaletteResume from "./scenarios-sessions-palette-resume.mjs";
import agentDirectStart from "./scenarios-agent-direct-start.mjs";
import agentStartFailed from "./scenarios-agent-start-failed.mjs";
import agentStreams from "./scenarios-agent-streams.mjs";
import agentRelease from "./scenarios-agent-release.mjs";
import agentSubagents from "./scenarios-agent-subagents.mjs";
import agentWorkers from "./scenarios-agent-workers.mjs";
import agentKeys from "./scenarios-agent-keys.mjs";
import agentHeader from "./scenarios-agent-header.mjs";
import agentRail from "./scenarios-agent-rail.mjs";
import agentTree from "./scenarios-agent-tree.mjs";
import agentRendered from "./scenarios-agent-rendered.mjs";
import agentQueued from "./scenarios-agent-queued.mjs";
import agentArrival from "./scenarios-agent-arrival.mjs";
import transcriptCursor from "./scenarios-transcript-cursor.mjs";
import transcriptSubagentsStep from "./scenarios-transcript-subagents-step.mjs";
import transcriptSubagentsView from "./scenarios-transcript-subagents-view.mjs";
import transcriptSubagentsNowline from "./scenarios-transcript-subagents-nowline.mjs";
import { workspacePane, workspacePaneCanvas } from "./scenarios-workspace-pane.mjs";
import { paneSide } from "./scenarios-pane-side.mjs";
import { workspaceHeader } from "./scenarios-workspace-header.mjs";
import { workspaceRing } from "./scenarios-workspace-ring.mjs";
import { workspaceRun } from "./scenarios-workspace-run.mjs";
import { workspaceRunActivity } from "./scenarios-workspace-run-activity.mjs";
import { workspaceRunGraph } from "./scenarios-workspace-run-graph.mjs";
import { workspaceFinishedTask } from "./scenarios-workspace-finished-task.mjs";
import { workspaceFinishedFinal } from "./scenarios-workspace-finished-final.mjs";
import { workspaceFinishedChanges } from "./scenarios-workspace-finished-changes.mjs";
import { workspaceChanges } from "./scenarios-workspace-changes.mjs";
import { workspaceFile } from "./scenarios-workspace-file.mjs";
import { workspaceDocs } from "./scenarios-workspace-docs.mjs";
import { noteTab } from "./scenarios-note-tab.mjs";
import { workspaceInitiative } from "./scenarios-workspace-initiative.mjs";
import { kickoffTab } from "./scenarios-kickoff-tab.mjs";
import { workspaceBrainstormCanvas } from "./scenarios-workspace-brainstorm-canvas.mjs";
import { workspaceBrainstormQuestion } from "./scenarios-workspace-brainstorm-question.mjs";
import { workspaceBrainstormHistory } from "./scenarios-workspace-brainstorm-history.mjs";
import { workspaceBrainstormCards } from "./scenarios-workspace-brainstorm-cards.mjs";
import { workspaceBrainstormCheck } from "./scenarios-workspace-brainstorm-check.mjs";
import { workspaceAutoOpen } from "./scenarios-workspace-auto-open.mjs";
import { RENDERED_BS_SCENARIOS } from "./scenarios-rendered-brainstorm.mjs";
import { JUDGE_SCENARIOS } from "./scenarios-judge.mjs";
import {
    diffComments,
    diffCompare,
    diffReviewMarks,
    diffSourceRow,
    gitHistory,
} from "./scenarios-files.mjs";
import { diffPush } from "./scenarios-files-push.mjs";
import { diffScope } from "./scenarios-files-scope.mjs";
import { diffAgentEdits } from "./scenarios-files-edits.mjs";
import { diffStates } from "./scenarios-files-states.mjs";
import {
    codeBlame,
    codeDiff,
    codeGitStatus,
    codeMarkdown,
    codePlainDir,
    codeReview,
    codeSearch,
    codeSidebar,
    codeStaleBarLook,
    codeTreeOnArrival,
} from "./scenarios-code.mjs";
import {
    agentLaunchHero,
    agentTreeRail,
    canvasMark,
    canvasSwap,
    canvasTabsScenario,
    resmonFooter,
    resmonMain,
    resmonStates,
    termLinkTooltip,
} from "./scenarios-agent.mjs";
import {
    attentionCrossChannel,
    attentionPopup,
    usageCharts,
    usageStates,
    usageWork,
    workflowScan,
    workflowScanEntry,
} from "./scenarios-usage.mjs";
import {
    remoteSwitchScenario,
    settingsClaudeAccount,
    settingsClaudeApiKey,
    settingsClaudeApiKeySwitch,
    settingsHeadless,
    settingsPlanSkill,
    settingsStorage,
    setupMemory,
} from "./scenarios-settings.mjs";
import { setupInstructions } from "./scenarios-setup-instructions.mjs";
import { remoteChat } from "./scenarios-remote-chat.mjs";
import { remotePhone } from "./scenarios-remote-phone.mjs";
import { setupSkills } from "./scenarios-setup-skills.mjs";
import {
    briefDesignParity,
    briefProfile,
    briefLiveInitiative,
    briefSurface,
    resourceLinking,
} from "./scenarios-brief.mjs";
import { briefInitiativesPolish, briefPeeksPolish } from "./scenarios-brief-polish.mjs";
import {
    jarvisAvatar,
    jarvisAvatarActivity,
    jarvisAvatarFaults,
    jarvisMotion,
    jarvisPeek,
} from "./scenarios-jarvis.mjs";
import { briefAct } from "./scenarios-brief-act.mjs";
import {
    briefContextualMap,
    briefPeek,
    peekCtrlClick,
    peekItemViews,
} from "./scenarios-brief-peek.mjs";
import {
    autonomousRuns,
    runCost,
    runSheetDesigning,
} from "./scenarios-runs.mjs";
import { modelPicks, planReviewLight, planReviewRounds } from "./scenarios-plan-review.mjs";
import { finalShotsScenario, finalStageScenario } from "./scenarios-final.mjs";
import { dagLifecycle, dagMotionScenario, dagObservability, dagPeekScenario } from "./scenarios-dag.mjs";
import {
    newRunDesign,
    newRunWindow,
    paletteActions,
    paletteGoal,
    paletteNotes,
    paletteReviewFixes,
    paletteScopeIndicator,
    routePickerFlat,
} from "./scenarios-palette.mjs";
import {
    BS_KIT,
    brainstormAnswerBoards,
    brainstormMainBoard,
    brainstormMode,
    brainstormQuestionReasons,
    brainstormRailReasons,
    brainstormReviewSkim,
} from "./scenarios-brainstorm.mjs";
import {
    cockpitEmptyState,
    cockpitKeysOnArrival,
    contextMenu,
    footerKeys,
    motionGaps,
    notificationToasts,
    surfaceHeaders,
    surfaceSmoke,
    uiApi,
    uiDrift,
} from "./scenarios-cockpit.mjs";
import { monitorTasksScenario, shellTasksScenario } from "./scenarios-shell-tasks.mjs";
import { jobsInitiativeScenario, jobsScenario } from "./scenarios-jobs.mjs";
import { docReview, docReviewNotes } from "./scenarios-doc-review.mjs";
import { codeSession } from "./scenarios-code-session.mjs";
import { codeJumps } from "./scenarios-code-jumps.mjs";
import { codeToolbar } from "./scenarios-code-toolbar.mjs";
import { projectOverview } from "./scenarios-project-overview.mjs";
import { codeKeys } from "./scenarios-code-keys.mjs";
import { codeHandoff } from "./scenarios-code-handoff.mjs";
import { codeChanged } from "./scenarios-code-changed.mjs";
import { codeBlameDraft } from "./scenarios-code-blame-draft.mjs";
import { codeDiffStates } from "./scenarios-code-diff-states.mjs";
import { codeEditor } from "./scenarios-code-editor.mjs";
import { cockpitLaunchStays } from "./scenarios-cockpit-launch.mjs";
import { cockpitThumbs } from "./scenarios-cockpit-thumbs.mjs";
import { cockpitLayout } from "./scenarios-cockpit-layout.mjs";
import { cockpitPolish } from "./scenarios-cockpit-polish.mjs";
import { motionDagPeek } from "./scenarios-motion-dag-peek.mjs";
import { dagRunSettings } from "./scenarios-dag-run-settings.mjs";
import { motionPeeks } from "./scenarios-motion-peeks.mjs";
import { motionFinal } from "./scenarios-motion-final.mjs";
import { motionBrief } from "./scenarios-motion-brief.mjs";
import { motionBriefControls } from "./scenarios-motion-brief-controls.mjs";
import { motionBrainstorm } from "./scenarios-motion-brainstorm.mjs";
import { motionLens } from "./scenarios-motion-lens.mjs";
import { motionAgent } from "./scenarios-motion-agent.mjs";
import { windowOutOfSight } from "./scenarios-window-sight.mjs";
import { motionDiff } from "./scenarios-motion-diff.mjs";
import { motionCode } from "./scenarios-motion-code.mjs";
import { SESSIONS_KIT } from "./scenarios-shared.mjs";
import { BOARDS_ASK_SCENARIOS } from "./scenarios-boards-ask.mjs";
import { BOARDS_WORKSPACE_SCENARIOS } from "./scenarios-boards-workspace.mjs";
import { BOARDS_TRANSCRIPT_SCENARIOS } from "./scenarios-boards-transcript.mjs";
import { AUTO_NEW_SCENARIOS } from "./scenarios-auto-new.mjs";
import { AUTO_HUB_SCENARIOS } from "./scenarios-auto-hub.mjs";
import { AUTO_PLAN_SCENARIOS } from "./scenarios-auto-plan.mjs";
import { AUTO_TILE_SCENARIOS } from "./scenarios-auto-tile.mjs";
import { LEAD_TILE_SCENARIOS } from "./scenarios-lead-tile.mjs";
import { AUTO_KICKOFF_SCENARIOS } from "./scenarios-auto-kickoff.mjs";
import { CONDUCTOR_TREE_SCENARIOS } from "./scenarios-conductor-tree.mjs";
import { CONDUCTOR_LIFE_SCENARIOS } from "./scenarios-conductor-life.mjs";
import { CONDUCTOR_PANE_SCENARIOS } from "./scenarios-conductor-pane.mjs";
import { CONDUCTOR_TAB_SCENARIOS } from "./scenarios-conductor-tab.mjs";
import { CONDUCTOR_REPORT_SCENARIOS } from "./scenarios-conductor-report.mjs";
import { JOBS_LIVE_SCENARIOS } from "./scenarios-jobs-live.mjs";
import { HUB_LAYOUT_SCENARIOS } from "./scenarios-hub-layout.mjs";
import { HUB_WAITING_SCENARIOS } from "./scenarios-hub-waiting.mjs";
import { HUB_INITIATIVES_SCENARIOS } from "./scenarios-hub-initiatives.mjs";
import { HUB_RUNS_SCENARIOS } from "./scenarios-hub-runs.mjs";
import { HUB_PANE_SCENARIOS } from "./scenarios-hub-pane.mjs";
import { HUB_TIMELINE_SCENARIOS } from "./scenarios-hub-timeline.mjs";
import { HUB_PLAN_SCENARIOS } from "./scenarios-hub-plan.mjs";
import { STOPPED_AGENTS_SCENARIOS } from "./scenarios-stopped-agents.mjs";
import { NEEDS_YOU_SCENARIOS } from "./scenarios-needs-you.mjs";
import { STATUS_WORDS_SCENARIOS } from "./scenarios-status-words.mjs";
import { searchFields } from "./scenarios-search-fields.mjs";


export const SCENARIOS = [
    cockpitKeysOnArrival,
    footerKeys,
    codeTreeOnArrival,
    briefContextualMap,
    gitHistory,
    diffCompare,
    diffReviewMarks,
    diffComments,
    diffSourceRow,
    diffScope,
    diffAgentEdits,
    diffStates,
    diffPush,
    surfaceSmoke,
    surfaceHeaders,
    codeSearch,
    codeSidebar,
    codeGitStatus,
    codePlainDir,
    codeDiff,
    codeBlame,
    codeReview,
    codeMarkdown,
    codeImageZoom,
    jarvisAvatar,
    jarvisAvatarFaults,
    jarvisAvatarActivity,
    briefSurface,
    briefAct,
    briefLiveInitiative,
    briefPeek,
    peekCtrlClick,
    peekItemViews,
    briefProfile,
    jarvisPeek,
    usageCharts,
    usageWork,
    usageStates,
    attentionCrossChannel,
    attentionPopup,
    dagLifecycle,
    dagRunSettings,
    routePickerFlat,
    settingsHeadless,
    settingsPlanSkill,
    settingsClaudeAccount,
    settingsClaudeApiKey,
    settingsClaudeApiKeySwitch,
    settingsStorage,
    remoteSwitchScenario,
    remotePhone,
    remoteChat,
    jarvisMotion,
    briefDesignParity,
    resourceLinking,
    uiApi,
    motionGaps,
    motionDagPeek,
    motionPeeks,
    motionFinal,
    motionBrief,
    motionBriefControls,
    motionBrainstorm,
    motionLens,
    motionAgent,
    windowOutOfSight,
    motionDiff,
    motionCode,
    narrationFeed,
    transcriptBase,
    transcriptInitiative,
    transcriptDag,
    transcriptDagActions,
    transcriptRuns,
    transcriptAgents,
    transcriptNotes,
    transcriptArc,
    transcriptBoards,
    transcriptLive,
    transcriptMedia,
    transcriptCensusProjection,
    transcriptCensusLayout,
    transcriptCensusSteps,
    transcriptCensusMarkdown,
    transcriptCensusRows,
    transcriptCensusWsh,
    renderedShell,
    notesWsh,
    agentTreeRail,
    docReview,
    docReviewNotes,
    runCost,
    dagObservability,
    dagPeekScenario,
    dagMotionScenario,
    shellTasksScenario,
    monitorTasksScenario,
    jobsScenario,
    jobsInitiativeScenario,
    finalShotsScenario,
    finalStageScenario,
    briefInitiativesPolish,
    briefPeeksPolish,
    newRunWindow,
    paletteActions,
    paletteScopeIndicator,
    autonomousRuns,
    paletteGoal,
    newRunDesign,
    runSheetDesigning,
    paletteNotes,
    paletteReviewFixes,
    modelPicks,
    planReviewRounds,
    planReviewLight,
    canvasSwap,
    brainstormMode,
    brainstormAnswerBoards,
    brainstormMainBoard,
    brainstormQuestionReasons,
    brainstormReviewSkim,
    brainstormRailReasons,
    ...builder(BS_KIT),
    ...judge(BS_KIT),
    ...review(BS_KIT),
    ...run(BS_KIT),
    ...working(BS_KIT),
    ...sessionsList(SESSIONS_KIT),
    ...sessionsFind(SESSIONS_KIT),
    ...sessionsPalette(SESSIONS_KIT),
    ...sessionsListStates(SESSIONS_KIT),
    ...sessionsDetailStates(SESSIONS_KIT),
    ...sessionsPaletteResume(SESSIONS_KIT),
    ...agentDirectStart(SESSIONS_KIT),
    ...agentStartFailed(SESSIONS_KIT),
    ...agentStreams(SESSIONS_KIT),
    ...agentRelease(SESSIONS_KIT),
    ...agentSubagents(SESSIONS_KIT),
    ...agentWorkers(SESSIONS_KIT),
    ...agentKeys(SESSIONS_KIT),
    ...agentHeader(SESSIONS_KIT),
    ...agentRail(SESSIONS_KIT),
    ...agentTree(SESSIONS_KIT),
    ...agentRendered(SESSIONS_KIT),
    ...agentQueued(SESSIONS_KIT),
    ...agentArrival(SESSIONS_KIT),
    ...transcriptCursor(SESSIONS_KIT),
    ...transcriptSubagentsStep(SESSIONS_KIT),
    ...transcriptSubagentsView(SESSIONS_KIT),
    ...transcriptSubagentsNowline(SESSIONS_KIT),
    renderedPi,
    workspacePane,
    workspacePaneCanvas,
    workspaceHeader,
    workspaceRing,
    workspaceRun,
    workspaceRunActivity,
    workspaceRunGraph,
    workspaceFinishedTask,
    workspaceFinishedFinal,
    workspaceFinishedChanges,
    workspaceChanges,
    workspaceFile,
    workspaceDocs,
    noteTab,
    workspaceInitiative,
    kickoffTab,
    workspaceBrainstormCanvas,
    workspaceBrainstormQuestion,
    workspaceBrainstormHistory,
    workspaceBrainstormCards,
    workspaceBrainstormCheck,
    workspaceAutoOpen,
    paneSide,
    ...RENDERED_BS_SCENARIOS,
    ...JUDGE_SCENARIOS,
    canvasMark,
    canvasTabsScenario,
    resmonFooter,
    resmonMain,
    resmonStates,
    setupMemory,
    setupInstructions,
    setupSkills,
    cockpitEmptyState,
    agentLaunchHero,
    notificationToasts,
    contextMenu,
    termLinkTooltip,
    codePeek,
    codeStaleBarLook,
    codeSession,
    codeJumps,
    codeToolbar,
    projectOverview,
    codeKeys,
    codeHandoff,
    codeChanged,
    codeBlameDraft,
    codeDiffStates,
    codeEditor,
    uiDrift,
    cockpitLaunchStays,
    cockpitThumbs,
    cockpitLayout,
    cockpitPolish,
    workflowScan,
    workflowScanEntry,
    jiraSettings,
    jiraCheck,
    jiraInitiative,
    jiraPost,
    jiraDetails,
    jiraWsh,
    ...BOARDS_ASK_SCENARIOS,
    ...BOARDS_WORKSPACE_SCENARIOS,
    ...BOARDS_TRANSCRIPT_SCENARIOS,
    ...AUTO_NEW_SCENARIOS,
    ...AUTO_HUB_SCENARIOS,
    ...AUTO_PLAN_SCENARIOS,
    ...AUTO_TILE_SCENARIOS,
    ...LEAD_TILE_SCENARIOS,
    ...AUTO_KICKOFF_SCENARIOS,
    ...CONDUCTOR_TREE_SCENARIOS,
    ...CONDUCTOR_LIFE_SCENARIOS,
    ...CONDUCTOR_PANE_SCENARIOS,
    ...CONDUCTOR_TAB_SCENARIOS,
    ...CONDUCTOR_REPORT_SCENARIOS,
    ...JOBS_LIVE_SCENARIOS,
    ...HUB_LAYOUT_SCENARIOS,
    ...HUB_WAITING_SCENARIOS,
    ...HUB_INITIATIVES_SCENARIOS,
    ...HUB_RUNS_SCENARIOS,
    ...HUB_PANE_SCENARIOS,
    ...HUB_TIMELINE_SCENARIOS,
    ...HUB_PLAN_SCENARIOS,
    ...STOPPED_AGENTS_SCENARIOS,
    ...NEEDS_YOU_SCENARIOS,
    ...STATUS_WORDS_SCENARIOS,
    searchFields,
];
