// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Generated Code. DO NOT EDIT.

package wshclient

import (
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wconfig"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wshutil"
)

// command "acceptdossieredge", wshserver.AcceptDossierEdgeCommand
func AcceptDossierEdgeCommand(w *wshutil.WshRpc, data wshrpc.CommandDossierEdgeData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "acceptdossieredge", data, opts)
	return err
}

// command "ackrun", wshserver.AckRunCommand
func AckRunCommand(w *wshutil.WshRpc, data wshrpc.CommandAckRunData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "ackrun", data, opts)
	return err
}

// command "advancerun", wshserver.AdvanceRunCommand
func AdvanceRunCommand(w *wshutil.WshRpc, data wshrpc.CommandAdvanceRunData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "advancerun", data, opts)
	return err
}

// command "agentaskclear", wshserver.AgentAskClearCommand
func AgentAskClearCommand(w *wshutil.WshRpc, data string, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "agentaskclear", data, opts)
	return err
}

// command "agentbash", wshserver.AgentBashCommand
func AgentBashCommand(w *wshutil.WshRpc, data wshrpc.CommandAgentBashData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "agentbash", data, opts)
	return err
}

// command "agentcontrol", wshserver.AgentControlCommand
func AgentControlCommand(w *wshutil.WshRpc, data wshrpc.CommandAgentControlData, opts *wshrpc.RpcOpts) chan wshrpc.RespOrErrorUnion[wshrpc.AgentControlMsg] {
	return sendRpcRequestResponseStreamHelper[wshrpc.AgentControlMsg](w, "agentcontrol", data, opts)
}

// command "agentdocs", wshserver.AgentDocsCommand
func AgentDocsCommand(w *wshutil.WshRpc, data wshrpc.CommandAgentDocsData, opts *wshrpc.RpcOpts) (*wshrpc.CommandAgentDocsRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandAgentDocsRtnData](w, "agentdocs", data, opts)
	return resp, err
}

// command "agentpermission", wshserver.AgentPermissionCommand
func AgentPermissionCommand(w *wshutil.WshRpc, data wshrpc.CommandAgentPermissionData, opts *wshrpc.RpcOpts) (string, error) {
	resp, err := sendRpcRequestCallHelper[string](w, "agentpermission", data, opts)
	return resp, err
}

// command "agentpermissionlist", wshserver.AgentPermissionListCommand
func AgentPermissionListCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) ([]baseds.AgentPermissionData, error) {
	resp, err := sendRpcRequestCallHelper[[]baseds.AgentPermissionData](w, "agentpermissionlist", nil, opts)
	return resp, err
}

// command "agentprompt", wshserver.AgentPromptCommand
func AgentPromptCommand(w *wshutil.WshRpc, data wshrpc.CommandAgentPromptData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "agentprompt", data, opts)
	return err
}

// command "agentsclose", wshserver.AgentsCloseCommand
func AgentsCloseCommand(w *wshutil.WshRpc, data wshrpc.CommandAgentsCloseData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "agentsclose", data, opts)
	return err
}

// command "agentsexplain", wshserver.AgentsExplainCommand
func AgentsExplainCommand(w *wshutil.WshRpc, data wshrpc.CommandAgentsExplainData, opts *wshrpc.RpcOpts) (*wshrpc.CommandAgentsExplainRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandAgentsExplainRtnData](w, "agentsexplain", data, opts)
	return resp, err
}

// command "agentslist", wshserver.AgentsListCommand
func AgentsListCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.CommandAgentsListRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandAgentsListRtnData](w, "agentslist", nil, opts)
	return resp, err
}

// command "agentsread", wshserver.AgentsReadCommand
func AgentsReadCommand(w *wshutil.WshRpc, data wshrpc.CommandAgentsReadData, opts *wshrpc.RpcOpts) (*wshrpc.CommandAgentsReadRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandAgentsReadRtnData](w, "agentsread", data, opts)
	return resp, err
}

// command "agentssend", wshserver.AgentsSendCommand
func AgentsSendCommand(w *wshutil.WshRpc, data wshrpc.CommandAgentsSendData, opts *wshrpc.RpcOpts) (*wshrpc.CommandAgentsSendRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandAgentsSendRtnData](w, "agentssend", data, opts)
	return resp, err
}

// command "agentsstart", wshserver.AgentsStartCommand
func AgentsStartCommand(w *wshutil.WshRpc, data wshrpc.CommandAgentsStartData, opts *wshrpc.RpcOpts) (*wshrpc.CommandAgentsStartRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandAgentsStartRtnData](w, "agentsstart", data, opts)
	return resp, err
}

// command "agentsyncadopt", wshserver.AgentSyncAdoptCommand
func AgentSyncAdoptCommand(w *wshutil.WshRpc, data wshrpc.CommandAgentSyncAdoptData, opts *wshrpc.RpcOpts) (*wshrpc.CommandAgentSyncAdoptRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandAgentSyncAdoptRtnData](w, "agentsyncadopt", data, opts)
	return resp, err
}

// command "agentsyncapply", wshserver.AgentSyncApplyCommand
func AgentSyncApplyCommand(w *wshutil.WshRpc, data wshrpc.CommandAgentSyncApplyData, opts *wshrpc.RpcOpts) (*wshrpc.CommandAgentSyncApplyRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandAgentSyncApplyRtnData](w, "agentsyncapply", data, opts)
	return resp, err
}

// command "agentsyncskills", wshserver.AgentSyncSkillsCommand
func AgentSyncSkillsCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.CommandAgentSyncSkillsRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandAgentSyncSkillsRtnData](w, "agentsyncskills", nil, opts)
	return resp, err
}

// command "agentsyncstatus", wshserver.AgentSyncStatusCommand
func AgentSyncStatusCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.CommandAgentSyncStatusRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandAgentSyncStatusRtnData](w, "agentsyncstatus", nil, opts)
	return resp, err
}

// command "agentsyncsteeringread", wshserver.AgentSyncSteeringReadCommand
func AgentSyncSteeringReadCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.CommandAgentSyncSteeringReadRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandAgentSyncSteeringReadRtnData](w, "agentsyncsteeringread", nil, opts)
	return resp, err
}

// command "agentsyncsteeringwrite", wshserver.AgentSyncSteeringWriteCommand
func AgentSyncSteeringWriteCommand(w *wshutil.WshRpc, data wshrpc.CommandAgentSyncSteeringWriteData, opts *wshrpc.RpcOpts) (*wshrpc.CommandAgentSyncSteeringWriteRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandAgentSyncSteeringWriteRtnData](w, "agentsyncsteeringwrite", data, opts)
	return resp, err
}

// command "answeragent", wshserver.AnswerAgentCommand
func AnswerAgentCommand(w *wshutil.WshRpc, data wshrpc.CommandAnswerAgentData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "answeragent", data, opts)
	return err
}

// command "answeragentpermission", wshserver.AnswerAgentPermissionCommand
func AnswerAgentPermissionCommand(w *wshutil.WshRpc, data wshrpc.CommandAnswerAgentPermissionData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "answeragentpermission", data, opts)
	return err
}

// command "appenddossierdecision", wshserver.AppendDossierDecisionCommand
func AppendDossierDecisionCommand(w *wshutil.WshRpc, data wshrpc.CommandAppendDossierDecisionData, opts *wshrpc.RpcOpts) (*wshrpc.CommandAppendDossierDecisionRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandAppendDossierDecisionRtnData](w, "appenddossierdecision", data, opts)
	return resp, err
}

// command "applymemoryrow", wshserver.ApplyMemoryRowCommand
func ApplyMemoryRowCommand(w *wshutil.WshRpc, data wshrpc.CommandApplyMemoryRowData, opts *wshrpc.RpcOpts) (*wshrpc.MemRowResult, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.MemRowResult](w, "applymemoryrow", data, opts)
	return resp, err
}

// command "ask", wshserver.AskCommand
func AskCommand(w *wshutil.WshRpc, data wshrpc.CommandAskData, opts *wshrpc.RpcOpts) (wshrpc.AskRtnData, error) {
	resp, err := sendRpcRequestCallHelper[wshrpc.AskRtnData](w, "ask", data, opts)
	return resp, err
}

// command "authenticate", wshserver.AuthenticateCommand
func AuthenticateCommand(w *wshutil.WshRpc, data string, opts *wshrpc.RpcOpts) (wshrpc.CommandAuthenticateRtnData, error) {
	resp, err := sendRpcRequestCallHelper[wshrpc.CommandAuthenticateRtnData](w, "authenticate", data, opts)
	return resp, err
}

// command "authenticatetoken", wshserver.AuthenticateTokenCommand
func AuthenticateTokenCommand(w *wshutil.WshRpc, data wshrpc.CommandAuthenticateTokenData, opts *wshrpc.RpcOpts) (wshrpc.CommandAuthenticateRtnData, error) {
	resp, err := sendRpcRequestCallHelper[wshrpc.CommandAuthenticateRtnData](w, "authenticatetoken", data, opts)
	return resp, err
}

// command "authenticatetokenverify", wshserver.AuthenticateTokenVerifyCommand
func AuthenticateTokenVerifyCommand(w *wshutil.WshRpc, data wshrpc.CommandAuthenticateTokenData, opts *wshrpc.RpcOpts) (wshrpc.CommandAuthenticateRtnData, error) {
	resp, err := sendRpcRequestCallHelper[wshrpc.CommandAuthenticateRtnData](w, "authenticatetokenverify", data, opts)
	return resp, err
}

