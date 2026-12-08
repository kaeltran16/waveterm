// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package cmd

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/spf13/cobra"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wshrpc/wshclient"
)

var effortCmd = &cobra.Command{
	Use:   "effort",
	Short: "create and update Wave effort trackers (chunk lists with statuses, owners, note trails)",
}

var effortChunkCmd = &cobra.Command{
	Use:   "chunk",
	Short: "manage an effort's chunks",
}

func jsonOut(v any) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	fmt.Println(string(b))
	return nil
}

// chunkRef marshals a chunk position (1-based) or label into the op's Chunk field.
func chunkRef(op *wshrpc.EffortOp, ref string) { op.Chunk = ref }

var effortCreateCmd = &cobra.Command{
	Use:     "create <title>",
	Short:   "create an effort (optionally seeding chunks)",
	Args:    cobra.ExactArgs(1),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		chunks, _ := cmd.Flags().GetStringArray("chunk")
		parent, _ := cmd.Flags().GetString("parent")
		seed := make([]wshrpc.CommandEffortChunkSeed, 0, len(chunks))
		for _, c := range chunks {
			seed = append(seed, wshrpc.CommandEffortChunkSeed{Label: c})
		}
		project, err := effortCreateProject(cmd)
		if err != nil {
			return err
		}
		rtn, err := wshclient.EffortCreateCommand(RpcClient, wshrpc.CommandEffortCreateData{
			Title:     args[0],
			Project:   project,
			Ticket:    mustFlagString(cmd, "ticket"),
			ParentOID: parent,
			Chunks:    seed,
		}, nil)
		if err != nil {
			return err
		}
		if isJSON(cmd) {
			return jsonOut(rtn)
		}
		fmt.Printf("created effort %s\n", rtn.EffortOID)
		return nil
	},
}

var effortFinishCmd = &cobra.Command{
	Use:     "finish <effort> --report <file> --summary \"<line>\" --data <file.json>",
	Short:   "the conductor's end of an autonomous initiative: store its final report and move it to review (branch) or done (main)",
	Args:    cobra.ExactArgs(1),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		data, err := effortFinishData(args[0], mustFlagString(cmd, "report"), mustFlagString(cmd, "summary"), mustFlagString(cmd, "data"), RpcContext.BlockId)
		if err != nil {
			return err
		}
		rtn, err := wshclient.EffortAutoCommand(RpcClient, data, nil)
		if err != nil {
			return err
		}
		if isJSON(cmd) {
			return jsonOut(rtn)
		}
		fmt.Printf("finished effort %s: %s\n", rtn.Effort.OID, rtn.Effort.Autonomy.State)
		return nil
	},
}

var effortStandingCmd = &cobra.Command{
	Use:     "standing <effort> --headline \"<line>\" [--point \"<label>: <text>\"]... [--risk \"<line>\"]",
	Short:   "the conductor's account of where its initiative stands, shown on the Conductor tab; each call replaces the last",
	Args:    cobra.ExactArgs(1),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		points, _ := cmd.Flags().GetStringArray("point")
		data, err := effortStandingData(args[0], mustFlagString(cmd, "headline"), points, mustFlagString(cmd, "risk"), RpcContext.BlockId)
		if err != nil {
			return err
		}
		rtn, err := wshclient.EffortAutoCommand(RpcClient, data, nil)
		if err != nil {
			return err
		}
		if isJSON(cmd) {
			return jsonOut(rtn)
		}
		fmt.Printf("set the standing of effort %s\n", rtn.Effort.OID)
		return nil
	},
}

var effortManualCmd = &cobra.Command{
	Use:     "manual <effort>",
	Short:   "take an autonomous initiative out of conductor mode: it becomes ordinary and its conductor's tab closes (its workers keep running)",
	Args:    cobra.ExactArgs(1),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		// read first: the reply has no autonomy record left to name the branch it keeps
		before, err := wshclient.EffortGetCommand(RpcClient, wshrpc.CommandEffortGetData{EffortOID: args[0]}, nil)
		if err != nil {
			return err
		}
		rtn, err := wshclient.EffortAutoCommand(RpcClient, wshrpc.CommandEffortAutoData{EffortOID: args[0], Action: "leave"}, nil)
		if err != nil {
			return err
		}
		if isJSON(cmd) {
			return jsonOut(rtn)
		}
		fmt.Printf("effort %s is manual now\n", rtn.Effort.OID)
		if a := before.Effort.Autonomy; a != nil && a.Branch != "" {
			fmt.Printf("its branch %s stays", a.Branch)
			if a.Worktree != "" {
				fmt.Printf(" at %s", a.Worktree)
			}
			fmt.Println()
		}
		return nil
	},
}

