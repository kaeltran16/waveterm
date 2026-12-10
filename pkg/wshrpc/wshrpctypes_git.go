// pkg/wshrpc/wshrpctypes_git.go
// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshrpc

import (
	"context"

	"github.com/wavetermdev/waveterm/pkg/gitinfo"
)

// GitCommands is the repo-first read domain: commit history and ref comparison. The older
// GitChangesCommand lives in ProjectCommands and stays there.
type GitCommands interface {
	GitHistoryCommand(ctx context.Context, data CommandGitHistoryData) (*CommandGitHistoryRtnData, error)
	GitDivergenceCommand(ctx context.Context, data CommandGitDivergenceData) (*CommandGitDivergenceRtnData, error)
	GitCommitChangesCommand(ctx context.Context, data CommandGitCommitChangesData) (*CommandGitCommitChangesRtnData, error)
	GitCompareChangesCommand(ctx context.Context, data CommandGitCompareChangesData) (*CommandGitCompareChangesRtnData, error)
	GitListFilesCommand(ctx context.Context, data CommandGitListFilesData) (*CommandGitListFilesRtnData, error)
	GitListWorktreesCommand(ctx context.Context, data CommandGitListWorktreesData) (*CommandGitListWorktreesRtnData, error)
	GitGrepCommand(ctx context.Context, data CommandGitGrepData) (*CommandGitGrepRtnData, error)
	GitFileAtRefCommand(ctx context.Context, data CommandGitFileAtRefData) (*CommandGitFileAtRefRtnData, error)
	GitFetchCommand(ctx context.Context, data CommandGitFetchData) (*CommandGitFetchRtnData, error)
	GitPushCommand(ctx context.Context, data CommandGitPushData) (*CommandGitPushRtnData, error)
	GitBlameCommand(ctx context.Context, data CommandGitBlameData) (*CommandGitBlameRtnData, error)
	GitPatchCommand(ctx context.Context, data CommandGitPatchData) (*CommandGitPatchRtnData, error)
	GitAgentEditsCommand(ctx context.Context, data CommandGitAgentEditsData) (*CommandGitAgentEditsRtnData, error)
}

type CommandGitHistoryData struct {
	Cwd string `json:"cwd"`
	// Ref is a revision or range; "" walks all refs. Skip/Limit paginate. Author/Grep/Path filter.
	Ref    string `json:"ref,omitempty"`
	Skip   int    `json:"skip,omitempty"`
	Limit  int    `json:"limit,omitempty"`
	Author string `json:"author,omitempty"`
	Grep   string `json:"grep,omitempty"`
	Path   string `json:"path,omitempty"`
}

type CommandGitHistoryRtnData struct {
	Commits []gitinfo.HistoryCommit `json:"commits"`
	Head    string                  `json:"head"`
	IsRepo  bool                    `json:"isrepo"`
	// Set when the directory is a work tree but the log read failed. IsRepo:false and a populated
	// Failure are different states and the surface draws a different panel for each.
	Failure *gitinfo.GitFailure `json:"failure,omitempty"`
}

type CommandGitDivergenceData struct {
	Cwd  string `json:"cwd"`
	Base string `json:"base"`
	Head string `json:"head"`
}

type CommandGitDivergenceRtnData struct {
	Ahead       []gitinfo.HistoryCommit `json:"ahead"`
	Behind      []gitinfo.HistoryCommit `json:"behind"`
	MergeBase   string                  `json:"mergebase"`
	MergeBaseTs int64                   `json:"mergebasets"`
	IsRepo      bool                    `json:"isrepo"`
}

type CommandGitCommitChangesData struct {
	Cwd  string `json:"cwd"`
	Hash string `json:"hash"`
}

// Mirrors CommandGitChangesRtnData minus Branch and Ref, which are properties of the working-tree
// view and meaningless for a single commit.
type CommandGitCommitChangesRtnData struct {
	StatusZ string `json:"statusz"`
	Numstat string `json:"numstat"`
	IsRepo  bool   `json:"isrepo"`
}