// command "blockslist", wshserver.BlocksListCommand
func BlocksListCommand(w *wshutil.WshRpc, data wshrpc.BlocksListRequest, opts *wshrpc.RpcOpts) ([]wshrpc.BlocksListEntry, error) {
	resp, err := sendRpcRequestCallHelper[[]wshrpc.BlocksListEntry](w, "blockslist", data, opts)
	return resp, err
}

// command "boardagentdraw", wshserver.BoardAgentDrawCommand
func BoardAgentDrawCommand(w *wshutil.WshRpc, data wshrpc.CommandBoardAgentDrawData, opts *wshrpc.RpcOpts) (*wshrpc.BoardAgentDrawRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.BoardAgentDrawRtnData](w, "boardagentdraw", data, opts)
	return resp, err
}

// command "boardanswerack", wshserver.BoardAnswerAckCommand
func BoardAnswerAckCommand(w *wshutil.WshRpc, data wshrpc.CommandBoardAnswerAckData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "boardanswerack", data, opts)
	return err
}

// command "boardanswerinbox", wshserver.BoardAnswerInboxCommand
func BoardAnswerInboxCommand(w *wshutil.WshRpc, data wshrpc.CommandBoardInboxData, opts *wshrpc.RpcOpts) ([]wshrpc.BoardAnswer, error) {
	resp, err := sendRpcRequestCallHelper[[]wshrpc.BoardAnswer](w, "boardanswerinbox", data, opts)
	return resp, err
}

// command "boardask", wshserver.BoardAskCommand
func BoardAskCommand(w *wshutil.WshRpc, data wshrpc.CommandBoardAskData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "boardask", data, opts)
	return err
}

// command "boardaskchoice", wshserver.BoardAskChoiceCommand
func BoardAskChoiceCommand(w *wshutil.WshRpc, data wshrpc.CommandBoardChoiceData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "boardaskchoice", data, opts)
	return err
}

// command "boardaskretry", wshserver.BoardAskRetryCommand
func BoardAskRetryCommand(w *wshutil.WshRpc, data wshrpc.CommandBoardTurnData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "boardaskretry", data, opts)
	return err
}

// command "boardaskstop", wshserver.BoardAskStopCommand
func BoardAskStopCommand(w *wshutil.WshRpc, data wshrpc.CommandBoardRefData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "boardaskstop", data, opts)
	return err
}

// command "boardlist", wshserver.BoardListCommand
func BoardListCommand(w *wshutil.WshRpc, data wshrpc.CommandBoardListData, opts *wshrpc.RpcOpts) (*wshrpc.BoardListRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.BoardListRtnData](w, "boardlist", data, opts)
	return resp, err
}

// command "boardread", wshserver.BoardReadCommand
func BoardReadCommand(w *wshutil.WshRpc, data wshrpc.CommandBoardRefData, opts *wshrpc.RpcOpts) (*wshrpc.BoardReadRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.BoardReadRtnData](w, "boardread", data, opts)
	return resp, err
}

// command "boardreroute", wshserver.BoardRerouteCommand
func BoardRerouteCommand(w *wshutil.WshRpc, data wshrpc.CommandBoardTurnData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "boardreroute", data, opts)
	return err
}

// command "boardsave", wshserver.BoardSaveCommand
func BoardSaveCommand(w *wshutil.WshRpc, data wshrpc.CommandBoardSaveData, opts *wshrpc.RpcOpts) (*wshrpc.BoardSaveRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.BoardSaveRtnData](w, "boardsave", data, opts)
	return resp, err
}

// command "boardsetagent", wshserver.BoardSetAgentCommand
func BoardSetAgentCommand(w *wshutil.WshRpc, data wshrpc.CommandBoardSetAgentData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "boardsetagent", data, opts)
	return err
}

// command "boardstart", wshserver.BoardStartCommand
func BoardStartCommand(w *wshutil.WshRpc, data wshrpc.CommandBoardStartData, opts *wshrpc.RpcOpts) (*wshrpc.BoardInfo, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.BoardInfo](w, "boardstart", data, opts)
	return resp, err
}

// command "boardtalk", wshserver.BoardTalkCommand
func BoardTalkCommand(w *wshutil.WshRpc, data wshrpc.CommandBoardRefData, opts *wshrpc.RpcOpts) (*wshrpc.BoardTalk, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.BoardTalk](w, "boardtalk", data, opts)
	return resp, err
}

// command "brainstormcheck", wshserver.BrainstormCheckCommand
func BrainstormCheckCommand(w *wshutil.WshRpc, data wshrpc.CommandBrainstormCheckData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "brainstormcheck", data, opts)
	return err
}

// command "brainstormchecktimes", wshserver.BrainstormCheckTimesCommand
func BrainstormCheckTimesCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.BrainstormCheckTimes, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.BrainstormCheckTimes](w, "brainstormchecktimes", nil, opts)
	return resp, err
}

// command "brainstormjudge", wshserver.BrainstormJudgeCommand
func BrainstormJudgeCommand(w *wshutil.WshRpc, data wshrpc.CommandBrainstormJudgeData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "brainstormjudge", data, opts)
	return err
}

// command "brainstormjudgestop", wshserver.BrainstormJudgeStopCommand
func BrainstormJudgeStopCommand(w *wshutil.WshRpc, data wshrpc.CommandBrainstormJudgeStopData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "brainstormjudgestop", data, opts)
	return err
}

// command "cancelrun", wshserver.CancelRunCommand
func CancelRunCommand(w *wshutil.WshRpc, data wshrpc.CommandCancelRunData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "cancelrun", data, opts)
	return err
}

// command "canvasserve", wshserver.CanvasServeCommand
func CanvasServeCommand(w *wshutil.WshRpc, data string, opts *wshrpc.RpcOpts) (string, error) {
	resp, err := sendRpcRequestCallHelper[string](w, "canvasserve", data, opts)
	return resp, err
}

// command "checkmemoryhygiene", wshserver.CheckMemoryHygieneCommand
func CheckMemoryHygieneCommand(w *wshutil.WshRpc, data wshrpc.CommandCheckMemoryHygieneData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "checkmemoryhygiene", data, opts)
	return err
}

// command "claudeaccountremove", wshserver.ClaudeAccountRemoveCommand
func ClaudeAccountRemoveCommand(w *wshutil.WshRpc, data wshrpc.CommandClaudeAccountData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "claudeaccountremove", data, opts)
	return err
}

// command "claudeaccounts", wshserver.ClaudeAccountsCommand
func ClaudeAccountsCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.ClaudeAccountsRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.ClaudeAccountsRtnData](w, "claudeaccounts", nil, opts)
	return resp, err
}

// command "claudeaccountswitch", wshserver.ClaudeAccountSwitchCommand
func ClaudeAccountSwitchCommand(w *wshutil.WshRpc, data wshrpc.CommandClaudeAccountData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "claudeaccountswitch", data, opts)
	return err
}

// command "claudeapikeyremove", wshserver.ClaudeApiKeyRemoveCommand
func ClaudeApiKeyRemoveCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "claudeapikeyremove", nil, opts)
	return err
}

// command "claudeapikeysave", wshserver.ClaudeApiKeySaveCommand
func ClaudeApiKeySaveCommand(w *wshutil.WshRpc, data wshrpc.CommandClaudeApiKeyData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "claudeapikeysave", data, opts)
	return err
}

// command "claudeapikeyswitch", wshserver.ClaudeApiKeySwitchCommand
func ClaudeApiKeySwitchCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "claudeapikeyswitch", nil, opts)
	return err
}

// command "codereviewwrite", wshserver.CodeReviewWriteCommand
func CodeReviewWriteCommand(w *wshutil.WshRpc, data wshrpc.CommandCodeReviewWriteData, opts *wshrpc.RpcOpts) (*wshrpc.CommandCodeReviewWriteRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandCodeReviewWriteRtnData](w, "codereviewwrite", data, opts)
	return resp, err
}

// command "conductorclosecheck", wshserver.ConductorCloseCheckCommand
func ConductorCloseCheckCommand(w *wshutil.WshRpc, data wshrpc.CommandConductorCloseCheckData, opts *wshrpc.RpcOpts) (*wshrpc.CommandConductorCloseCheckRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandConductorCloseCheckRtnData](w, "conductorclosecheck", data, opts)
	return resp, err
}

// command "consult", wshserver.ConsultCommand
func ConsultCommand(w *wshutil.WshRpc, data wshrpc.CommandConsultData, opts *wshrpc.RpcOpts) chan wshrpc.RespOrErrorUnion[wshrpc.ConsultChunk] {
	return sendRpcRequestResponseStreamHelper[wshrpc.ConsultChunk](w, "consult", data, opts)
}

// command "controllerappendoutput", wshserver.ControllerAppendOutputCommand
func ControllerAppendOutputCommand(w *wshutil.WshRpc, data wshrpc.CommandControllerAppendOutputData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "controllerappendoutput", data, opts)
	return err
}

// command "controllerdestroy", wshserver.ControllerDestroyCommand
func ControllerDestroyCommand(w *wshutil.WshRpc, data string, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "controllerdestroy", data, opts)
	return err
}

// command "controllerinput", wshserver.ControllerInputCommand
func ControllerInputCommand(w *wshutil.WshRpc, data wshrpc.CommandBlockInputData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "controllerinput", data, opts)
	return err
}

// command "controllerresync", wshserver.ControllerResyncCommand
func ControllerResyncCommand(w *wshutil.WshRpc, data wshrpc.CommandControllerResyncData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "controllerresync", data, opts)
	return err
}

// command "createblock", wshserver.CreateBlockCommand
func CreateBlockCommand(w *wshutil.WshRpc, data wshrpc.CommandCreateBlockData, opts *wshrpc.RpcOpts) (waveobj.ORef, error) {
	resp, err := sendRpcRequestCallHelper[waveobj.ORef](w, "createblock", data, opts)
	return resp, err
}