// effortFinishData is finish's request: the report as an absolute path, since wavesrv reads it from another
// directory, the interactive report's data as read from dataFile, and the calling terminal, since only the
// initiative's conductor may finish it.
func effortFinishData(effort, report, summary, dataFile, blockId string) (wshrpc.CommandEffortAutoData, error) {
	var d wshrpc.CommandEffortAutoData
	summary = strings.TrimSpace(summary)
	if report == "" || summary == "" || dataFile == "" {
		return d, fmt.Errorf("finish needs --report <file>, --summary \"<line>\" and --data <file.json>")
	}
	if blockId == "" {
		return d, fmt.Errorf("finish runs in the conductor's terminal: no calling block")
	}
	abs, err := filepath.Abs(report)
	if err != nil {
		return d, fmt.Errorf("resolving --report %s: %w", report, err)
	}
	reportData, err := readEffortReport(dataFile)
	if err != nil {
		return d, fmt.Errorf("reading --data %s: %w", dataFile, err)
	}
	return wshrpc.CommandEffortAutoData{EffortOID: effort, Action: "finish", Report: abs, Summary: summary, ReportData: reportData, SourceBlock: "block:" + blockId}, nil
}

// readEffortReport reads the JSON a conductor wrote, refusing a field the report has no place for: a misspelled one
// would otherwise vanish without a word. The server checks the values.
func readEffortReport(path string) (*waveobj.EffortReport, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.DisallowUnknownFields()
	var r waveobj.EffortReport
	if err := dec.Decode(&r); err != nil {
		return nil, err
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, fmt.Errorf("it holds more than one JSON object")
	}
	return &r, nil
}

// effortStandingData is standing's request, with each --point split at its first colon into label and text. The
// server enforces the limits; this only refuses what it cannot split, and a call outside a terminal, since only the
// initiative's conductor sets its status.
func effortStandingData(effort, headline string, points []string, risk, blockId string) (wshrpc.CommandEffortAutoData, error) {
	var d wshrpc.CommandEffortAutoData
	if blockId == "" {
		return d, fmt.Errorf("standing runs in the conductor's terminal: no calling block")
	}
	s := &waveobj.EffortStanding{Headline: strings.TrimSpace(headline), Risk: strings.TrimSpace(risk)}
	if s.Headline == "" {
		return d, fmt.Errorf("standing needs --headline \"<line>\"")
	}
	for _, p := range points {
		label, text, ok := strings.Cut(p, ":")
		label, text = strings.TrimSpace(label), strings.TrimSpace(text)
		if !ok || label == "" || text == "" {
			return d, fmt.Errorf("--point %q is not \"<label>: <text>\"", p)
		}
		s.Points = append(s.Points, waveobj.EffortStandingPoint{Label: label, Text: text})
	}
	return wshrpc.CommandEffortAutoData{EffortOID: effort, Action: "standing", Standing: s, SourceBlock: "block:" + blockId}, nil
}

// effortCreateProject is --project, else the project holding the current directory: an agent filing
// follow-ups routinely leaves the flag off, and a projectless effort cannot launch an agent from the Brief
func effortCreateProject(cmd *cobra.Command) (string, error) {
	if p := mustFlagString(cmd, "project"); p != "" {
		return p, nil
	}
	chans, err := runsChannels()
	if err != nil {
		return "", err
	}
	p, here, err := runsProjectAt(chans, "")
	if err != nil {
		return "", err
	}
	if p == nil {
		fmt.Fprintf(os.Stderr, "note: %s is in no Arc project, so the effort has none; set one with `wsh effort project`\n", here)
		return "", nil
	}
	return p.name, nil
}

var effortListCmd = &cobra.Command{
	Use:     "list [--archived]",
	Short:   "list efforts (oid, title, status, done/total, active chunk); archived are hidden unless asked for",
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		archived, _ := cmd.Flags().GetBool("archived")
		rtn, err := wshclient.EffortListCommand(RpcClient, wshrpc.CommandEffortListData{
			Project:         mustFlagString(cmd, "project"),
			IncludeArchived: archived,
		}, nil)
		if err != nil {
			return err
		}
		if isJSON(cmd) {
			return jsonOut(rtn)
		}
		for _, s := range rtn.Efforts {
			fmt.Println(effortListLine(s))
		}
		return nil
	},
}

