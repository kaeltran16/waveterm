// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package memgate

import (
	"cmp"
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"sync"

	"github.com/wavetermdev/waveterm/pkg/util/fileutil"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

// Key is what a learned peak and average cores are kept under: the project's main checkout and a role or plan command.
type Key struct{ Project, Role string }

const (
	footprintsFile = "memfootprints.json"
	// a spike ages out after this many later trees; the estimate is the median of what is kept
	keepPeaks = 8
)

// defaultMillicores is the estimate of a role's average cores with no history. A Verify, Check or Final runs the
// test suites and the typecheck, which use several cores for their whole life.
var defaultMillicores = map[string]uint64{
	RoleWorker:   1000,
	RoleReviewer: 500,
	"Verify":     4000,
	"Check":      4000,
	"Final":      4000,
}

const defaultMillicoresOther = 1000

// defaultPeaks is the estimate of a role with no history. A worker's is its claude (~0.7 GB) plus the largest test
// peak measured in this repo (the typecheck, 2.8 GB).
var defaultPeaks = map[string]uint64{
	RoleWorker:   3584 * mib,
	"Verify":     3584 * mib,
	"Check":      3584 * mib,
	"Final":      3584 * mib,
	RoleReviewer: 1536 * mib,
}

const defaultPeakOther = gib

type footprintEntry struct {
	Project string   `json:"project"`
	Role    string   `json:"role"`
	Peaks   []uint64 `json:"peaks"`
	// a file written before the cores were learned has none
	Cores []uint64 `json:"cores,omitempty"`
}

var store = struct {
	mu     sync.Mutex
	dir    string // "" = the wave data dir
	loaded bool
	peaks  map[Key][]uint64
	cores  map[Key][]uint64 // average cores of a closed tree, in millicores
}{}

// Estimate is the memory a tree of k is expected to peak at: the median of its last recorded peaks, so one outlier
// does not set it, or the role's default with no history.
func Estimate(k Key) uint64 {
	store.mu.Lock()
	defer store.mu.Unlock()
	loadLocked()
	peaks := store.peaks[k]
	if len(peaks) == 0 {
		return defaultPeak(k.Role)
	}
	return median(peaks)
}

// EstimateMillicores is the cores a tree of k is expected to use over its life, in millicores: the median of its last
// recorded averages, or the role's default with no history.
func EstimateMillicores(k Key) uint64 {
	store.mu.Lock()
	defer store.mu.Unlock()
	loadLocked()
	cores := store.cores[k]
	if len(cores) == 0 {
		return defaultMillicoresFor(k.Role)
	}
	return median(cores)
}

func defaultMillicoresFor(role string) uint64 {
	if m, ok := defaultMillicores[role]; ok {
		return m
	}
	return defaultMillicoresOther
}

// median of an even count is the mean of the two middle values.
func median(peaks []uint64) uint64 {
	s := slices.Sorted(slices.Values(peaks))
	mid := len(s) / 2
	if len(s)%2 == 1 {
		return s[mid]
	}
	return s[mid-1]/2 + s[mid]/2 + (s[mid-1]%2+s[mid]%2)/2
}

func defaultPeak(role string) uint64 {
	if p, ok := defaultPeaks[role]; ok {
		return p
	}
	return defaultPeakOther
}

// Record keeps peak as k's latest and writes the store. A 0 peak (no job support, or a failed read) is ignored.
func Record(k Key, peak uint64) {
	record(k, peak, 0)
}

// RecordMillicores keeps millicores as k's latest average and writes the store. 0 is ignored, like Record's.
func RecordMillicores(k Key, millicores uint64) {
	record(k, 0, millicores)
}

// record keeps each non-zero value and writes the store once.
func record(k Key, peak, millicores uint64) {
	if peak == 0 && millicores == 0 {
		return
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	loadLocked()
	keepLatest(store.peaks, k, peak)
	keepLatest(store.cores, k, millicores)
	if err := saveLocked(); err != nil {
		log.Printf("memgate: writing %s: %v", footprintsPathLocked(), err)
	}
}

// keepLatest appends v to k's history, keeping the last keepPeaks. 0 is skipped.
func keepLatest(history map[Key][]uint64, k Key, v uint64) {
	if v == 0 {
		return
	}
	vs := append(history[k], v)
	if len(vs) > keepPeaks {
		vs = slices.Clone(vs[len(vs)-keepPeaks:])
	}
	history[k] = vs
}

func footprintsPathLocked() string {
	dir := store.dir
	if dir == "" {
		dir = wavebase.GetWaveDataDir()
	}
	return filepath.Join(dir, footprintsFile)
}

// loadLocked reads the store once. A missing or unreadable file means defaults: the footprints only size the gate,
// so they must never stop it. The next Record rewrites the file.
func loadLocked() {
	if store.loaded {
		return
	}
	store.loaded = true
	store.peaks = make(map[Key][]uint64)
	store.cores = make(map[Key][]uint64)
	path := footprintsPathLocked()
	data, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	if err != nil {
		log.Printf("memgate: reading %s, using defaults: %v", path, err)
		return
	}
	var entries []footprintEntry
	if err := json.Unmarshal(data, &entries); err != nil {
		log.Printf("memgate: parsing %s, using defaults: %v", path, err)
		return
	}
	for _, e := range entries {
		k := Key{e.Project, e.Role}
		store.peaks[k] = e.Peaks
		store.cores[k] = e.Cores
	}
}

func saveLocked() error {
	keys := make(map[Key]struct{}, len(store.peaks))
	for k := range store.peaks {
		keys[k] = struct{}{}
	}
	for k := range store.cores {
		keys[k] = struct{}{}
	}
	entries := make([]footprintEntry, 0, len(keys))
	for k := range keys {
		entries = append(entries, footprintEntry{Project: k.Project, Role: k.Role, Peaks: store.peaks[k], Cores: store.cores[k]})
	}
	slices.SortFunc(entries, func(a, b footprintEntry) int {
		return cmp.Or(cmp.Compare(a.Project, b.Project), cmp.Compare(a.Role, b.Role))
	})
	data, err := json.MarshalIndent(entries, "", "  ")
	if err != nil {
		return err
	}
	path := footprintsPathLocked()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return fileutil.AtomicWriteFile(path, data, 0o644)
}

// SetStoreDirForTest keeps the footprints in dir (reloaded from it), so tests stay off the real data dir.
func SetStoreDirForTest(dir string) (restore func()) {
	store.mu.Lock()
	defer store.mu.Unlock()
	old := store.dir
	store.dir, store.loaded, store.peaks, store.cores = dir, false, nil, nil
	return func() {
		store.mu.Lock()
		defer store.mu.Unlock()
		store.dir, store.loaded, store.peaks, store.cores = old, false, nil, nil
	}
}