type CommandGitCompareChangesData struct {
	Cwd  string `json:"cwd"`
	Base string `json:"base"`
	Head string `json:"head"`
	// Tips selects the two-dot range form: the full difference between the two tips, with base's
	// own commits folded in as reverse changes. Default false is the three-dot form, which is the
	// only one whose file list matches the N-ahead commit list beside it.
	Tips bool `json:"tips,omitempty"`
}

// Mirrors CommandGitCommitChangesRtnData: an aggregate is a change set like any other, so one
// frontend parser (parseGitChanges) serves the working tree, a single commit, and a two-ref range.
type CommandGitCompareChangesRtnData struct {
	StatusZ string `json:"statusz"`
	Numstat string `json:"numstat"`
	IsRepo  bool   `json:"isrepo"`
}

// AllowPlain lists a directory that is not a repository by walking it, instead of answering
// isrepo:false with no files. IsRepo still says which reader answered.
type CommandGitListFilesData struct {
	Cwd        string `json:"cwd"`
	AllowPlain bool   `json:"allowplain,omitempty"`
}

// Files are repo-relative, forward-slashed, sorted. Truncated reports that the repo exceeded the
// server's cap and Files is a prefix, so the finder can say so instead of implying completeness.
type CommandGitListFilesRtnData struct {
	Files     []string `json:"files"`
	IsRepo    bool     `json:"isrepo"`
	Truncated bool     `json:"truncated,omitempty"`
}

type CommandGitListWorktreesData struct {
	Cwd string `json:"cwd"`
}

type GitWorktree struct {
	Path   string `json:"path"`
	Branch string `json:"branch,omitempty"` // empty when detached
	IsMain bool   `json:"ismain,omitempty"`
}

// Worktrees is main first and empty when cwd is not a repository.
type CommandGitListWorktreesRtnData struct {
	Worktrees []GitWorktree `json:"worktrees"`
}

// Include and Exclude are git pathspecs, so the filter runs inside git and before the match cap.
// AllowPlain searches a directory that is not a repository with a Go scan, matching those pathspecs
// the way git would.
type CommandGitGrepData struct {
	Cwd           string   `json:"cwd"`
	AllowPlain    bool     `json:"allowplain,omitempty"`
	Query         string   `json:"query"`
	Regex         bool     `json:"regex,omitempty"`
	WholeWord     bool     `json:"wholeword,omitempty"`
	CaseSensitive bool     `json:"casesensitive,omitempty"`
	Include       []string `json:"include,omitempty"`
	Exclude       []string `json:"exclude,omitempty"`
}

// Unlike the change-list and diff commands, which hand raw git output across the wire for one
// frontend parser to split, grep returns already-parsed matches — the mixed NUL-and-newline record
// format is the parsing Go already does for ls-files, the match cap has to be applied server-side
// regardless, and there is no second caller to share a TypeScript parser with.
type CommandGitGrepRtnData struct {
	Matches        []GitGrepMatch `json:"matches"`
	Truncated      bool           `json:"truncated,omitempty"`
	InvalidPattern bool           `json:"invalidpattern,omitempty"`
}

type GitGrepMatch struct {
	Path string `json:"path"`
	Line int    `json:"line"`
	Text string `json:"text"`
}

type CommandGitFileAtRefData struct {
	Cwd  string `json:"cwd"`
	Ref  string `json:"ref"`
	Path string `json:"path"`
	// MaxBytes refuses a blob larger than this without reading it. 0 = no cap.
	MaxBytes int64 `json:"maxbytes,omitempty"`
	// Worktree reads the file on disk under Cwd instead of a blob; Ref is ignored.
	Worktree bool `json:"worktree,omitempty"`
}

// Mirrors gitinfo.FileContent one field for one field: Binary, Missing and TooLarge are answers the
// caller renders, not errors, so each is a flag rather than an RPC failure.
type CommandGitFileAtRefRtnData struct {
	Content  string `json:"content"`
	Binary   bool   `json:"binary,omitempty"`
	Missing  bool   `json:"missing,omitempty"`
	TooLarge bool   `json:"toolarge,omitempty"`
	Size     int64  `json:"size,omitempty"`
	IsRepo   bool   `json:"isrepo"`
	Root     string `json:"root,omitempty"`
	Prefix   string `json:"prefix,omitempty"`
}