var effortShowCmd = &cobra.Command{
	Use:     "show <effort>",
	Short:   "show an effort's full detail (chunks, statuses, owners, note trails)",
	Args:    cobra.ExactArgs(1),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		data := wshrpc.CommandEffortGetData{EffortOID: args[0]}
		// reading an initiative from a terminal links that agent session to it (see linkSessionToEffort)
		if RpcContext.BlockId != "" {
			data.SourceBlock = "block:" + RpcContext.BlockId
		}
		rtn, err := wshclient.EffortGetCommand(RpcClient, data, nil)
		if err != nil {
			return err
		}
		if isJSON(cmd) {
			return jsonOut(rtn)
		}
		if brief, _ := cmd.Flags().GetBool("brief"); brief {
			fmt.Print(formatEffortBrief(rtn.Effort))
			return nil
		}
		fmt.Print(formatEffortShow(rtn.Effort))
		return nil
	},
}

var effortRenameCmd = &cobra.Command{
	Use:     "rename <effort> <title>",
	Short:   "retitle an effort",
	Args:    cobra.ExactArgs(2),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		return mutateOne(args[0], wshrpc.EffortOp{Op: "rename", Title: args[1]}, isJSON(cmd))
	},
}

var effortProjectCmd = &cobra.Command{
	Use:     "project <effort> <project|\"\">",
	Short:   "set or clear an effort's project",
	Args:    cobra.ExactArgs(2),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		return mutateOne(args[0], wshrpc.EffortOp{Op: "setProject", Project: args[1]}, isJSON(cmd))
	},
}

var effortTicketCmd = &cobra.Command{
	Use:     "ticket <effort> <ticket|\"\">",
	Short:   "set or clear an effort's ticket",
	Args:    cobra.ExactArgs(2),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		return mutateOne(args[0], wshrpc.EffortOp{Op: "setTicket", Ticket: args[1]}, isJSON(cmd))
	},
}

var effortStatusCmd = &cobra.Command{
	Use:     "status <effort> <active|paused|done|archived>",
	Short:   "set an effort's status",
	Args:    cobra.ExactArgs(2),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		return mutateOne(args[0], wshrpc.EffortOp{Op: "setStatus", Status: args[1]}, isJSON(cmd))
	},
}

var effortUnarchiveCmd = &cobra.Command{
	Use:     "unarchive <effort>",
	Short:   "restore an archived effort to the status it held when it was archived",
	Args:    cobra.ExactArgs(1),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		return mutateOne(args[0], wshrpc.EffortOp{Op: "unarchive"}, isJSON(cmd))
	},
}

var effortLinkCmd = &cobra.Command{
	Use:     "link <effort> --parent <effort>",
	Short:   "link an effort under a parent",
	Args:    cobra.ExactArgs(1),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		parent, _ := cmd.Flags().GetString("parent")
		return mutateOne(args[0], wshrpc.EffortOp{Op: "link", ParentOID: parent}, isJSON(cmd))
	},
}

var effortUnlinkCmd = &cobra.Command{
	Use:     "unlink <effort>",
	Short:   "clear an effort's parent link",
	Args:    cobra.ExactArgs(1),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		return mutateOne(args[0], wshrpc.EffortOp{Op: "link", ParentOID: ""}, isJSON(cmd))
	},
}

var effortDeleteCmd = &cobra.Command{
	Use:     "delete <effort> [--force]",
	Short:   "delete an effort (refuses unless archived or --force)",
	Args:    cobra.ExactArgs(1),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		force, _ := cmd.Flags().GetBool("force")
		rtn, err := wshclient.EffortGetCommand(RpcClient, wshrpc.CommandEffortGetData{EffortOID: args[0]}, nil)
		if err != nil {
			return err
		}
		if rtn.Effort.Status != "archived" && !force {
			return fmt.Errorf("EC-NOT-ARCHIVED: effort %s is %s — set status archived or pass --force", args[0], rtn.Effort.Status)
		}
		if err := wshclient.EffortDeleteCommand(RpcClient, wshrpc.CommandEffortDeleteData{EffortOID: args[0]}, nil); err != nil {
			return err
		}
		fmt.Printf("deleted effort %s\n", args[0])
		return nil
	},
}