// command "createchannel", wshserver.CreateChannelCommand
func CreateChannelCommand(w *wshutil.WshRpc, data wshrpc.CommandCreateChannelData, opts *wshrpc.RpcOpts) (*waveobj.Channel, error) {
	resp, err := sendRpcRequestCallHelper[*waveobj.Channel](w, "createchannel", data, opts)
	return resp, err
}

// command "createchildrun", wshserver.CreateChildRunCommand
func CreateChildRunCommand(w *wshutil.WshRpc, data wshrpc.CommandCreateChildRunData, opts *wshrpc.RpcOpts) (*wshrpc.CommandCreateChildRunRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandCreateChildRunRtnData](w, "createchildrun", data, opts)
	return resp, err
}

// command "createproject", wshserver.CreateProjectCommand
func CreateProjectCommand(w *wshutil.WshRpc, data wshrpc.CommandCreateProjectData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "createproject", data, opts)
	return err
}

// command "createrun", wshserver.CreateRunCommand
func CreateRunCommand(w *wshutil.WshRpc, data wshrpc.CommandCreateRunData, opts *wshrpc.RpcOpts) (*wshrpc.CommandCreateRunRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandCreateRunRtnData](w, "createrun", data, opts)
	return resp, err
}

// command "createworktree", wshserver.CreateWorktreeCommand
func CreateWorktreeCommand(w *wshutil.WshRpc, data wshrpc.CommandCreateWorktreeData, opts *wshrpc.RpcOpts) (wshrpc.CommandCreateWorktreeRtnData, error) {
	resp, err := sendRpcRequestCallHelper[wshrpc.CommandCreateWorktreeRtnData](w, "createworktree", data, opts)
	return resp, err
}

// command "dagaction", wshserver.DagActionCommand
func DagActionCommand(w *wshutil.WshRpc, data wshrpc.CommandDagActionData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "dagaction", data, opts)
	return err
}

// command "daganswer", wshserver.DagAnswerCommand
func DagAnswerCommand(w *wshutil.WshRpc, data wshrpc.CommandDagAnswerData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "daganswer", data, opts)
	return err
}

// command "dagasks", wshserver.DagAsksCommand
func DagAsksCommand(w *wshutil.WshRpc, data wshrpc.CommandDagStatusData, opts *wshrpc.RpcOpts) (*wshrpc.CommandDagAsksRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandDagAsksRtnData](w, "dagasks", data, opts)
	return resp, err
}

// command "daggoalpost", wshserver.DagGoalpostCommand
func DagGoalpostCommand(w *wshutil.WshRpc, data wshrpc.CommandDagGoalpostData, opts *wshrpc.RpcOpts) (*wshrpc.CommandDagGoalpostRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandDagGoalpostRtnData](w, "daggoalpost", data, opts)
	return resp, err
}

// command "dagmerge", wshserver.DagMergeCommand
func DagMergeCommand(w *wshutil.WshRpc, data wshrpc.CommandDagMergeData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "dagmerge", data, opts)
	return err
}

// command "dagmergecontinue", wshserver.DagMergeContinueCommand
func DagMergeContinueCommand(w *wshutil.WshRpc, data wshrpc.CommandDagMergeData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "dagmergecontinue", data, opts)
	return err
}

// command "dagplanpreview", wshserver.DagPlanPreviewCommand
func DagPlanPreviewCommand(w *wshutil.WshRpc, data wshrpc.CommandDagPlanPreviewData, opts *wshrpc.RpcOpts) (*wshrpc.CommandDagPlanPreviewRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandDagPlanPreviewRtnData](w, "dagplanpreview", data, opts)
	return resp, err
}

// command "dagstatus", wshserver.DagStatusCommand
func DagStatusCommand(w *wshutil.WshRpc, data wshrpc.CommandDagStatusData, opts *wshrpc.RpcOpts) (*wshrpc.CommandDagStatusRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandDagStatusRtnData](w, "dagstatus", data, opts)
	return resp, err
}

// command "dagsubmit", wshserver.DagSubmitCommand
func DagSubmitCommand(w *wshutil.WshRpc, data wshrpc.CommandDagSubmitData, opts *wshrpc.RpcOpts) (*waveobj.TaskGroup, error) {
	resp, err := sendRpcRequestCallHelper[*waveobj.TaskGroup](w, "dagsubmit", data, opts)
	return resp, err
}

// command "decidememorychange", wshserver.DecideMemoryChangeCommand
func DecideMemoryChangeCommand(w *wshutil.WshRpc, data wshrpc.CommandDecideMemoryChangeData, opts *wshrpc.RpcOpts) (*wshrpc.MemHygieneProject, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.MemHygieneProject](w, "decidememorychange", data, opts)
	return resp, err
}

// command "deleteblock", wshserver.DeleteBlockCommand
func DeleteBlockCommand(w *wshutil.WshRpc, data wshrpc.CommandDeleteBlockData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "deleteblock", data, opts)
	return err
}

// command "deletechannel", wshserver.DeleteChannelCommand
func DeleteChannelCommand(w *wshutil.WshRpc, data wshrpc.CommandDeleteChannelData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "deletechannel", data, opts)
	return err
}

// command "deleteproject", wshserver.DeleteProjectCommand
func DeleteProjectCommand(w *wshutil.WshRpc, data wshrpc.CommandDeleteProjectData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "deleteproject", data, opts)
	return err
}

// command "detachdossieredge", wshserver.DetachDossierEdgeCommand
func DetachDossierEdgeCommand(w *wshutil.WshRpc, data wshrpc.CommandDossierEdgeData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "detachdossieredge", data, opts)
	return err
}

// command "effortauto", wshserver.EffortAutoCommand
func EffortAutoCommand(w *wshutil.WshRpc, data wshrpc.CommandEffortAutoData, opts *wshrpc.RpcOpts) (*wshrpc.CommandEffortMutateRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandEffortMutateRtnData](w, "effortauto", data, opts)
	return resp, err
}

// command "effortchangemap", wshserver.EffortChangeMapCommand
func EffortChangeMapCommand(w *wshutil.WshRpc, data wshrpc.CommandEffortChangeMapData, opts *wshrpc.RpcOpts) (*wshrpc.EffortChangeMap, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.EffortChangeMap](w, "effortchangemap", data, opts)
	return resp, err
}

// command "effortcreate", wshserver.EffortCreateCommand
func EffortCreateCommand(w *wshutil.WshRpc, data wshrpc.CommandEffortCreateData, opts *wshrpc.RpcOpts) (*wshrpc.CommandEffortCreateRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandEffortCreateRtnData](w, "effortcreate", data, opts)
	return resp, err
}

// command "effortdelete", wshserver.EffortDeleteCommand
func EffortDeleteCommand(w *wshutil.WshRpc, data wshrpc.CommandEffortDeleteData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "effortdelete", data, opts)
	return err
}

// command "effortget", wshserver.EffortGetCommand
func EffortGetCommand(w *wshutil.WshRpc, data wshrpc.CommandEffortGetData, opts *wshrpc.RpcOpts) (*wshrpc.CommandEffortGetRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandEffortGetRtnData](w, "effortget", data, opts)
	return resp, err
}

// command "effortlist", wshserver.EffortListCommand
func EffortListCommand(w *wshutil.WshRpc, data wshrpc.CommandEffortListData, opts *wshrpc.RpcOpts) (*wshrpc.CommandEffortListRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandEffortListRtnData](w, "effortlist", data, opts)
	return resp, err
}

// command "effortmerge", wshserver.EffortMergeCommand
func EffortMergeCommand(w *wshutil.WshRpc, data wshrpc.CommandEffortMergeData, opts *wshrpc.RpcOpts) (*waveobj.RunLand, error) {
	resp, err := sendRpcRequestCallHelper[*waveobj.RunLand](w, "effortmerge", data, opts)
	return resp, err
}

// command "effortmutate", wshserver.EffortMutateCommand
func EffortMutateCommand(w *wshutil.WshRpc, data wshrpc.CommandEffortMutateData, opts *wshrpc.RpcOpts) (*wshrpc.CommandEffortMutateRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandEffortMutateRtnData](w, "effortmutate", data, opts)
	return resp, err
}

// command "effortreground", wshserver.EffortRegroundCommand
func EffortRegroundCommand(w *wshutil.WshRpc, data wshrpc.CommandEffortRegroundData, opts *wshrpc.RpcOpts) (*wshrpc.CommandEffortRegroundRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandEffortRegroundRtnData](w, "effortreground", data, opts)
	return resp, err
}

// command "eventpublish", wshserver.EventPublishCommand
func EventPublishCommand(w *wshutil.WshRpc, data wps.WaveEvent, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "eventpublish", data, opts)
	return err
}

// command "eventreadhistory", wshserver.EventReadHistoryCommand
func EventReadHistoryCommand(w *wshutil.WshRpc, data wshrpc.CommandEventReadHistoryData, opts *wshrpc.RpcOpts) ([]*wps.WaveEvent, error) {
	resp, err := sendRpcRequestCallHelper[[]*wps.WaveEvent](w, "eventreadhistory", data, opts)
	return resp, err
}

// command "eventrecv", wshserver.EventRecvCommand
func EventRecvCommand(w *wshutil.WshRpc, data wps.WaveEvent, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "eventrecv", data, opts)
	return err
}

// command "eventsub", wshserver.EventSubCommand
func EventSubCommand(w *wshutil.WshRpc, data wps.SubscriptionRequest, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "eventsub", data, opts)
	return err
}

// command "eventunsub", wshserver.EventUnsubCommand
func EventUnsubCommand(w *wshutil.WshRpc, data string, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "eventunsub", data, opts)
	return err
}

