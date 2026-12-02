// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package minijudge

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"github.com/wavetermdev/waveterm/pkg/util/fileutil"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

// the store: <wave data dir>/judges/<claude session id>/<id>.json, with the cut, the pick and the verdict report
// beside it. Keyed by the Claude session, so a judge's card follows the transcript to whichever tab resumes it.
const (
	storeDirName  = "judges"
	recordExt     = ".json"
	cutSuffix     = ".cut.md"
	pickSuffix    = ".pick.md"
	reportSuffix  = ".verdict.json"
	storeFileMode = 0o644
	storeDirMode  = 0o755
)

// publishUpdate tells the agent's block its judges changed. A var so tests need no broker.
var publishUpdate = func(blockId string) {
	if blockId == "" {
		return
	}
	wps.Broker.Publish(wps.WaveEvent{
		Event:  wps.Event_JudgeUpdate,
		Scopes: []string{waveobj.MakeORef(waveobj.OType_Block, blockId).String()},
	})
}

var sessionLocks sync.Map // session -> *sync.Mutex

// Lock serializes a session's record reads and writes: the start's busy check and its write, and a watcher's read
// and its write. It returns the unlock.
func Lock(session string) func() {
	mu, _ := sessionLocks.LoadOrStore(session, &sync.Mutex{})
	mu.(*sync.Mutex).Lock()
	return mu.(*sync.Mutex).Unlock
}

// StoreDir is where every session's judges live.
func StoreDir() string {
	return filepath.Join(wavebase.GetWaveDataDir(), storeDirName)
}

// sessionDir is a session's directory; a session id that would name another directory is refused.
func sessionDir(session string) (string, error) {
	if session == "" || session == "." || session == ".." || strings.ContainsAny(session, `/\:`) {
		return "", fmt.Errorf("%q is not a session id", session)
	}
	return filepath.Join(StoreDir(), session), nil
}

func sessionFile(session, id, suffix string) (string, error) {
	dir, err := sessionDir(session)
	if err != nil {
		return "", err
	}
	if id == "" || strings.ContainsAny(id, `/\:.`) {
		return "", fmt.Errorf("%q is not a judge id", id)
	}
	return filepath.Join(dir, id+suffix), nil
}

// CutPath is the cut a judge reads first, kept for Judge again.
func CutPath(session, id string) (string, error) { return sessionFile(session, id, cutSuffix) }

// PickPath is where the judge writes its own pick in phase one.
func PickPath(session, id string) (string, error) { return sessionFile(session, id, pickSuffix) }

// ReportPath is where the judge writes its verdict in phase two.
func ReportPath(session, id string) (string, error) { return sessionFile(session, id, reportSuffix) }

// Save writes rec, replacing its earlier write, and tells its block.
func Save(rec *wshrpc.JudgeRecord) error {
	path, err := sessionFile(rec.Session, rec.Id, recordExt)
	if err != nil {
		return err
	}
	raw, err := json.MarshalIndent(rec, "", "  ")
	if err != nil {
		return fmt.Errorf("encoding judge %s: %w", rec.Id, err)
	}
	if err := writeFile(path, raw); err != nil {
		return fmt.Errorf("writing judge %s: %w", rec.Id, err)
	}
	publishUpdate(rec.BlockId)
	return nil
}

func writeFile(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), storeDirMode); err != nil {
		return err
	}
	return fileutil.AtomicWriteFile(path, data, storeFileMode)
}

// Get reads one judge.
func Get(session, id string) (*wshrpc.JudgeRecord, error) {
	path, err := sessionFile(session, id, recordExt)
	if err != nil {
		return nil, err
	}
	return readRecord(path)
}

func readRecord(path string) (*wshrpc.JudgeRecord, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("reading judge %s: %w", path, err)
	}
	var rec wshrpc.JudgeRecord
	if err := json.Unmarshal(raw, &rec); err != nil {
		return nil, fmt.Errorf("judge %s is not valid JSON: %w", path, err)
	}
	return &rec, nil
}

// List is a session's judges, oldest first; a session with none has an empty list.
func List(session string) ([]*wshrpc.JudgeRecord, error) {
	dir, err := sessionDir(session)
	if err != nil {
		return nil, err
	}
	return listDir(dir)
}

// ListAll is every session's judges, for the startup resume.
func ListAll() ([]*wshrpc.JudgeRecord, error) {
	entries, err := os.ReadDir(StoreDir())
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("listing %s: %w", StoreDir(), err)
	}
	var all []*wshrpc.JudgeRecord
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		recs, err := listDir(filepath.Join(StoreDir(), e.Name()))
		if err != nil {
			return nil, err
		}
		all = append(all, recs...)
	}
	return all, nil
}

// listDir reads every record in dir; the cut, pick and report files beside them are not records.
func listDir(dir string) ([]*wshrpc.JudgeRecord, error) {
	entries, err := os.ReadDir(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return []*wshrpc.JudgeRecord{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("listing %s: %w", dir, err)
	}
	recs := []*wshrpc.JudgeRecord{}
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || !strings.HasSuffix(name, recordExt) || strings.HasSuffix(name, reportSuffix) {
			continue
		}
		rec, err := readRecord(filepath.Join(dir, name))
		if err != nil {
			return nil, err
		}
		recs = append(recs, rec)
	}
	sort.SliceStable(recs, func(i, j int) bool {
		if recs[i].AskedTs != recs[j].AskedTs {
			return recs[i].AskedTs < recs[j].AskedTs
		}
		return recs[i].Id < recs[j].Id
	})
	return recs, nil
}

// WriteCut stores the cut a judge reads first.
func WriteCut(session, id, text string) error {
	path, err := CutPath(session, id)
	if err != nil {
		return err
	}
	if err := writeFile(path, []byte(text)); err != nil {
		return fmt.Errorf("writing the cut of judge %s: %w", id, err)
	}
	return nil
}

// ReadCut reads a judge's cut back, for Judge again.
func ReadCut(session, id string) (string, error) {
	path, err := CutPath(session, id)
	if err != nil {
		return "", err
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("reading the cut of judge %s: %w", id, err)
	}
	return string(raw), nil
}

// ReadPick is the pick the judge wrote, "" while it has written none.
func ReadPick(session, id string) (string, error) {
	path, err := PickPath(session, id)
	if err != nil {
		return "", err
	}
	raw, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("reading the pick of judge %s: %w", id, err)
	}
	return string(raw), nil
}