var effortAdvanceCmd = &cobra.Command{
	Use:     "advance <effort> [--note \"...\"]",
	Short:   "mark the active chunk done and activate the next non-done chunk",
	Args:    cobra.ExactArgs(1),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		return mutateOne(args[0], wshrpc.EffortOp{Op: "advance", Note: mustFlagString(cmd, "note")}, isJSON(cmd))
	},
}

var effortReopenCmd = &cobra.Command{
	Use:     "reopen <effort> <chunk>",
	Short:   "reopen a done chunk (undo advance)",
	Args:    cobra.ExactArgs(2),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		op := wshrpc.EffortOp{Op: "reopen"}
		chunkRef(&op, args[1])
		return mutateOne(args[0], op, isJSON(cmd))
	},
}

var effortChunkAddCmd = &cobra.Command{
	Use:     "add <effort> \"<label>\" [--at N] [--owner X] [--stage S]",
	Short:   "add a chunk (phase)",
	Args:    cobra.ExactArgs(2),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		op := wshrpc.EffortOp{Op: "addChunk", Label: args[1], Owner: mustFlagString(cmd, "owner"), Stage: mustFlagString(cmd, "stage")}
		if at, err := cmd.Flags().GetInt("at"); err == nil && at > 0 {
			op.At = &at
		}
		return mutateOne(args[0], op, isJSON(cmd))
	},
}

var effortChunkRenameCmd = &cobra.Command{
	Use:     "rename <effort> <chunk> \"<label>\"",
	Short:   "rename a chunk",
	Args:    cobra.ExactArgs(3),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		op := wshrpc.EffortOp{Op: "renameChunk", Label: args[2]}
		chunkRef(&op, args[1])
		return mutateOne(args[0], op, isJSON(cmd))
	},
}

var effortChunkMoveCmd = &cobra.Command{
	Use:     "move <effort> <chunk> <at>",
	Short:   "reorder a chunk (1-based target position)",
	Args:    cobra.ExactArgs(3),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		at, err := parseAt(args[2])
		if err != nil {
			return err
		}
		op := wshrpc.EffortOp{Op: "moveChunk", At: &at}
		chunkRef(&op, args[1])
		return mutateOne(args[0], op, isJSON(cmd))
	},
}

var effortChunkRemoveCmd = &cobra.Command{
	Use:     "remove <effort> <chunk>",
	Short:   "remove a chunk",
	Args:    cobra.ExactArgs(2),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		op := wshrpc.EffortOp{Op: "removeChunk"}
		chunkRef(&op, args[1])
		return mutateOne(args[0], op, isJSON(cmd))
	},
}

var effortChunkStatusCmd = &cobra.Command{
	Use:     "status <effort> <chunk> <pending|active|done|deferred|blocked|skipped> [--note \"...\"]",
	Short:   "set a chunk's status",
	Args:    cobra.ExactArgs(3),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		op := wshrpc.EffortOp{Op: "setChunkStatus", Status: args[2], Note: mustFlagString(cmd, "note")}
		chunkRef(&op, args[1])
		return mutateOne(args[0], op, isJSON(cmd))
	},
}

var effortChunkNoteCmd = &cobra.Command{
	Use:     "note <effort> <chunk> --note \"...\"",
	Short:   "append an annotation to a chunk's trail",
	Args:    cobra.ExactArgs(2),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		op := wshrpc.EffortOp{Op: "appendNote", Note: mustFlagString(cmd, "note")}
		chunkRef(&op, args[1])
		return mutateOne(args[0], op, isJSON(cmd))
	},
}

var effortChunkStageCmd = &cobra.Command{
	Use:     "stage <effort> <chunk> <stage|\"\">",
	Short:   "set or clear a chunk's stage (a grouping label; consecutive same-stage chunks render under one header)",
	Args:    cobra.ExactArgs(3),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		op := wshrpc.EffortOp{Op: "setChunkStage", Stage: args[2]}
		chunkRef(&op, args[1])
		return mutateOne(args[0], op, isJSON(cmd))
	},
}

var effortChunkOwnerCmd = &cobra.Command{
	Use:     "owner <effort> <chunk> <owner|\"\">",
	Short:   "set or clear a chunk's owner",
	Args:    cobra.ExactArgs(3),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		op := wshrpc.EffortOp{Op: "setOwner", Owner: args[2]}
		chunkRef(&op, args[1])
		return mutateOne(args[0], op, isJSON(cmd))
	},
}