// command "filecreate", wshserver.FileCreateCommand
func FileCreateCommand(w *wshutil.WshRpc, data wshrpc.FileData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "filecreate", data, opts)
	return err
}

// command "filedelete", wshserver.FileDeleteCommand
func FileDeleteCommand(w *wshutil.WshRpc, data wshrpc.CommandDeleteFileData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "filedelete", data, opts)
	return err
}

// command "fileinfo", wshserver.FileInfoCommand
func FileInfoCommand(w *wshutil.WshRpc, data wshrpc.FileData, opts *wshrpc.RpcOpts) (*wshrpc.FileInfo, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.FileInfo](w, "fileinfo", data, opts)
	return resp, err
}

// command "filejoin", wshserver.FileJoinCommand
func FileJoinCommand(w *wshutil.WshRpc, data []string, opts *wshrpc.RpcOpts) (*wshrpc.FileInfo, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.FileInfo](w, "filejoin", data, opts)
	return resp, err
}

// command "filemkdir", wshserver.FileMkdirCommand
func FileMkdirCommand(w *wshutil.WshRpc, data wshrpc.FileData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "filemkdir", data, opts)
	return err
}

// command "filemove", wshserver.FileMoveCommand
func FileMoveCommand(w *wshutil.WshRpc, data wshrpc.CommandFileCopyData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "filemove", data, opts)
	return err
}

// command "fileread", wshserver.FileReadCommand
func FileReadCommand(w *wshutil.WshRpc, data wshrpc.FileData, opts *wshrpc.RpcOpts) (*wshrpc.FileData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.FileData](w, "fileread", data, opts)
	return resp, err
}

// command "filewrite", wshserver.FileWriteCommand
func FileWriteCommand(w *wshutil.WshRpc, data wshrpc.FileData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "filewrite", data, opts)
	return err
}

// command "getagenttranscript", wshserver.GetAgentTranscriptCommand
func GetAgentTranscriptCommand(w *wshutil.WshRpc, data wshrpc.CommandGetAgentTranscriptData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetAgentTranscriptRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetAgentTranscriptRtnData](w, "getagenttranscript", data, opts)
	return resp, err
}

// command "getallbadges", wshserver.GetAllBadgesCommand
func GetAllBadgesCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) ([]baseds.BadgeEvent, error) {
	resp, err := sendRpcRequestCallHelper[[]baseds.BadgeEvent](w, "getallbadges", nil, opts)
	return resp, err
}

// command "getattention", wshserver.GetAttentionCommand
func GetAttentionCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetAttentionRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetAttentionRtnData](w, "getattention", nil, opts)
	return resp, err
}

// command "getbackgroundagents", wshserver.GetBackgroundAgentsCommand
func GetBackgroundAgentsCommand(w *wshutil.WshRpc, data wshrpc.CommandGetBackgroundAgentsData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetBackgroundAgentsRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetBackgroundAgentsRtnData](w, "getbackgroundagents", data, opts)
	return resp, err
}

// command "getcachestatus", wshserver.GetCacheStatusCommand
func GetCacheStatusCommand(w *wshutil.WshRpc, data wshrpc.CommandGetCacheStatusData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetCacheStatusRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetCacheStatusRtnData](w, "getcachestatus", data, opts)
	return resp, err
}

// command "getchannelmessages", wshserver.GetChannelMessagesCommand
func GetChannelMessagesCommand(w *wshutil.WshRpc, data wshrpc.CommandGetChannelMessagesData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetChannelMessagesRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetChannelMessagesRtnData](w, "getchannelmessages", data, opts)
	return resp, err
}

// command "getchannelrunchanges", wshserver.GetChannelRunChangesCommand
func GetChannelRunChangesCommand(w *wshutil.WshRpc, data wshrpc.CommandGetChannelRunChangesData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetChannelRunChangesRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetChannelRunChangesRtnData](w, "getchannelrunchanges", data, opts)
	return resp, err
}

// command "getchannels", wshserver.GetChannelsCommand
func GetChannelsCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetChannelsRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetChannelsRtnData](w, "getchannels", nil, opts)
	return resp, err
}

// command "getclaudelivecommands", wshserver.GetClaudeLiveCommandsCommand
func GetClaudeLiveCommandsCommand(w *wshutil.WshRpc, data wshrpc.CommandGetClaudeLiveCommandsData, opts *wshrpc.RpcOpts) ([]wshrpc.ClaudeCommandInfo, error) {
	resp, err := sendRpcRequestCallHelper[[]wshrpc.ClaudeCommandInfo](w, "getclaudelivecommands", data, opts)
	return resp, err
}

// command "getclaudesession", wshserver.GetClaudeSessionCommand
func GetClaudeSessionCommand(w *wshutil.WshRpc, data wshrpc.CommandGetClaudeSessionData, opts *wshrpc.RpcOpts) (wshrpc.ClaudeSessionSnapshot, error) {
	resp, err := sendRpcRequestCallHelper[wshrpc.ClaudeSessionSnapshot](w, "getclaudesession", data, opts)
	return resp, err
}

// command "getcockpitseed", wshserver.GetCockpitSeedCommand
func GetCockpitSeedCommand(w *wshutil.WshRpc, data wshrpc.CommandGetCockpitSeedData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetCockpitSeedRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetCockpitSeedRtnData](w, "getcockpitseed", data, opts)
	return resp, err
}

// command "getdossier", wshserver.GetDossierCommand
func GetDossierCommand(w *wshutil.WshRpc, data wshrpc.CommandGetDossierData, opts *wshrpc.RpcOpts) (*wshrpc.DossierDetail, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.DossierDetail](w, "getdossier", data, opts)
	return resp, err
}

// command "getfullconfig", wshserver.GetFullConfigCommand
func GetFullConfigCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (wconfig.FullConfigType, error) {
	resp, err := sendRpcRequestCallHelper[wconfig.FullConfigType](w, "getfullconfig", nil, opts)
	return resp, err
}

// command "getglobalprofile", wshserver.GetGlobalProfileCommand
func GetGlobalProfileCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*waveobj.JarvisProfile, error) {
	resp, err := sendRpcRequestCallHelper[*waveobj.JarvisProfile](w, "getglobalprofile", nil, opts)
	return resp, err
}

// command "getjarvisprofile", wshserver.GetJarvisProfileCommand
func GetJarvisProfileCommand(w *wshutil.WshRpc, data wshrpc.CommandGetJarvisProfileData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetJarvisProfileRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetJarvisProfileRtnData](w, "getjarvisprofile", data, opts)
	return resp, err
}

// command "getlatestresume", wshserver.GetLatestResumeCommand
func GetLatestResumeCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetLatestResumeRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetLatestResumeRtnData](w, "getlatestresume", nil, opts)
	return resp, err
}

// command "getmeta", wshserver.GetMetaCommand
func GetMetaCommand(w *wshutil.WshRpc, data wshrpc.CommandGetMetaData, opts *wshrpc.RpcOpts) (waveobj.MetaMapType, error) {
	resp, err := sendRpcRequestCallHelper[waveobj.MetaMapType](w, "getmeta", data, opts)
	return resp, err
}

// command "getrecentsessions", wshserver.GetRecentSessionsCommand
func GetRecentSessionsCommand(w *wshutil.WshRpc, data wshrpc.CommandGetRecentSessionsData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetRecentSessionsRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetRecentSessionsRtnData](w, "getrecentsessions", data, opts)
	return resp, err
}

// command "getrtinfo", wshserver.GetRTInfoCommand
func GetRTInfoCommand(w *wshutil.WshRpc, data wshrpc.CommandGetRTInfoData, opts *wshrpc.RpcOpts) (*waveobj.ObjRTInfo, error) {
	resp, err := sendRpcRequestCallHelper[*waveobj.ObjRTInfo](w, "getrtinfo", data, opts)
	return resp, err
}

// command "getrun", wshserver.GetRunCommand
func GetRunCommand(w *wshutil.WshRpc, data wshrpc.CommandGetRunData, opts *wshrpc.RpcOpts) (*waveobj.Run, error) {
	resp, err := sendRpcRequestCallHelper[*waveobj.Run](w, "getrun", data, opts)
	return resp, err
}

// command "getsecretsnames", wshserver.GetSecretsNamesCommand
func GetSecretsNamesCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) ([]string, error) {
	resp, err := sendRpcRequestCallHelper[[]string](w, "getsecretsnames", nil, opts)
	return resp, err
}

// command "getsessiongroup", wshserver.GetSessionGroupCommand
func GetSessionGroupCommand(w *wshutil.WshRpc, data wshrpc.CommandGetSessionGroupData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetSessionGroupRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetSessionGroupRtnData](w, "getsessiongroup", data, opts)
	return resp, err
}

// command "getsessionsactivity", wshserver.GetSessionsActivityCommand
func GetSessionsActivityCommand(w *wshutil.WshRpc, data wshrpc.CommandGetSessionsActivityData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetSessionsActivityRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetSessionsActivityRtnData](w, "getsessionsactivity", data, opts)
	return resp, err
}

// command "getsubagents", wshserver.GetSubagentsCommand
func GetSubagentsCommand(w *wshutil.WshRpc, data wshrpc.CommandGetSubagentsData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetSubagentsRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetSubagentsRtnData](w, "getsubagents", data, opts)
	return resp, err
}

// command "gettranscripttokens", wshserver.GetTranscriptTokensCommand
func GetTranscriptTokensCommand(w *wshutil.WshRpc, data wshrpc.CommandGetTranscriptTokensData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetTranscriptTokensRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetTranscriptTokensRtnData](w, "gettranscripttokens", data, opts)
	return resp, err
}

