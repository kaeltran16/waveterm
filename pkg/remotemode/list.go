// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package remotemode

import (
	"cmp"
	"math"
	"slices"
	"strings"
)

// PhoneList is what GET /api/waiting returns: the phone's list in the order it is drawn.
type PhoneList struct {
	VapidPublic string         `json:"vapidpublic"` // the handler fills it
	Projects    []PhoneProject `json:"projects"`
	Shown       []WaitingShown `json:"shown"`
}

type PhoneProject struct {
	Name string     `json:"name"`
	Rows []PhoneRow `json:"rows"`
}

// PhoneRow is one agent with what waits on the owner in it. A question or an initiative that belongs to no listed agent
// has a row with no Agent, which opens no chat.
type PhoneRow struct {
	Name       string             `json:"name"`
	Runtime    string             `json:"runtime"`
	State      string             `json:"state"` // the agent's Phone* state, or an Initiative* kind
	Since      int64              `json:"since"` // unix ms, when it entered State
	Waiting    bool               `json:"waiting"`
	Depth      int                `json:"depth,omitempty"` // how far under its parent's row it nests
	Agent      *PhoneAgent        `json:"agent,omitempty"`
	Question   *WaitingQuestion   `json:"question,omitempty"`
	Initiative *WaitingInitiative `json:"initiative,omitempty"`
}

// where a row sits in its project
const (
	rankBlocked  = iota // an agent paused on the owner
	rankCheckIn         // an initiative waiting on the owner
	rankOccupied        // working, or asking someone else
	rankIdle
)

// BuildList puts every agent in its project with what waits on the owner inside its row.
func BuildList(waiting WaitingList, agents []PhoneAgent) PhoneList {
	questions, initiatives := map[string]*WaitingQuestion{}, map[string]*WaitingInitiative{}
	for _, q := range waiting.Questions {
		questions[q.ORef] = &q
	}
	for _, ini := range waiting.Initiatives {
		initiatives[ini.Id] = &ini
	}
	byProject := map[string][]PhoneRow{}
	for _, a := range agents {
		row := PhoneRow{Name: a.Name, Runtime: a.Runtime, State: a.State, Since: a.Since, Agent: &a}
		if q := questions[a.ORef]; q != nil {
			delete(questions, a.ORef)
			q.Source, q.Project, q.Runtime = a.Name, a.Project, a.Runtime
			row.Question = q
		}
		if a.Initiative != nil {
			row.Initiative = initiatives[a.Initiative.Id]
			delete(initiatives, a.Initiative.Id)
		}
		byProject[a.Project] = append(byProject[a.Project], row)
	}
	for _, q := range questions {
		byProject[q.Project] = append(byProject[q.Project], PhoneRow{Name: q.Source, Runtime: q.Runtime, Question: q})
	}
	for _, ini := range initiatives {
		byProject[ini.Project] = append(byProject[ini.Project], PhoneRow{Name: ini.Title, Initiative: ini})
	}
	list := PhoneList{Projects: []PhoneProject{}, Shown: append([]WaitingShown{}, waiting.Shown...)}
	for name, rows := range byProject {
		for i := range rows {
			rows[i].settle()
		}
		slices.SortFunc(rows, compareRows)
		list.Projects = append(list.Projects, PhoneProject{Name: name, Rows: nestRows(rows)})
	}
	slices.SortFunc(list.Projects, compareProjects)
	return list
}

// settle gives the row the state it waits in, which for a check-in is not its conductor's.
func (r *PhoneRow) settle() {
	switch {
	case r.Question != nil:
		r.State, r.Since = PhoneAsking, r.Question.WaitingSince
	case r.State == PhonePermission || r.State == PhoneInput:
	case r.Initiative != nil:
		r.State, r.Since = r.Initiative.Kind, r.Initiative.WaitingSince
	}
	r.Waiting = r.rank() <= rankCheckIn
}

func (r *PhoneRow) rank() int {
	switch {
	case r.Question != nil, r.State == PhonePermission, r.State == PhoneInput:
		return rankBlocked
	case r.Initiative != nil:
		return rankCheckIn
	case r.State == PhoneIdle:
		return rankIdle
	}
	return rankOccupied
}

// compareRows puts the longest wait first among the waiting and the latest change first among the rest. Names break
// ties, so a poll never reorders rows that did not change.
func compareRows(a, b PhoneRow) int {
	bySince := cmp.Compare(a.Since, b.Since)
	if !a.Waiting {
		bySince = -bySince
	}
	return cmp.Or(cmp.Compare(a.rank(), b.rank()), bySince, strings.Compare(a.Name, b.Name))
}

func compareProjects(a, b PhoneProject) int {
	return cmp.Or(
		cmp.Compare(a.longestWait(), b.longestWait()),
		-cmp.Compare(a.lastActive(), b.lastActive()),
		strings.Compare(a.Name, b.Name),
	)
}

// longestWait is since when the project's oldest wait lasts, MaxInt64 when nothing waits.
func (p PhoneProject) longestWait() int64 {
	since := int64(math.MaxInt64)
	for _, r := range p.Rows {
		if r.Waiting {
			since = min(since, r.Since)
		}
	}
	return since
}

// lastActive is when an agent in the project last did something: now (MaxInt64) while one is at work.
func (p PhoneProject) lastActive() int64 {
	var last int64
	for _, r := range p.Rows {
		if r.rank() == rankOccupied {
			return math.MaxInt64
		}
		last = max(last, r.Since)
	}
	return last
}

// family is a row and the rows nested under it, in the order drawn; best is its most urgent row.
type family struct {
	rows []PhoneRow
	best PhoneRow
}

// nestRows puts each agent under its parent's row when the parent is listed in the same project, as the desk's tree
// does. A family sorts by its most urgent row, so a worker waiting on the owner lifts its conductor with it.
func nestRows(rows []PhoneRow) []PhoneRow {
	listed := map[string]bool{}
	for _, r := range rows {
		if r.Agent != nil {
			listed[r.Agent.Tab] = true
		}
	}
	kids := map[string][]PhoneRow{}
	var top []PhoneRow
	for _, r := range rows {
		if r.Agent != nil && listed[r.Agent.Parent] {
			kids[r.Agent.Parent] = append(kids[r.Agent.Parent], r)
		} else {
			top = append(top, r)
		}
	}
	taken := map[string]bool{}
	var grow func(r PhoneRow, depth int) family
	grow = func(r PhoneRow, depth int) family {
		r.Depth = depth
		f := family{rows: []PhoneRow{r}, best: r}
		if r.Agent == nil {
			return f
		}
		taken[r.Agent.Tab] = true
		var under []family
		for _, k := range kids[r.Agent.Tab] {
			if !taken[k.Agent.Tab] {
				under = append(under, grow(k, depth+1))
			}
		}
		for _, u := range sortFamilies(under) {
			f.rows = append(f.rows, u.rows...)
			if compareRows(u.best, f.best) < 0 {
				f.best = u.best
			}
		}
		return f
	}
	var families []family
	for _, r := range top {
		families = append(families, grow(r, 0))
	}
	// parents that name each other leave no top row; neither is dropped
	for _, r := range rows {
		if r.Agent != nil && !taken[r.Agent.Tab] {
			families = append(families, grow(r, 0))
		}
	}
	out := make([]PhoneRow, 0, len(rows))
	for _, f := range sortFamilies(families) {
		out = append(out, f.rows...)
	}
	return out
}

func sortFamilies(fs []family) []family {
	slices.SortStableFunc(fs, func(a, b family) int { return compareRows(a.best, b.best) })
	return fs
}