var effortChunkAttachCmd = &cobra.Command{
	Use:     "attach <effort> <chunk> --run <oid> | --agent <tabid>",
	Short:   "record that a run or agent session is working this chunk",
	Args:    cobra.ExactArgs(2),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		kind, oref, err := workRefFromFlags(cmd)
		if err != nil {
			return err
		}
		op := wshrpc.EffortOp{Op: "attachWork", Kind: kind, ORef: oref}
		chunkRef(&op, args[1])
		return mutateOne(args[0], op, isJSON(cmd))
	},
}

var effortChunkDetachCmd = &cobra.Command{
	Use:     "detach <effort> [chunk] --run <oid> | --agent <tabid>",
	Short:   "remove a run or agent workref (chunk optional: removed from whichever chunk holds it)",
	Args:    cobra.RangeArgs(1, 2),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		kind, oref, err := workRefFromFlags(cmd)
		if err != nil {
			return err
		}
		op := wshrpc.EffortOp{Op: "detachWork", Kind: kind, ORef: oref}
		if len(args) == 2 {
			chunkRef(&op, args[1])
		}
		return mutateOne(args[0], op, isJSON(cmd))
	},
}

var effortChunkWakeCmd = &cobra.Command{
	Use:     "wake <effort> <chunk> --at <date|time|unix ms> | --clear",
	Short:   "set or clear when an autonomous initiative's conductor is owed \"chunk due\" for a chunk (its date gate)",
	Long:    "--at reads YYYY-MM-DD (local midnight), YYYY-MM-DD HH:MM (local), RFC 3339, or unix milliseconds.",
	Args:    cobra.ExactArgs(2),
	PreRunE: preRunSetupRpcClient,
	RunE: func(cmd *cobra.Command, args []string) error {
		at := mustFlagString(cmd, "at")
		unset, _ := cmd.Flags().GetBool("clear")
		if (at == "") == !unset {
			return fmt.Errorf("EC-INVALID-ARGS: pass --at <when> or --clear, not both or neither")
		}
		op := wshrpc.EffortOp{Op: "setChunkWake"}
		if at != "" {
			ts, err := parseWakeAt(at)
			if err != nil {
				return err
			}
			op.WakeTs = ts
		}
		chunkRef(&op, args[1])
		return mutateOne(args[0], op, isJSON(cmd))
	},
}

// parseWakeAt reads a wake time: unix milliseconds, RFC 3339, or a local date with or without a time of day.
func parseWakeAt(s string) (int64, error) {
	s = strings.TrimSpace(s)
	if ms, err := strconv.ParseInt(s, 10, 64); err == nil && ms > 0 {
		return ms, nil
	}
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t.UnixMilli(), nil
	}
	for _, layout := range []string{jarvis.WakeLayout, "2006-01-02T15:04", time.DateOnly} {
		if t, err := time.ParseInLocation(layout, s, time.Local); err == nil {
			return t.UnixMilli(), nil
		}
	}
	return 0, fmt.Errorf("EC-INVALID-WAKE: %q is not YYYY-MM-DD, YYYY-MM-DD HH:MM, RFC 3339 or unix milliseconds", s)
}

// workRefFromFlags resolves the mutually-exclusive --run/--agent pair into a kind + oref.
func workRefFromFlags(cmd *cobra.Command) (string, string, error) {
	run, _ := cmd.Flags().GetString("run")
	agent, _ := cmd.Flags().GetString("agent")
	if run != "" && agent != "" {
		return "", "", fmt.Errorf("EC-INVALID-ARGS: pass --run or --agent, not both")
	}
	if run != "" {
		return "run", "run:" + run, nil
	}
	if agent != "" {
		return "agent", "agent:" + agent, nil
	}
	return "", "", fmt.Errorf("EC-INVALID-ARGS: pass --run <oid> or --agent <tabid>")
}

// --- shared helpers ---

// mutateOne sends a single-op batch and prints the post-mutation object (asJSON) or a one-line confirmation.
func mutateOne(effortOID string, op wshrpc.EffortOp, asJSON bool) error {
	data := wshrpc.CommandEffortMutateData{EffortOID: effortOID, Ops: []wshrpc.EffortOp{op}}
	if RpcContext.BlockId != "" {
		data.SourceBlock = "block:" + RpcContext.BlockId
	}
	rtn, err := wshclient.EffortMutateCommand(RpcClient, data, nil)
	if err != nil {
		return err
	}
	if asJSON {
		return jsonOut(rtn)
	}
	// a silent success reads the same as a no-op, and resending an add or a note is not harmless
	fmt.Printf("%s applied to effort %s\n", op.Op, effortOID)
	return nil
}