// command "gettranscriptusage", wshserver.GetTranscriptUsageCommand
func GetTranscriptUsageCommand(w *wshutil.WshRpc, data wshrpc.CommandGetTranscriptUsageData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetTranscriptUsageRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetTranscriptUsageRtnData](w, "gettranscriptusage", data, opts)
	return resp, err
}

// command "getusagestats", wshserver.GetUsageStatsCommand
func GetUsageStatsCommand(w *wshutil.WshRpc, data wshrpc.CommandGetUsageStatsData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetUsageStatsRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetUsageStatsRtnData](w, "getusagestats", data, opts)
	return resp, err
}

// command "getwindowtokens", wshserver.GetWindowTokensCommand
func GetWindowTokensCommand(w *wshutil.WshRpc, data wshrpc.CommandGetWindowTokensData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetWindowTokensRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetWindowTokensRtnData](w, "getwindowtokens", data, opts)
	return resp, err
}

// command "getworkflowscan", wshserver.GetWorkflowScanCommand
func GetWorkflowScanCommand(w *wshutil.WshRpc, data wshrpc.CommandGetWorkflowScanData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetWorkflowScanRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetWorkflowScanRtnData](w, "getworkflowscan", data, opts)
	return resp, err
}

// command "gitagentedits", wshserver.GitAgentEditsCommand
func GitAgentEditsCommand(w *wshutil.WshRpc, data wshrpc.CommandGitAgentEditsData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGitAgentEditsRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGitAgentEditsRtnData](w, "gitagentedits", data, opts)
	return resp, err
}

// command "gitblame", wshserver.GitBlameCommand
func GitBlameCommand(w *wshutil.WshRpc, data wshrpc.CommandGitBlameData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGitBlameRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGitBlameRtnData](w, "gitblame", data, opts)
	return resp, err
}

// command "gitchanges", wshserver.GitChangesCommand
func GitChangesCommand(w *wshutil.WshRpc, data wshrpc.CommandGitChangesData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGitChangesRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGitChangesRtnData](w, "gitchanges", data, opts)
	return resp, err
}

// command "gitcommitchanges", wshserver.GitCommitChangesCommand
func GitCommitChangesCommand(w *wshutil.WshRpc, data wshrpc.CommandGitCommitChangesData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGitCommitChangesRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGitCommitChangesRtnData](w, "gitcommitchanges", data, opts)
	return resp, err
}

// command "gitcomparechanges", wshserver.GitCompareChangesCommand
func GitCompareChangesCommand(w *wshutil.WshRpc, data wshrpc.CommandGitCompareChangesData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGitCompareChangesRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGitCompareChangesRtnData](w, "gitcomparechanges", data, opts)
	return resp, err
}

// command "gitdivergence", wshserver.GitDivergenceCommand
func GitDivergenceCommand(w *wshutil.WshRpc, data wshrpc.CommandGitDivergenceData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGitDivergenceRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGitDivergenceRtnData](w, "gitdivergence", data, opts)
	return resp, err
}

// command "gitfetch", wshserver.GitFetchCommand
func GitFetchCommand(w *wshutil.WshRpc, data wshrpc.CommandGitFetchData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGitFetchRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGitFetchRtnData](w, "gitfetch", data, opts)
	return resp, err
}

// command "gitfileatref", wshserver.GitFileAtRefCommand
func GitFileAtRefCommand(w *wshutil.WshRpc, data wshrpc.CommandGitFileAtRefData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGitFileAtRefRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGitFileAtRefRtnData](w, "gitfileatref", data, opts)
	return resp, err
}

// command "gitgrep", wshserver.GitGrepCommand
func GitGrepCommand(w *wshutil.WshRpc, data wshrpc.CommandGitGrepData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGitGrepRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGitGrepRtnData](w, "gitgrep", data, opts)
	return resp, err
}

// command "githistory", wshserver.GitHistoryCommand
func GitHistoryCommand(w *wshutil.WshRpc, data wshrpc.CommandGitHistoryData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGitHistoryRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGitHistoryRtnData](w, "githistory", data, opts)
	return resp, err
}

// command "gitlistfiles", wshserver.GitListFilesCommand
func GitListFilesCommand(w *wshutil.WshRpc, data wshrpc.CommandGitListFilesData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGitListFilesRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGitListFilesRtnData](w, "gitlistfiles", data, opts)
	return resp, err
}

// command "gitlistworktrees", wshserver.GitListWorktreesCommand
func GitListWorktreesCommand(w *wshutil.WshRpc, data wshrpc.CommandGitListWorktreesData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGitListWorktreesRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGitListWorktreesRtnData](w, "gitlistworktrees", data, opts)
	return resp, err
}

// command "gitpatch", wshserver.GitPatchCommand
func GitPatchCommand(w *wshutil.WshRpc, data wshrpc.CommandGitPatchData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGitPatchRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGitPatchRtnData](w, "gitpatch", data, opts)
	return resp, err
}

// command "gitpush", wshserver.GitPushCommand
func GitPushCommand(w *wshutil.WshRpc, data wshrpc.CommandGitPushData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGitPushRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGitPushRtnData](w, "gitpush", data, opts)
	return resp, err
}

// command "jarvisctx", wshserver.JarvisCtxCommand
func JarvisCtxCommand(w *wshutil.WshRpc, data wshrpc.CommandJarvisCtxData, opts *wshrpc.RpcOpts) (*wshrpc.CommandJarvisCtxRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandJarvisCtxRtnData](w, "jarvisctx", data, opts)
	return resp, err
}

// command "jarvisdesign", wshserver.JarvisDesignCommand
func JarvisDesignCommand(w *wshutil.WshRpc, data wshrpc.CommandJarvisDesignData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "jarvisdesign", data, opts)
	return err
}

// command "jarvisrunevents", wshserver.JarvisRunEventsCommand
func JarvisRunEventsCommand(w *wshutil.WshRpc, data wshrpc.CommandJarvisRunEventsData, opts *wshrpc.RpcOpts) (*wshrpc.CommandJarvisRunEventsRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandJarvisRunEventsRtnData](w, "jarvisrunevents", data, opts)
	return resp, err
}

// command "jarvisstate", wshserver.JarvisStateCommand
func JarvisStateCommand(w *wshutil.WshRpc, data wshrpc.CommandJarvisStateData, opts *wshrpc.RpcOpts) (*wshrpc.CommandJarvisStateRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandJarvisStateRtnData](w, "jarvisstate", data, opts)
	return resp, err
}

// command "jarvisstatus", wshserver.JarvisStatusCommand
func JarvisStatusCommand(w *wshutil.WshRpc, data wshrpc.CommandJarvisStatusData, opts *wshrpc.RpcOpts) (*wshrpc.CommandJarvisStatusRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandJarvisStatusRtnData](w, "jarvisstatus", data, opts)
	return resp, err
}

// command "jiraattachmentread", wshserver.JiraAttachmentReadCommand
func JiraAttachmentReadCommand(w *wshutil.WshRpc, data wshrpc.CommandJiraAttachmentReadData, opts *wshrpc.RpcOpts) (*wshrpc.CommandJiraAttachmentReadRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandJiraAttachmentReadRtnData](w, "jiraattachmentread", data, opts)
	return resp, err
}

// command "jiraattachments", wshserver.JiraAttachmentsCommand
func JiraAttachmentsCommand(w *wshutil.WshRpc, data wshrpc.CommandJiraAttachmentsData, opts *wshrpc.RpcOpts) (*wshrpc.CommandJiraAttachmentsRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandJiraAttachmentsRtnData](w, "jiraattachments", data, opts)
	return resp, err
}

// command "jiracheck", wshserver.JiraCheckCommand
func JiraCheckCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.CommandJiraCheckRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandJiraCheckRtnData](w, "jiracheck", nil, opts)
	return resp, err
}

// command "jiraconnection", wshserver.JiraConnectionCommand
func JiraConnectionCommand(w *wshutil.WshRpc, data wshrpc.CommandJiraConnectionData, opts *wshrpc.RpcOpts) (*wshrpc.JiraConnection, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.JiraConnection](w, "jiraconnection", data, opts)
	return resp, err
}

// command "jirapost", wshserver.JiraPostCommand
func JiraPostCommand(w *wshutil.WshRpc, data wshrpc.CommandJiraPostData, opts *wshrpc.RpcOpts) (*wshrpc.CommandJiraPostRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandJiraPostRtnData](w, "jirapost", data, opts)
	return resp, err
}

// command "jirapostdraft", wshserver.JiraPostDraftCommand
func JiraPostDraftCommand(w *wshutil.WshRpc, data wshrpc.CommandJiraPostDraftData, opts *wshrpc.RpcOpts) (*wshrpc.CommandJiraPostDraftRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandJiraPostDraftRtnData](w, "jirapostdraft", data, opts)
	return resp, err
}

// command "jirapostsummaries", wshserver.JiraPostSummariesCommand
func JiraPostSummariesCommand(w *wshutil.WshRpc, data wshrpc.CommandJiraPostDraftData, opts *wshrpc.RpcOpts) (*wshrpc.CommandJiraPostSummariesRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandJiraPostSummariesRtnData](w, "jirapostsummaries", data, opts)
	return resp, err
}

// command "jirashow", wshserver.JiraShowCommand
func JiraShowCommand(w *wshutil.WshRpc, data wshrpc.CommandJiraShowData, opts *wshrpc.RpcOpts) (*wshrpc.CommandJiraShowRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandJiraShowRtnData](w, "jirashow", data, opts)
	return resp, err
}

// command "jobdismiss", wshserver.JobDismissCommand
func JobDismissCommand(w *wshutil.WshRpc, data wshrpc.CommandJobDismissData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "jobdismiss", data, opts)
	return err
}