type CommandGitFetchData struct {
	Cwd string `json:"cwd"`
	// "" defaults to origin.
	Remote string `json:"remote,omitempty"`
}

// A fetch can take far longer than the default RPC budget, and the budget the client sends binds the
// server's context too — so a caller must raise opts.timeout past gitinfo's own fetchTimeout or the
// read is cancelled underneath it.
type CommandGitFetchRtnData struct {
	FetchedAt int64 `json:"fetchedat"`
	// A missing remote or a credential prompt is a state the surface draws, not an RPC error: the
	// shipped GitFailure panel renders git's own stderr out of this.
	Failure *gitinfo.GitFailure `json:"failure,omitempty"`
	IsRepo  bool                `json:"isrepo"`
}

type CommandGitPushData struct {
	Cwd string `json:"cwd"`
}

// Like a fetch, a push needs the caller to raise opts.timeout past gitinfo's pushTimeout.
type CommandGitPushRtnData struct {
	PushedAt int64               `json:"pushedat"` // unix seconds; 0 on failure
	Failure  *gitinfo.GitFailure `json:"failure,omitempty"`
	IsRepo   bool                `json:"isrepo"`
}

type CommandGitBlameData struct {
	Cwd  string `json:"cwd"`
	Path string `json:"path"` // cwd-relative, forward slashes, like GitFileAtRefCommand
}

type GitBlameHunk struct {
	Start      int    `json:"start"` // 1-based line in the working-tree file
	Lines      int    `json:"lines"`
	Sha        string `json:"sha"` // full; all zeros = not committed
	Author     string `json:"author"`
	AuthorTime int64  `json:"authortime"` // unix seconds
	Subject    string `json:"subject"`
}

type GitBlameRun struct {
	RunId string `json:"runid"`
	Goal  string `json:"goal"`
}

// Mirrors gitinfo.BlameResult, plus Runs. Blame walks history, so a caller must raise opts.timeout past
// gitinfo's own blameTimeout or the read is cancelled underneath it.
type CommandGitBlameRtnData struct {
	Hunks     []GitBlameHunk         `json:"hunks"`          // porcelain groups in file order, unmerged
	Runs      map[string]GitBlameRun `json:"runs,omitempty"` // sha -> crediting run
	IsRepo    bool                   `json:"isrepo"`
	Untracked bool                   `json:"untracked,omitempty"`
}

// Ref "" diffs against HEAD. IgnoreWs is git's -w, the Diff surface's Hide whitespace. Path (cwd-relative,
// forward slashes) narrows the patch to that one path, matched literally; "" is the whole change set.
type CommandGitPatchData struct {
	Cwd string `json:"cwd"`
	Ref string `json:"ref,omitempty"`
	// End, with Ref, bounds the patch to Ref..End (an agent's edits range); untracked files are then left out
	End      string `json:"end,omitempty"`
	Path     string `json:"path,omitempty"`
	IgnoreWs bool   `json:"ignorews,omitempty"`
}

// Mirrors gitinfo.Patch: raw unified diff for the frontend's parseUnifiedDiff, untracked files included.
type CommandGitPatchRtnData struct {
	Patch     string `json:"patch"`
	IsRepo    bool   `json:"isrepo"`
	Truncated bool   `json:"truncated,omitempty"`
}

type CommandGitAgentEditsData struct {
	Cwd            string `json:"cwd"`
	TranscriptPath string `json:"transcriptpath"`
}

type GitAgentEditFile struct {
	Path string `json:"path"`           // cwd-relative, forward slashes
	Flag string `json:"flag,omitempty"` // "" | "approximate" | "outside" | "shell"
}

// Base and End are synthetic commits (B and H) rebuilt from the agent's transcript, so the Diff surface
// can compare them like any two refs. An empty Base means there is nothing to show and Reason says why.
type CommandGitAgentEditsRtnData struct {
	Base      string             `json:"base"`
	End       string             `json:"end"`
	Files     []GitAgentEditFile `json:"files"`
	BashCalls int                `json:"bashcalls"`
	Reason    string             `json:"reason,omitempty"`
	// set when the agent edited another checkout than the request's cwd: the folder Base, End and Files belong to
	Cwd string `json:"cwd,omitempty"`
}