func mustFlagString(cmd *cobra.Command, name string) string {
	s, _ := cmd.Flags().GetString(name)
	return s
}

func isJSON(cmd *cobra.Command) bool {
	v, _ := cmd.Flags().GetBool("json")
	return v
}

func parseAt(s string) (int, error) {
	var at int
	if _, err := fmt.Sscanf(s, "%d", &at); err != nil || at < 1 {
		return 0, fmt.Errorf("EC-INVALID-INDEX: position must be a positive integer")
	}
	return at, nil
}

// formatEffortShow renders the human-readable detail block. Stage grouping is by consecutive run,
// the same rule the card renders: a header prints when the stage changes, so a stage that reappears
// later prints again rather than the chunks being reordered to gather them.
func formatEffortShow(e *waveobj.Effort) string {
	return formatEffort(e, false)
}

// formatEffortBrief is the conductor's bounded re-read: the autonomy record's pointers, and only the newest
// note of each open chunk, so it stays short however long the call log grows.
func formatEffortBrief(e *waveobj.Effort) string {
	return formatEffort(e, true)
}

// briefOpenStatuses are the chunks whose newest note still matters to the next call.
var briefOpenStatuses = map[string]bool{"pending": true, "active": true, "blocked": true}

func formatEffort(e *waveobj.Effort, brief bool) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# %s (%s) — %d/%d\n", e.Title, e.Status, countDone(e), len(e.Chunks))
	if e.Project != "" {
		fmt.Fprintf(&b, "project  %s\n", e.Project)
	}
	b.WriteString(formatEffortTicket(e))
	if brief {
		b.WriteString(formatEffortAutonomy(e.Autonomy))
	}
	stage := ""
	for i, c := range e.Chunks {
		if c.Stage != stage {
			stage = c.Stage
			if stage != "" {
				fmt.Fprintf(&b, "  -- %s --\n", stage)
			}
		}
		fmt.Fprintf(&b, "  %d. [%s] %s%s%s\n", i+1, c.Status, c.Label, ownerSuffix(c.Owner), wakeSuffix(c.WakeTs))
		notes := c.Notes
		if brief {
			notes = nil
			if briefOpenStatuses[c.Status] && len(c.Notes) > 0 {
				notes = c.Notes[len(c.Notes)-1:]
			}
		}
		for _, n := range notes {
			fmt.Fprintf(&b, "      · %s: %s\n", timeStr(n.Ts), n.Text)
		}
	}
	return b.String()
}

// formatEffortAutonomy is the header block that points a re-reading conductor at its state and kickoff file.
func formatEffortAutonomy(a *waveobj.EffortAutonomy) string {
	if a == nil {
		return ""
	}
	var b strings.Builder
	for _, f := range [][2]string{{"autonomy", a.State}, {"landing", a.Landing}, {"branch", a.Branch},
		{"worktree", a.Worktree}, {"kickoff", a.Kickoff}} {
		if f[1] != "" {
			fmt.Fprintf(&b, "%-8s %s\n", f[0], f[1])
		}
	}
	return b.String()
}

// formatEffortTicket is the ticket line and the pointer to the full ticket, which an agent started with
// Work on reads first. Before Arc has read the ticket there is only the key.
func formatEffortTicket(e *waveobj.Effort) string {
	if e.Ticket == "" {
		return ""
	}
	line := "ticket   " + e.Ticket
	if j := e.Jira; j != nil {
		line += fmt.Sprintf("  %s (seen %s)", jiraTypeStatus(j.Type, j.Status), timeStr(j.SeenTs))
	}
	return line + "\n         read it: wsh jira show " + e.Ticket + "\n"
}

// effortListLine is one `effort list` row: the ticket, once there is one, is a trailing column.
func effortListLine(s wshrpc.EffortSummary) string {
	line := fmt.Sprintf("%s\t%s\t%s\t%d/%d\t%s", s.ORef, s.Title, s.Status, s.Done, s.Total, s.ActiveChunk)
	if s.Ticket == "" {
		return line
	}
	line += "\t" + s.Ticket
	if s.TicketSeen != nil {
		line += " " + jiraTypeStatus(s.TicketSeen.Type, s.TicketSeen.Status)
	}
	return line
}