// command "jobkill", wshserver.JobKillCommand
func JobKillCommand(w *wshutil.WshRpc, data wshrpc.CommandJobKillData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "jobkill", data, opts)
	return err
}

// command "joblist", wshserver.JobListCommand
func JobListCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) ([]*waveobj.Job, error) {
	resp, err := sendRpcRequestCallHelper[[]*waveobj.Job](w, "joblist", nil, opts)
	return resp, err
}

// command "jobstart", wshserver.JobStartCommand
func JobStartCommand(w *wshutil.WshRpc, data wshrpc.CommandJobStartData, opts *wshrpc.RpcOpts) (*wshrpc.CommandJobStartRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandJobStartRtnData](w, "jobstart", data, opts)
	return resp, err
}

// command "jobwait", wshserver.JobWaitCommand
func JobWaitCommand(w *wshutil.WshRpc, data wshrpc.CommandJobWaitData, opts *wshrpc.RpcOpts) (*wshrpc.CommandJobWaitRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandJobWaitRtnData](w, "jobwait", data, opts)
	return resp, err
}

// command "judgelist", wshserver.JudgeListCommand
func JudgeListCommand(w *wshutil.WshRpc, data wshrpc.CommandJudgeListData, opts *wshrpc.RpcOpts) ([]*wshrpc.JudgeRecord, error) {
	resp, err := sendRpcRequestCallHelper[[]*wshrpc.JudgeRecord](w, "judgelist", data, opts)
	return resp, err
}

// command "judgesend", wshserver.JudgeSendCommand
func JudgeSendCommand(w *wshutil.WshRpc, data wshrpc.CommandJudgeSendData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "judgesend", data, opts)
	return err
}

// command "judgestart", wshserver.JudgeStartCommand
func JudgeStartCommand(w *wshutil.WshRpc, data wshrpc.CommandJudgeStartData, opts *wshrpc.RpcOpts) (*wshrpc.JudgeRecord, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.JudgeRecord](w, "judgestart", data, opts)
	return resp, err
}

// command "landrun", wshserver.LandRunCommand
func LandRunCommand(w *wshutil.WshRpc, data wshrpc.CommandLandRunData, opts *wshrpc.RpcOpts) (*waveobj.RunLand, error) {
	resp, err := sendRpcRequestCallHelper[*waveobj.RunLand](w, "landrun", data, opts)
	return resp, err
}

// command "launchagenttab", wshserver.LaunchAgentTabCommand
func LaunchAgentTabCommand(w *wshutil.WshRpc, data wshrpc.CommandLaunchAgentTabData, opts *wshrpc.RpcOpts) (*wshrpc.CommandLaunchAgentTabRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandLaunchAgentTabRtnData](w, "launchagenttab", data, opts)
	return resp, err
}

// command "listbranches", wshserver.ListBranchesCommand
func ListBranchesCommand(w *wshutil.WshRpc, data wshrpc.CommandListBranchesData, opts *wshrpc.RpcOpts) (wshrpc.CommandListBranchesRtnData, error) {
	resp, err := sendRpcRequestCallHelper[wshrpc.CommandListBranchesRtnData](w, "listbranches", data, opts)
	return resp, err
}

// command "listchannelruns", wshserver.ListChannelRunsCommand
func ListChannelRunsCommand(w *wshutil.WshRpc, data wshrpc.CommandListChannelRunsData, opts *wshrpc.RpcOpts) (*wshrpc.CommandGetChannelRunsRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandGetChannelRunsRtnData](w, "listchannelruns", data, opts)
	return resp, err
}

// command "listdetachededges", wshserver.ListDetachedEdgesCommand
func ListDetachedEdgesCommand(w *wshutil.WshRpc, data wshrpc.CommandListDetachedEdgesData, opts *wshrpc.RpcOpts) (*wshrpc.CommandListDetachedEdgesRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandListDetachedEdgesRtnData](w, "listdetachededges", data, opts)
	return resp, err
}

// command "listdossiers", wshserver.ListDossiersCommand
func ListDossiersCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.CommandListDossiersRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandListDossiersRtnData](w, "listdossiers", nil, opts)
	return resp, err
}

// command "listharnesses", wshserver.ListHarnessesCommand
func ListHarnessesCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.CommandListHarnessesRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandListHarnessesRtnData](w, "listharnesses", nil, opts)
	return resp, err
}

// command "listmemoryhygiene", wshserver.ListMemoryHygieneCommand
func ListMemoryHygieneCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.CommandListMemoryHygieneRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandListMemoryHygieneRtnData](w, "listmemoryhygiene", nil, opts)
	return resp, err
}

// command "listrefusedroutes", wshserver.ListRefusedRoutesCommand
func ListRefusedRoutesCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.CommandListRefusedRoutesRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandListRefusedRoutesRtnData](w, "listrefusedroutes", nil, opts)
	return resp, err
}

// command "listtaskdossiers", wshserver.ListTaskDossiersCommand
func ListTaskDossiersCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.CommandListTaskDossiersRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandListTaskDossiersRtnData](w, "listtaskdossiers", nil, opts)
	return resp, err
}

// command "message", wshserver.MessageCommand
func MessageCommand(w *wshutil.WshRpc, data wshrpc.CommandMessageData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "message", data, opts)
	return err
}

// command "noteadd", wshserver.NoteAddCommand
func NoteAddCommand(w *wshutil.WshRpc, data wshrpc.CommandNoteAddData, opts *wshrpc.RpcOpts) (*waveobj.UserNote, error) {
	resp, err := sendRpcRequestCallHelper[*waveobj.UserNote](w, "noteadd", data, opts)
	return resp, err
}

// command "notedelete", wshserver.NoteDeleteCommand
func NoteDeleteCommand(w *wshutil.WshRpc, data wshrpc.CommandNoteDeleteData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "notedelete", data, opts)
	return err
}

// command "notelist", wshserver.NoteListCommand
func NoteListCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) ([]*waveobj.UserNote, error) {
	resp, err := sendRpcRequestCallHelper[[]*waveobj.UserNote](w, "notelist", nil, opts)
	return resp, err
}

// command "noteupdate", wshserver.NoteUpdateCommand
func NoteUpdateCommand(w *wshutil.WshRpc, data wshrpc.CommandNoteUpdateData, opts *wshrpc.RpcOpts) (*wshrpc.CommandNoteUpdateRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandNoteUpdateRtnData](w, "noteupdate", data, opts)
	return resp, err
}

// command "notify", wshserver.NotifyCommand
func NotifyCommand(w *wshutil.WshRpc, data wshrpc.NotifyCommandData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "notify", data, opts)
	return err
}

// command "path", wshserver.PathCommand
func PathCommand(w *wshutil.WshRpc, data wshrpc.PathCommandData, opts *wshrpc.RpcOpts) (string, error) {
	resp, err := sendRpcRequestCallHelper[string](w, "path", data, opts)
	return resp, err
}

// command "postchannelmessage", wshserver.PostChannelMessageCommand
func PostChannelMessageCommand(w *wshutil.WshRpc, data wshrpc.CommandPostChannelMessageData, opts *wshrpc.RpcOpts) (*waveobj.ChannelMessage, error) {
	resp, err := sendRpcRequestCallHelper[*waveobj.ChannelMessage](w, "postchannelmessage", data, opts)
	return resp, err
}

// command "readvaultnote", wshserver.ReadVaultNoteCommand
func ReadVaultNoteCommand(w *wshutil.WshRpc, data wshrpc.CommandReadVaultNoteData, opts *wshrpc.RpcOpts) (*wshrpc.CommandReadVaultNoteRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandReadVaultNoteRtnData](w, "readvaultnote", data, opts)
	return resp, err
}

// command "refreshroutecatalog", wshserver.RefreshRouteCatalogCommand
func RefreshRouteCatalogCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "refreshroutecatalog", nil, opts)
	return err
}

// command "remotefilecopy", wshserver.RemoteFileCopyCommand
func RemoteFileCopyCommand(w *wshutil.WshRpc, data wshrpc.CommandFileCopyData, opts *wshrpc.RpcOpts) (bool, error) {
	resp, err := sendRpcRequestCallHelper[bool](w, "remotefilecopy", data, opts)
	return resp, err
}

// command "remotefiledelete", wshserver.RemoteFileDeleteCommand
func RemoteFileDeleteCommand(w *wshutil.WshRpc, data wshrpc.CommandDeleteFileData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "remotefiledelete", data, opts)
	return err
}

// command "remotefileinfo", wshserver.RemoteFileInfoCommand
func RemoteFileInfoCommand(w *wshutil.WshRpc, data string, opts *wshrpc.RpcOpts) (*wshrpc.FileInfo, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.FileInfo](w, "remotefileinfo", data, opts)
	return resp, err
}

// command "remotefilejoin", wshserver.RemoteFileJoinCommand
func RemoteFileJoinCommand(w *wshutil.WshRpc, data []string, opts *wshrpc.RpcOpts) (*wshrpc.FileInfo, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.FileInfo](w, "remotefilejoin", data, opts)
	return resp, err
}

// command "remotefilemove", wshserver.RemoteFileMoveCommand
func RemoteFileMoveCommand(w *wshutil.WshRpc, data wshrpc.CommandFileCopyData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "remotefilemove", data, opts)
	return err
}

// command "remotefilestream", wshserver.RemoteFileStreamCommand
func RemoteFileStreamCommand(w *wshutil.WshRpc, data wshrpc.CommandRemoteFileStreamData, opts *wshrpc.RpcOpts) (*wshrpc.FileInfo, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.FileInfo](w, "remotefilestream", data, opts)
	return resp, err
}

// command "remotelistentries", wshserver.RemoteListEntriesCommand
func RemoteListEntriesCommand(w *wshutil.WshRpc, data wshrpc.CommandRemoteListEntriesData, opts *wshrpc.RpcOpts) chan wshrpc.RespOrErrorUnion[wshrpc.CommandRemoteListEntriesRtnData] {
	return sendRpcRequestResponseStreamHelper[wshrpc.CommandRemoteListEntriesRtnData](w, "remotelistentries", data, opts)
}

// command "remotemkdir", wshserver.RemoteMkdirCommand
func RemoteMkdirCommand(w *wshutil.WshRpc, data string, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "remotemkdir", data, opts)
	return err
}

// command "remoteoff", wshserver.RemoteOffCommand
func RemoteOffCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.RemoteStatusData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.RemoteStatusData](w, "remoteoff", nil, opts)
	return resp, err
}

// command "remoteon", wshserver.RemoteOnCommand
func RemoteOnCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.RemoteStatusData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.RemoteStatusData](w, "remoteon", nil, opts)
	return resp, err
}

// command "remotesetup", wshserver.RemoteSetupCommand
func RemoteSetupCommand(w *wshutil.WshRpc, data wshrpc.CommandRemoteSetupData, opts *wshrpc.RpcOpts) (*wshrpc.RemoteStatusData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.RemoteStatusData](w, "remotesetup", data, opts)
	return resp, err
}

// command "remotestatus", wshserver.RemoteStatusCommand
func RemoteStatusCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.RemoteStatusData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.RemoteStatusData](w, "remotestatus", nil, opts)
	return resp, err
}

// command "remotewritefile", wshserver.RemoteWriteFileCommand
func RemoteWriteFileCommand(w *wshutil.WshRpc, data wshrpc.FileData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "remotewritefile", data, opts)
	return err
}

// command "reportrunphase", wshserver.ReportRunPhaseCommand
func ReportRunPhaseCommand(w *wshutil.WshRpc, data wshrpc.CommandReportRunPhaseData, opts *wshrpc.RpcOpts) (*wshrpc.CommandReportRunPhaseRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandReportRunPhaseRtnData](w, "reportrunphase", data, opts)
	return resp, err
}

// command "requestclaudesession", wshserver.RequestClaudeSessionCommand
func RequestClaudeSessionCommand(w *wshutil.WshRpc, data wshrpc.CommandRequestClaudeSessionData, opts *wshrpc.RpcOpts) (bool, error) {
	resp, err := sendRpcRequestCallHelper[bool](w, "requestclaudesession", data, opts)
	return resp, err
}

// command "resmonkill", wshserver.ResMonKillCommand
func ResMonKillCommand(w *wshutil.WshRpc, data wshrpc.CommandResMonKillData, opts *wshrpc.RpcOpts) (*wshrpc.ResMonKillRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.ResMonKillRtnData](w, "resmonkill", data, opts)
	return resp, err
}

// command "resmonkillchildren", wshserver.ResMonKillChildrenCommand
func ResMonKillChildrenCommand(w *wshutil.WshRpc, data wshrpc.CommandResMonKillChildrenData, opts *wshrpc.RpcOpts) (*wshrpc.ResMonKillRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.ResMonKillRtnData](w, "resmonkillchildren", data, opts)
	return resp, err
}

// command "resmonkillshelltask", wshserver.ResMonKillShellTaskCommand
func ResMonKillShellTaskCommand(w *wshutil.WshRpc, data wshrpc.CommandResMonKillShellTaskData, opts *wshrpc.RpcOpts) (*wshrpc.ResMonKillRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.ResMonKillRtnData](w, "resmonkillshelltask", data, opts)
	return resp, err
}

// command "resmonsnapshot", wshserver.ResMonSnapshotCommand
func ResMonSnapshotCommand(w *wshutil.WshRpc, data wshrpc.CommandResMonSnapshotData, opts *wshrpc.RpcOpts) (*wshrpc.ResMonSnapshotData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.ResMonSnapshotData](w, "resmonsnapshot", data, opts)
	return resp, err
}

// command "resolveambient", wshserver.ResolveAmbientCommand
func ResolveAmbientCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.CommandResolveAmbientRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandResolveAmbientRtnData](w, "resolveambient", nil, opts)
	return resp, err
}

// command "resolvedossieredges", wshserver.ResolveDossierEdgesCommand
func ResolveDossierEdgesCommand(w *wshutil.WshRpc, data wshrpc.CommandResolveDossierEdgesData, opts *wshrpc.RpcOpts) (*wshrpc.CommandResolveDossierEdgesRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandResolveDossierEdgesRtnData](w, "resolvedossieredges", data, opts)
	return resp, err
}

// command "resolvefocusscope", wshserver.ResolveFocusScopeCommand
func ResolveFocusScopeCommand(w *wshutil.WshRpc, data wshrpc.CommandResolveFocusScopeData, opts *wshrpc.RpcOpts) (*wshrpc.SpaceScope, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.SpaceScope](w, "resolvefocusscope", data, opts)
	return resp, err
}

// command "resolveids", wshserver.ResolveIdsCommand
func ResolveIdsCommand(w *wshutil.WshRpc, data wshrpc.CommandResolveIdsData, opts *wshrpc.RpcOpts) (wshrpc.CommandResolveIdsRtnData, error) {
	resp, err := sendRpcRequestCallHelper[wshrpc.CommandResolveIdsRtnData](w, "resolveids", data, opts)
	return resp, err
}

// command "routeannounce", wshserver.RouteAnnounceCommand
func RouteAnnounceCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "routeannounce", nil, opts)
	return err
}

// command "routeunannounce", wshserver.RouteUnannounceCommand
func RouteUnannounceCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "routeunannounce", nil, opts)
	return err
}

// command "runanswer", wshserver.RunAnswerCommand
func RunAnswerCommand(w *wshutil.WshRpc, data wshrpc.CommandRunAnswerData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "runanswer", data, opts)
	return err
}

// command "runasks", wshserver.RunAsksCommand
func RunAsksCommand(w *wshutil.WshRpc, data wshrpc.CommandRunAskData, opts *wshrpc.RpcOpts) (*wshrpc.CommandDagAsksRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandDagAsksRtnData](w, "runasks", data, opts)
	return resp, err
}

// command "rundesignattach", wshserver.RunDesignAttachCommand
func RunDesignAttachCommand(w *wshutil.WshRpc, data wshrpc.CommandRunDesignAttachData, opts *wshrpc.RpcOpts) (*wshrpc.CommandRunDesignAttachRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandRunDesignAttachRtnData](w, "rundesignattach", data, opts)
	return resp, err
}

// command "rundesignwaiting", wshserver.RunDesignWaitingCommand
func RunDesignWaitingCommand(w *wshutil.WshRpc, data wshrpc.CommandRunDesignWaitingData, opts *wshrpc.RpcOpts) (*wshrpc.CommandRunDesignAttachRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandRunDesignAttachRtnData](w, "rundesignwaiting", data, opts)
	return resp, err
}

// command "runtranscriptpath", wshserver.RunTranscriptPathCommand
func RunTranscriptPathCommand(w *wshutil.WshRpc, data wshrpc.CommandRunTranscriptPathData, opts *wshrpc.RpcOpts) (string, error) {
	resp, err := sendRpcRequestCallHelper[string](w, "runtranscriptpath", data, opts)
	return resp, err
}

// command "runusage", wshserver.RunUsageCommand
func RunUsageCommand(w *wshutil.WshRpc, data wshrpc.CommandRunUsageData, opts *wshrpc.RpcOpts) (*wshrpc.CommandRunUsageRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandRunUsageRtnData](w, "runusage", data, opts)
	return resp, err
}

// command "sealrunevidence", wshserver.SealRunEvidenceCommand
func SealRunEvidenceCommand(w *wshutil.WshRpc, data wshrpc.CommandSealRunEvidenceData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "sealrunevidence", data, opts)
	return err
}

// command "searchsessions", wshserver.SearchSessionsCommand
func SearchSessionsCommand(w *wshutil.WshRpc, data wshrpc.CommandSearchSessionsData, opts *wshrpc.RpcOpts) (*wshrpc.CommandSearchSessionsRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandSearchSessionsRtnData](w, "searchsessions", data, opts)
	return resp, err
}

// command "setchannelprofile", wshserver.SetChannelProfileCommand
func SetChannelProfileCommand(w *wshutil.WshRpc, data wshrpc.CommandSetChannelProfileData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "setchannelprofile", data, opts)
	return err
}

// command "setchannelread", wshserver.SetChannelReadCommand
func SetChannelReadCommand(w *wshutil.WshRpc, data wshrpc.CommandSetChannelReadData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "setchannelread", data, opts)
	return err
}

// command "setchanneltier", wshserver.SetChannelTierCommand
func SetChannelTierCommand(w *wshutil.WshRpc, data wshrpc.CommandSetChannelTierData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "setchanneltier", data, opts)
	return err
}

// command "setclaudelivecommands", wshserver.SetClaudeLiveCommandsCommand
func SetClaudeLiveCommandsCommand(w *wshutil.WshRpc, data wshrpc.CommandSetClaudeLiveCommandsData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "setclaudelivecommands", data, opts)
	return err
}

// command "setclaudemcpserver", wshserver.SetClaudeMcpServerCommand
func SetClaudeMcpServerCommand(w *wshutil.WshRpc, data wshrpc.CommandSetClaudeMcpServerData, opts *wshrpc.RpcOpts) (bool, error) {
	resp, err := sendRpcRequestCallHelper[bool](w, "setclaudemcpserver", data, opts)
	return resp, err
}