func countDone(e *waveobj.Effort) int {
	n := 0
	for _, c := range e.Chunks {
		if c.Status == "done" {
			n++
		}
	}
	return n
}

func ownerSuffix(owner string) string {
	if owner == "" {
		return ""
	}
	return " (owner: " + owner + ")"
}

func wakeSuffix(ms int64) string {
	if ms == 0 {
		return ""
	}
	return " (wake " + time.UnixMilli(ms).Format(jarvis.WakeLayout) + ")"
}

func timeStr(ms int64) string {
	return time.UnixMilli(ms).Format("01-02 15:04")
}

func init() {
	effortCreateCmd.Flags().String("project", "", "project name (default: the project holding the current directory)")
	effortCreateCmd.Flags().String("ticket", "", "ticket id")
	effortCreateCmd.Flags().StringArray("chunk", nil, "chunk label (repeatable)")
	effortCreateCmd.Flags().String("parent", "", "parent effort oid")
	effortCreateCmd.Flags().Bool("json", false, "JSON output")
	effortFinishCmd.Flags().String("report", "", "the final report file (required)")
	effortFinishCmd.Flags().String("summary", "", "one line for the done card (required)")
	effortFinishCmd.Flags().String("data", "", "the interactive report's data, a JSON file (required)")
	effortFinishCmd.Flags().Bool("json", false, "JSON output")
	effortStandingCmd.Flags().String("headline", "", "how close the done line is, one line (required)")
	effortStandingCmd.Flags().StringArray("point", nil, "what decides it, \"<label>: <text>\" (repeatable, at most 3)")
	effortStandingCmd.Flags().String("risk", "", "the main risk, one line")
	effortStandingCmd.Flags().Bool("json", false, "JSON output")
	effortManualCmd.Flags().Bool("json", false, "JSON output")
	effortListCmd.Flags().String("project", "", "filter by project")
	effortListCmd.Flags().Bool("archived", false, "include archived efforts")
	effortListCmd.Flags().Bool("json", false, "JSON output")
	effortShowCmd.Flags().Bool("json", false, "JSON output")
	effortShowCmd.Flags().Bool("brief", false, "a bounded view: autonomy pointers, chunk statuses, and only the newest note of each open chunk")
	effortLinkCmd.Flags().String("parent", "", "parent effort oid")
	effortDeleteCmd.Flags().Bool("force", false, "delete without archiving first")
	effortAdvanceCmd.Flags().String("note", "", "annotation")
	effortChunkAddCmd.Flags().Int("at", 0, "1-based insert position")
	effortChunkAddCmd.Flags().String("owner", "", "chunk owner")
	effortChunkAddCmd.Flags().String("stage", "", "grouping label")
	effortChunkStatusCmd.Flags().String("note", "", "annotation")
	effortChunkNoteCmd.Flags().String("note", "", "annotation text (required)")
	effortChunkNoteCmd.MarkFlagRequired("note")
	effortChunkAttachCmd.Flags().String("run", "", "run oid")
	effortChunkAttachCmd.Flags().String("agent", "", "agent tab id")
	effortChunkDetachCmd.Flags().String("run", "", "run oid")
	effortChunkDetachCmd.Flags().String("agent", "", "agent tab id")
	effortChunkWakeCmd.Flags().String("at", "", "when the chunk falls due")
	effortChunkWakeCmd.Flags().Bool("clear", false, "clear the chunk's wake")
	effortChunkWakeCmd.Flags().Bool("json", false, "JSON output")

	effortCmd.AddCommand(effortCreateCmd, effortListCmd, effortShowCmd, effortRenameCmd,
		effortProjectCmd, effortTicketCmd, effortStatusCmd, effortUnarchiveCmd, effortLinkCmd, effortUnlinkCmd,
		effortDeleteCmd, effortAdvanceCmd, effortReopenCmd, effortFinishCmd, effortStandingCmd, effortManualCmd, effortChunkCmd)
	effortChunkCmd.AddCommand(effortChunkAddCmd, effortChunkRenameCmd, effortChunkMoveCmd,
		effortChunkRemoveCmd, effortChunkStatusCmd, effortChunkNoteCmd, effortChunkOwnerCmd,
		effortChunkStageCmd, effortChunkAttachCmd, effortChunkDetachCmd, effortChunkWakeCmd)
	rootCmd.AddCommand(effortCmd)
}