// command "setclaudesession", wshserver.SetClaudeSessionCommand
func SetClaudeSessionCommand(w *wshutil.WshRpc, data wshrpc.CommandSetClaudeSessionData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "setclaudesession", data, opts)
	return err
}

// command "setclaudeskilloverride", wshserver.SetClaudeSkillOverrideCommand
func SetClaudeSkillOverrideCommand(w *wshutil.WshRpc, data wshrpc.CommandSetClaudeSkillOverrideData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "setclaudeskilloverride", data, opts)
	return err
}

// command "setconfig", wshserver.SetConfigCommand
func SetConfigCommand(w *wshutil.WshRpc, data wshrpc.MetaSettingsType, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "setconfig", data, opts)
	return err
}

// command "setdossierstatus", wshserver.SetDossierStatusCommand
func SetDossierStatusCommand(w *wshutil.WshRpc, data wshrpc.CommandSetDossierStatusData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "setdossierstatus", data, opts)
	return err
}

// command "setglobalprofile", wshserver.SetGlobalProfileCommand
func SetGlobalProfileCommand(w *wshutil.WshRpc, data wshrpc.CommandSetGlobalProfileData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "setglobalprofile", data, opts)
	return err
}

// command "setmeta", wshserver.SetMetaCommand
func SetMetaCommand(w *wshutil.WshRpc, data wshrpc.CommandSetMetaData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "setmeta", data, opts)
	return err
}

// command "setpeerinfo", wshserver.SetPeerInfoCommand
func SetPeerInfoCommand(w *wshutil.WshRpc, data string, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "setpeerinfo", data, opts)
	return err
}

// command "setrtinfo", wshserver.SetRTInfoCommand
func SetRTInfoCommand(w *wshutil.WshRpc, data wshrpc.CommandSetRTInfoData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "setrtinfo", data, opts)
	return err
}

// command "setrunsettings", wshserver.SetRunSettingsCommand
func SetRunSettingsCommand(w *wshutil.WshRpc, data wshrpc.CommandSetRunSettingsData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "setrunsettings", data, opts)
	return err
}

// command "setsecrets", wshserver.SetSecretsCommand
func SetSecretsCommand(w *wshutil.WshRpc, data map[string]*string, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "setsecrets", data, opts)
	return err
}

// command "setviewedtab", wshserver.SetViewedTabCommand
func SetViewedTabCommand(w *wshutil.WshRpc, data string, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "setviewedtab", data, opts)
	return err
}

// command "setworkstamp", wshserver.SetWorkStampCommand
func SetWorkStampCommand(w *wshutil.WshRpc, data wshrpc.CommandSetWorkStampData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "setworkstamp", data, opts)
	return err
}

// command "stoprunworker", wshserver.StopRunWorkerCommand
func StopRunWorkerCommand(w *wshutil.WshRpc, data wshrpc.CommandStopRunWorkerData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "stoprunworker", data, opts)
	return err
}

// command "storageclear", wshserver.StorageClearCommand
func StorageClearCommand(w *wshutil.WshRpc, data wshrpc.CommandStorageClearData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "storageclear", data, opts)
	return err
}

// command "storagedelete", wshserver.StorageDeleteCommand
func StorageDeleteCommand(w *wshutil.WshRpc, data wshrpc.CommandStorageDeleteData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "storagedelete", data, opts)
	return err
}

// command "storagereport", wshserver.StorageReportCommand
func StorageReportCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.StorageReportData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.StorageReportData](w, "storagereport", nil, opts)
	return resp, err
}

// command "storagescan", wshserver.StorageScanCommand
func StorageScanCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "storagescan", nil, opts)
	return err
}

// command "streamagenttranscript", wshserver.StreamAgentTranscriptCommand
func StreamAgentTranscriptCommand(w *wshutil.WshRpc, data wshrpc.CommandStreamAgentTranscriptData, opts *wshrpc.RpcOpts) chan wshrpc.RespOrErrorUnion[wshrpc.AgentTranscriptUpdate] {
	return sendRpcRequestResponseStreamHelper[wshrpc.AgentTranscriptUpdate](w, "streamagenttranscript", data, opts)
}

// command "streamdata", wshserver.StreamDataCommand
func StreamDataCommand(w *wshutil.WshRpc, data wshrpc.CommandStreamData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "streamdata", data, opts)
	return err
}

// command "streamdataack", wshserver.StreamDataAckCommand
func StreamDataAckCommand(w *wshutil.WshRpc, data wshrpc.CommandStreamAckData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "streamdataack", data, opts)
	return err
}

// command "termgetscrollbacklines", wshserver.TermGetScrollbackLinesCommand
func TermGetScrollbackLinesCommand(w *wshutil.WshRpc, data wshrpc.CommandTermGetScrollbackLinesData, opts *wshrpc.RpcOpts) (*wshrpc.CommandTermGetScrollbackLinesRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandTermGetScrollbackLinesRtnData](w, "termgetscrollbacklines", data, opts)
	return resp, err
}

// command "uiinvoke", wshserver.UiInvokeCommand
func UiInvokeCommand(w *wshutil.WshRpc, data wshrpc.CommandUiInvokeData, opts *wshrpc.RpcOpts) (string, error) {
	resp, err := sendRpcRequestCallHelper[string](w, "uiinvoke", data, opts)
	return resp, err
}

// command "uireveal", wshserver.UiRevealCommand
func UiRevealCommand(w *wshutil.WshRpc, data wshrpc.CommandUiRevealData, opts *wshrpc.RpcOpts) (string, error) {
	resp, err := sendRpcRequestCallHelper[string](w, "uireveal", data, opts)
	return resp, err
}

// command "uistate", wshserver.UiStateCommand
func UiStateCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.UiState, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.UiState](w, "uistate", nil, opts)
	return resp, err
}

// command "undomemorybatch", wshserver.UndoMemoryBatchCommand
func UndoMemoryBatchCommand(w *wshutil.WshRpc, data wshrpc.CommandUndoMemoryBatchData, opts *wshrpc.RpcOpts) (*wshrpc.MemHygieneProject, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.MemHygieneProject](w, "undomemorybatch", data, opts)
	return resp, err
}

// command "updateworkspacetabids", wshserver.UpdateWorkspaceTabIdsCommand
func UpdateWorkspaceTabIdsCommand(w *wshutil.WshRpc, arg1 string, arg2 []string, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "updateworkspacetabids", wshrpc.MultiArg{Args: []any{arg1, arg2}}, opts)
	return err
}

// command "vaultgraph", wshserver.VaultGraphCommand
func VaultGraphCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.CommandVaultGraphRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandVaultGraphRtnData](w, "vaultgraph", nil, opts)
	return resp, err
}

// command "vaultsetremote", wshserver.VaultSetRemoteCommand
func VaultSetRemoteCommand(w *wshutil.WshRpc, data wshrpc.CommandVaultSetRemoteData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "vaultsetremote", data, opts)
	return err
}

// command "vaultstatus", wshserver.VaultStatusCommand
func VaultStatusCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.VaultStatusRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.VaultStatusRtnData](w, "vaultstatus", nil, opts)
	return resp, err
}

// command "vaultsync", wshserver.VaultSyncCommand
func VaultSyncCommand(w *wshutil.WshRpc, data wshrpc.CommandVaultSyncData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "vaultsync", data, opts)
	return err
}

// command "waveinfo", wshserver.WaveInfoCommand
func WaveInfoCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) (*wshrpc.WaveInfoData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.WaveInfoData](w, "waveinfo", nil, opts)
	return resp, err
}

// command "workflowscan", wshserver.WorkflowScanCommand
func WorkflowScanCommand(w *wshutil.WshRpc, data wshrpc.CommandWorkflowScanData, opts *wshrpc.RpcOpts) (*waveobj.WorkflowScan, error) {
	resp, err := sendRpcRequestCallHelper[*waveobj.WorkflowScan](w, "workflowscan", data, opts)
	return resp, err
}

// command "workflowscanpicks", wshserver.WorkflowScanPicksCommand
func WorkflowScanPicksCommand(w *wshutil.WshRpc, data wshrpc.CommandWorkflowScanPicksData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "workflowscanpicks", data, opts)
	return err
}

// command "workflowscanresult", wshserver.WorkflowScanResultCommand
func WorkflowScanResultCommand(w *wshutil.WshRpc, data wshrpc.CommandWorkflowScanResultData, opts *wshrpc.RpcOpts) error {
	_, err := sendRpcRequestCallHelper[any](w, "workflowscanresult", data, opts)
	return err
}

// command "workflowscanstart", wshserver.WorkflowScanStartCommand
func WorkflowScanStartCommand(w *wshutil.WshRpc, data wshrpc.CommandWorkflowScanStartData, opts *wshrpc.RpcOpts) (*wshrpc.CommandWorkflowScanStartRtnData, error) {
	resp, err := sendRpcRequestCallHelper[*wshrpc.CommandWorkflowScanStartRtnData](w, "workflowscanstart", data, opts)
	return resp, err
}

// command "workspacelist", wshserver.WorkspaceListCommand
func WorkspaceListCommand(w *wshutil.WshRpc, opts *wshrpc.RpcOpts) ([]wshrpc.WorkspaceInfoData, error) {
	resp, err := sendRpcRequestCallHelper[[]wshrpc.WorkspaceInfoData](w, "workspacelist", nil, opts)
	return resp, err
}

// command "writetempfile", wshserver.WriteTempFileCommand
func WriteTempFileCommand(w *wshutil.WshRpc, data wshrpc.CommandWriteTempFileData, opts *wshrpc.RpcOpts) (string, error) {
	resp, err := sendRpcRequestCallHelper[string](w, "writetempfile", data, opts)
	return resp, err
}


